import path from 'node:path';

function int(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : fallback;
}

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  port: int('PORT', 3000),
  host: process.env.HOST ?? '0.0.0.0',
  /** PostgreSQL connection string. When empty, an embedded PGlite database is used. */
  databaseUrl: process.env.DATABASE_URL ?? '',
  /** PGlite directory for local development. `memory://` keeps it in memory (tests). */
  pgliteDir: process.env.PGLITE_DIR ?? path.resolve(process.cwd(), '.data/pglite'),
  /** Public base URL used in invitation links, e.g. https://spa.example.com. Optional. */
  publicUrl: (process.env.PUBLIC_URL ?? '').replace(/\/$/, ''),
  /** Comma-separated origins allowed for WebSocket connections in production. Defaults to same origin. */
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  sessionDays: int('SESSION_DAYS', 180),
  /** Trust X-Forwarded-* headers from a reverse proxy (needed for secure cookies behind TLS termination). */
  trustProxy: process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true',
  /** Round review grace: the winner may deal after it without the loser's Ready; a ready loser may deal for an idle winner. */
  dealGraceSeconds: int('DEAL_GRACE_SECONDS', 20),
  migrationsDir: process.env.MIGRATIONS_DIR ?? path.resolve(process.cwd(), 'drizzle'),
};
