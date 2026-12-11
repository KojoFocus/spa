import { eq } from 'drizzle-orm';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { DIFFICULTIES } from '../ai/bot';
import { adoptRules, applyAction, createMatch, LEGACY_RULES, RuleError, type Action, type GameEvent } from '../engine';
import { parseAction } from '../engine/validate';
import {
  cleanName,
  clearSessionCookie,
  consumeLinkCode,
  createLinkCode,
  createSession,
  findByUsername,
  hashPassword,
  HttpError,
  mergeGuestInto,
  publicUser,
  requireUser,
  setSessionCookie,
  sha256,
  validateCredentials,
  verifyPassword,
} from './auth';
import type { Database } from './db/client';
import { sessions, users } from './db/schema';
import { rateLimit } from './rateLimit';
import { headToHead, listMatches, opponents, recordMatch, summary, teamRecords, toCsv, tournamentRecords, type RecordFilters } from './records';
import { RoomError, type RoomManager } from './rooms/manager';

type Handler = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

const PREF_KEYS = ['theme', 'sound', 'victorySound', 'motion', 'difficulty', 'target', 'teamSize', 'teamFormat'];
function cleanPreferences(p: unknown): Record<string, unknown> {
  if (!p || typeof p !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const k of PREF_KEYS) {
    const v = (p as Record<string, unknown>)[k];
    if (typeof v === 'string' && v.length <= 32) out[k] = v;
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

export function apiRouter(database: Database, manager: RoomManager): Router {
  const db = database.db;
  const r = express.Router();
  const authLimit = rateLimit({ windowMs: 60_000, max: 20, key: 'auth' });
  const joinLimit = rateLimit({ windowMs: 60_000, max: 30, key: 'join' });
  const writeLimit = rateLimit({ windowMs: 60_000, max: 120, key: 'write' });

  r.get(
    '/health',
    wrap(async (_req, res) => {
      const ok = await database.ping();
      res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', database: database.kind, uptime: Math.round(process.uptime()) });
    }),
  );

  // ------------------------------------------------------------------ accounts

  r.get(
    '/me',
    wrap(async (req, res) => {
      res.json({ user: req.user ? publicUser(req.user) : null });
    }),
  );

  r.post(
    '/auth/guest',
    authLimit,
    wrap(async (req, res) => {
      if (req.user) return res.json({ user: publicUser(req.user) });
      const [u] = await db
        .insert(users)
        .values({ displayName: cleanName(req.body?.name), isGuest: true, preferences: cleanPreferences(req.body?.preferences) })
        .returning();
      setSessionCookie(req, res, await createSession(db, u.id, req.headers['user-agent']));
      res.status(201).json({ user: publicUser(u) });
    }),
  );

  r.patch(
    '/me',
    writeLimit,
    wrap(async (req, res) => {
      const u = requireUser(req);
      const patch: Partial<typeof users.$inferInsert> = {};
      if (req.body?.displayName !== undefined) patch.displayName = cleanName(req.body.displayName, u.displayName);
      if (req.body?.preferences !== undefined) patch.preferences = { ...u.preferences, ...cleanPreferences(req.body.preferences) };
      const [updated] = Object.keys(patch).length ? await db.update(users).set(patch).where(eq(users.id, u.id)).returning() : [u];
      res.json({ user: publicUser(updated) });
    }),
  );

  r.post(
    '/auth/register',
    authLimit,
    wrap(async (req, res) => {
      const u = requireUser(req);
      if (!u.isGuest) throw new HttpError(400, 'This account already has a username.');
      const { username, password } = validateCredentials(req.body?.username, req.body?.password);
      if (await findByUsername(db, username)) throw new HttpError(409, 'That username is taken.');
      const [updated] = await db
        .update(users)
        .set({ username, passwordHash: await hashPassword(password), isGuest: false })
        .where(eq(users.id, u.id))
        .returning();
      res.json({ user: publicUser(updated) });
    }),
  );

  const signInAs = async (req: Request, res: Response, targetId: string) => {
    const current = req.user;
    if (current && current.id !== targetId && current.isGuest) await mergeGuestInto(db, current.id, targetId);
    if (req.sessionToken) await db.delete(sessions).where(eq(sessions.id, sha256(req.sessionToken)));
    setSessionCookie(req, res, await createSession(db, targetId, req.headers['user-agent']));
    const [u] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    res.json({ user: publicUser(u) });
  };

  r.post(
    '/auth/login',
    authLimit,
    wrap(async (req, res) => {
      const username = String(req.body?.username ?? '');
      const password = String(req.body?.password ?? '');
      const target = await findByUsername(db, username);
      // Verify even when the user is unknown, to keep timing similar.
      const ok = await verifyPassword(password, target?.passwordHash ?? 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
      if (!target || !ok) throw new HttpError(401, 'Username or password is incorrect.');
      await signInAs(req, res, target.id);
    }),
  );

  r.post(
    '/auth/logout',
    wrap(async (req, res) => {
      if (req.sessionToken) await db.delete(sessions).where(eq(sessions.id, sha256(req.sessionToken)));
      clearSessionCookie(res);
      res.json({ ok: true });
    }),
  );

  r.post(
    '/auth/link-code',
    authLimit,
    wrap(async (req, res) => {
      const u = requireUser(req);
      res.json({ code: await createLinkCode(db, u.id) });
    }),
  );

  r.post(
    '/auth/link',
    authLimit,
    wrap(async (req, res) => {
      const userId = await consumeLinkCode(db, String(req.body?.code ?? ''));
      if (!userId) throw new HttpError(400, 'That code is invalid or has expired.');
      await signInAs(req, res, userId);
    }),
  );

  // ------------------------------------------------------------------ rooms

  r.post(
    '/rooms',
    writeLimit,
    wrap(async (req, res) => {
      const u = requireUser(req);
      const room = await manager.create({ id: u.id, name: u.displayName }, req.body ?? {});
      res.status(201).json({ code: room.code });
    }),
  );

  r.get(
    '/rooms/:code',
    joinLimit,
    wrap(async (req, res) => {
      const room = await manager.require(String(req.params.code));
      const host = room.members.find((m) => m.userId === room.hostId);
      res.json({
        code: room.code,
        kind: room.kind,
        status: room.status,
        host: host?.name ?? null,
        players: room.members.length,
        capacity: manager.capacity(room),
        member: !!req.user && manager.isMember(room, req.user.id),
      });
    }),
  );

  r.post(
    '/rooms/:code/join',
    joinLimit,
    wrap(async (req, res) => {
      const u = requireUser(req);
      const name = cleanName(req.body?.name, u.displayName);
      if (name !== u.displayName) await db.update(users).set({ displayName: name }).where(eq(users.id, u.id));
      const code = await manager.mutate(String(req.params.code), (room) => manager.join(room, { id: u.id, name }).code);
      res.json({ code });
    }),
  );

  // ------------------------------------------------------------------ solo results (verified by replay)

  r.post(
    '/solo/results',
    writeLimit,
    wrap(async (req, res) => {
      const u = requireUser(req);
      const b = req.body ?? {};
      const id = String(b.id ?? '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, 'Invalid result.');
      if (!DIFFICULTIES.includes(b.difficulty)) throw new HttpError(400, 'Invalid difficulty.');
      if (!Array.isArray(b.actions) || b.actions.length > 20000) throw new HttpError(400, 'Invalid result.');
      const seed = Number(b.seed);
      const target = Number(b.target);
      if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff || !Number.isInteger(target) || target < 1) throw new HttpError(400, 'Invalid result.');
      let state;
      const events: GameEvent[] = [];
      try {
        const actions: Action[] = b.actions.map((a: { seat?: unknown }) => {
          if (a?.seat !== 0 && a?.seat !== 1) throw new RuleError('badAction', 'Invalid seat');
          return parseAction(a, a.seat as 0 | 1);
        });
        // Saves without `ruleset: 2` were played when any card could be dried. With `rulesFrom`, the match began
        // under those rules and moved to the current ones at that action.
        const current = b.ruleset === 2;
        const from = current && Number.isInteger(b.rulesFrom) && b.rulesFrom > 0 && b.rulesFrom <= actions.length ? (b.rulesFrom as number) : 0;
        const start = createMatch({ target, seed, opening: b.opening === 'dealer' ? 'dealer' : 'dealt', rules: current && !from ? undefined : LEGACY_RULES });
        state = start.state;
        events.push(...start.events);
        for (const [i, a] of actions.entries()) {
          if (from && i === from) state = adoptRules(state);
          const step = applyAction(state, a);
          state = step.state;
          events.push(...step.events);
        }
      } catch (e) {
        if (e instanceof RuleError) throw new HttpError(422, 'The match log could not be verified.');
        throw e;
      }
      if (state.phase !== 'matchEnd') throw new HttpError(422, 'The match is not finished.');
      const startedAt = new Date(Number(b.startedAt) || Date.now());
      const endedAt = new Date(Math.min(Date.now(), Number(b.finishedAt) || Date.now()));
      const result = await recordMatch(db, {
        sourceKey: `solo:${u.id}:${id}`,
        mode: 'computer',
        difficulty: b.difficulty,
        state,
        players: [
          { userId: u.id, name: u.displayName, isBot: false },
          { userId: null, name: cleanName(b.opponentName, 'Computer'), isBot: true },
        ],
        startedAt: startedAt > endedAt ? endedAt : startedAt,
        endedAt,
        events,
        verified: true,
      });
      res.status(result.created ? 201 : 200).json({ id: result.id, created: result.created });
    }),
  );

  // ------------------------------------------------------------------ records

  const filters = (req: Request): RecordFilters => {
    const q = req.query;
    const date = (v: unknown, end = false) => {
      if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
      const d = new Date(v + (end ? 'T23:59:59.999Z' : 'T00:00:00Z'));
      return Number.isNaN(d.getTime()) ? undefined : d;
    };
    const uuid = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);
    const opponent = typeof q.opponent === 'string' && (/^bot:[a-z]+$/.test(q.opponent) || uuid(q.opponent)) ? q.opponent : undefined;
    const mode = ['computer', 'friend', 'team', 'tournament'].includes(String(q.mode)) ? (q.mode as RecordFilters['mode']) : undefined;
    return {
      opponent,
      from: date(q.from),
      to: date(q.to, true),
      mode,
      teamMatchId: uuid(q.team),
      tournamentId: uuid(q.tournament),
      limit: Math.min(200, Math.max(1, Number(q.limit) || 50)),
      offset: Math.max(0, Number(q.offset) || 0),
    };
  };

  r.get(
    '/records',
    wrap(async (req, res) => {
      const u = requireUser(req);
      const f = filters(req);
      const [list, sum] = await Promise.all([listMatches(db, u.id, f), summary(db, u.id, { ...f, limit: undefined, offset: undefined })]);
      res.json({ matches: list, summary: sum });
    }),
  );

  r.get(
    '/records/options',
    wrap(async (req, res) => {
      const u = requireUser(req);
      const [opps, teams, tours] = await Promise.all([opponents(db, u.id), teamRecords(db, u.id), tournamentRecords(db, u.id)]);
      res.json({ opponents: opps, teams, tournaments: tours });
    }),
  );

  r.get(
    '/records/h2h/:userId',
    wrap(async (req, res) => {
      const u = requireUser(req);
      const other = String(req.params.userId);
      if (!/^[0-9a-f-]{36}$/i.test(other)) throw new HttpError(400, 'Invalid player.');
      res.json(await headToHead(db, u.id, other));
    }),
  );

  r.get(
    '/records/export',
    wrap(async (req, res) => {
      const u = requireUser(req);
      const list = await listMatches(db, u.id, { ...filters(req), limit: 500, offset: 0 });
      const stamp = new Date().toISOString().slice(0, 10);
      if (req.query.format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="spa-records-${stamp}.csv"`);
        return res.send(toCsv(list));
      }
      const [teams, tours, sum] = await Promise.all([teamRecords(db, u.id), tournamentRecords(db, u.id), summary(db, u.id)]);
      res.setHeader('Content-Disposition', `attachment; filename="spa-records-${stamp}.json"`);
      res.json({ exportedAt: new Date().toISOString(), player: u.displayName, summary: sum, matches: list, teamMatches: teams, tournaments: tours });
    }),
  );

  r.use((_req, _res, next) => next(new HttpError(404, 'Not found.')));
  return r;
}

/** Converts errors to JSON responses without leaking internals. */
export function errorHandler(log: (msg: string, err?: unknown) => void) {
  return (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    void _next;
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code });
    if (err instanceof RoomError) return res.status(err.status).json({ error: err.message, code: err.code });
    if (err instanceof SyntaxError && 'body' in (err as object)) return res.status(400).json({ error: 'Invalid JSON.' });
    const status = (err as { status?: number }).status;
    if (status === 413) return res.status(413).json({ error: 'Request too large.' });
    log('Unhandled error', err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  };
}
