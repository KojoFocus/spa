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
  /** Running on Vercel Functions: several instances, no local disk, connections closed after the maximum duration. */
  onVercel: !!process.env.VERCEL,
  /** PostgreSQL connection string. When empty, an embedded PGlite database is used. */
  databaseUrl: process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '',
  /**
   * A direct (unpooled) connection for LISTEN, which a transaction pooler such as Neon's does not support.
   * Defaults to DATABASE_URL.
   */
  databaseListenUrl: process.env.DATABASE_URL_UNPOOLED ?? process.env.POSTGRES_URL_NON_POOLING ?? process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '',
  /** Apply migrations when the server starts. Off on Vercel, where the build applies them once. */
  migrateOnStart: process.env.MIGRATE_ON_START ? process.env.MIGRATE_ON_START !== '0' : !process.env.VERCEL,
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
  trustProxy: process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true' || !!process.env.VERCEL,
  /** Round review grace: the winner may deal after it without the loser's Ready; a ready loser may deal for an idle winner. */
  dealGraceSeconds: int('DEAL_GRACE_SECONDS', 20),
  migrationsDir: process.env.MIGRATIONS_DIR ?? path.resolve(process.cwd(), 'drizzle'),
};
