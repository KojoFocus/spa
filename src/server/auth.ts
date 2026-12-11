import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { createHash, randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { config } from './config';
import type { DB } from './db/client';
import { linkCodes, matchPlayers, sessions, teamMatchMembers, tournamentEntries, users } from './db/schema';

export const SESSION_COOKIE = 'spa_sid';

export type UserRow = typeof users.$inferSelect;

export interface PublicUser {
  id: string;
  displayName: string;
  username: string | null;
  isGuest: boolean;
  preferences: Record<string, unknown>;
  createdAt: string;
}

export function publicUser(u: UserRow): PublicUser {
  return {
    id: u.id,
    displayName: u.displayName,
    username: u.username,
    isGuest: u.isGuest,
    preferences: u.preferences ?? {},
    createdAt: u.createdAt.toISOString(),
  };
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function scrypt(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCb(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))));
}

const SCRYPT = { N: 16384, r: 8, p: 1 };

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [algo, n, r, p, saltB64, keyB64] = stored.split('$');
  if (algo !== 'scrypt') return false;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return timingSafeEqual(key, expected);
}

export function cleanName(name: unknown, fallback = 'Player'): string {
  const s = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().replace(/\s+/g, ' ') : '';
  return (s || fallback).slice(0, 24);
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* ignore malformed */
    }
  }
  return out;
}

export async function createSession(db: DB, userId: string, userAgent?: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.insert(sessions).values({
    id: sha256(token),
    userId,
    expiresAt: new Date(Date.now() + config.sessionDays * 86400_000),
    userAgent: userAgent?.slice(0, 200) ?? null,
  });
  return token;
}

export function setSessionCookie(req: Request, res: Response, token: string) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd || req.secure,
    maxAge: config.sessionDays * 86400_000,
    path: '/',
  });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

/** Resolves the user for a raw session token (cookie value). */
export async function userFromToken(db: DB, token: string | undefined): Promise<UserRow | null> {
  if (!token || token.length > 100) return null;
  const rows = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sha256(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  return rows[0]?.user ?? null;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: UserRow | null;
    sessionToken?: string;
  }
}

export function attachUser(db: DB) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      req.sessionToken = token;
      req.user = await userFromToken(db, token);
      if (req.user && Date.now() - req.user.lastSeenAt.getTime() > 3600_000)
        void db.update(users).set({ lastSeenAt: new Date() }).where(eq(users.id, req.user.id)).catch(() => undefined);
      next();
    } catch (e) {
      next(e);
    }
  };
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export function requireUser(req: Request): UserRow {
  if (!req.user) throw new HttpError(401, 'Please enter a name to continue.', 'noSession');
  return req.user;
}

const USERNAME = /^[a-zA-Z0-9_.-]{3,24}$/;

export function validateCredentials(username: unknown, password: unknown): { username: string; password: string } {
  if (typeof username !== 'string' || !USERNAME.test(username)) throw new HttpError(400, 'Username: 3–24 letters, numbers, dots, dashes or underscores.');
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) throw new HttpError(400, 'Password must be at least 8 characters.');
  return { username, password };
}

export async function findByUsername(db: DB, username: string): Promise<UserRow | null> {
  const rows = await db
    .select()
    .from(users)
    .where(sql`lower(${users.username}) = ${username.toLowerCase()}`)
    .limit(1);
  return rows[0] ?? null;
}

/** Moves a guest's records into another account and deletes the guest. */
export async function mergeGuestInto(db: DB, guestId: string, targetId: string) {
  if (guestId === targetId) return;
  await db.transaction(async (tx) => {
    await tx.update(matchPlayers).set({ userId: targetId }).where(eq(matchPlayers.userId, guestId));
    await tx.update(teamMatchMembers).set({ userId: targetId }).where(eq(teamMatchMembers.userId, guestId));
    await tx.update(tournamentEntries).set({ userId: targetId }).where(eq(tournamentEntries.userId, guestId));
    await tx.delete(users).where(and(eq(users.id, guestId), eq(users.isGuest, true)));
  });
}

const LINK_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export async function createLinkCode(db: DB, userId: string): Promise<string> {
  const code = Array.from({ length: 8 }, () => LINK_ALPHABET[randomInt(LINK_ALPHABET.length)]).join('');
  await db.insert(linkCodes).values({ codeHash: sha256(code), userId, expiresAt: new Date(Date.now() + 10 * 60_000) });
  return code;
}

export async function consumeLinkCode(db: DB, code: string): Promise<string | null> {
  const normalized = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (normalized.length !== 8) return null;
  const rows = await db
    .update(linkCodes)
    .set({ usedAt: new Date() })
    .where(and(eq(linkCodes.codeHash, sha256(normalized)), isNull(linkCodes.usedAt), gt(linkCodes.expiresAt, new Date())))
    .returning({ userId: linkCodes.userId });
  return rows[0]?.userId ?? null;
}
