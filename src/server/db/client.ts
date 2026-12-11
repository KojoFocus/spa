import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import fs from 'node:fs';
import { config } from '../config';
import * as schema from './schema';

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;

type Unlisten = () => Promise<void>;

export interface Database {
  db: DB;
  kind: 'postgres' | 'pglite';
  close: () => Promise<void>;
  ping: () => Promise<boolean>;
  /**
   * Subscribes to NOTIFY messages on `channel`. Server instances use it to tell each other that a room changed.
   * Delivery is best effort: a listener that reconnects can miss messages, so clients also resynchronise periodically.
   */
  listen: (channel: string, handler: (payload: string) => void) => Promise<Unlisten>;
}

const CHANNEL = /^[a-z_]+$/;

function sslFor(url: string) {
  return /sslmode=(require|verify-full|verify-ca)/.test(url) || process.env.PGSSL === 'true'
    ? { rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== 'false' }
    : undefined;
}

/** Opens PostgreSQL when DATABASE_URL is set, otherwise embedded PGlite. Applies migrations unless disabled. */
export async function openDatabase(opts: { url?: string; listenUrl?: string; pgliteDir?: string; migrate?: boolean } = {}): Promise<Database> {
  const url = opts.url ?? config.databaseUrl;
  const migrate = opts.migrate ?? config.migrateOnStart;
  const migrationsFolder = config.migrationsDir;
  if (url) {
    const { default: pg } = await import('pg');
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const pool = new pg.Pool({ connectionString: url, max: 10, idleTimeoutMillis: 30_000, ssl: sslFor(url) });
    pool.on('error', (e) => console.error('[db] idle client error', e.message));
    const db = drizzle(pool, { schema }) as unknown as DB;
    if (migrate) {
      const { migrate: run } = await import('drizzle-orm/node-postgres/migrator');
      await run(db as never, { migrationsFolder });
    }
    const listener = pgListener(pg, opts.listenUrl ?? (opts.url ? url : config.databaseListenUrl || url));
    return {
      db,
      kind: 'postgres',
      close: async () => {
        await listener.close();
        await pool.end();
      },
      ping: async () => {
        try {
          await pool.query('select 1');
          return true;
        } catch {
          return false;
        }
      },
      listen: listener.listen,
    };
  }
  if (config.onVercel) throw new Error('DATABASE_URL is not set. Add a Postgres database to the Vercel project.');
  const dir = opts.pgliteDir ?? config.pgliteDir;
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  if (!dir.startsWith('memory://')) fs.mkdirSync(dir, { recursive: true });
  const client = new PGlite(dir);
  await client.waitReady;
  const db = drizzle(client, { schema }) as unknown as DB;
  if (migrate) {
    const { migrate: run } = await import('drizzle-orm/pglite/migrator');
    await run(db as never, { migrationsFolder });
  }
  return {
    db,
    kind: 'pglite',
    close: () => client.close(),
    ping: async () => {
      try {
        await client.query('select 1');
        return true;
      } catch {
        return false;
      }
    },
    listen: async (channel, handler) => {
      if (!CHANNEL.test(channel)) throw new Error(`Invalid channel ${channel}`);
      return client.listen(channel, handler);
    },
  };
}

/** One dedicated connection for LISTEN, reconnecting after errors. */
function pgListener(pg: typeof import('pg').default, url: string) {
  const handlers = new Map<string, Set<(payload: string) => void>>();
  let client: import('pg').Client | null = null;
  let connecting: Promise<void> | null = null;
  let closed = false;

  const connect = async () => {
    const c = new pg.Client({ connectionString: url, ssl: sslFor(url), keepAlive: true });
    c.on('notification', (n) => handlers.get(n.channel)?.forEach((h) => h(n.payload ?? '')));
    c.on('error', (e) => console.error('[db] listener error', e.message));
    c.on('end', () => {
      if (client !== c) return;
      client = null;
      if (!closed) setTimeout(() => void ensure(), 1000).unref();
    });
    await c.connect();
    for (const channel of handlers.keys()) await c.query(`LISTEN ${channel}`);
    client = c;
  };
  const ensure = (): Promise<void> =>
    (connecting ??= connect()
      .catch((e) => {
        console.error('[db] listener could not connect', (e as Error).message);
        if (!closed) setTimeout(() => void ensure(), 2000).unref();
      })
      .finally(() => {
        connecting = null;
      }));

  return {
    listen: async (channel: string, handler: (payload: string) => void): Promise<Unlisten> => {
      if (!CHANNEL.test(channel)) throw new Error(`Invalid channel ${channel}`);
      let set = handlers.get(channel);
      const fresh = !set;
      if (!set) handlers.set(channel, (set = new Set()));
      set.add(handler);
      if (!client) await ensure();
      else if (fresh) await client.query(`LISTEN ${channel}`);
      return async () => {
        set!.delete(handler);
      };
    },
    close: async () => {
      closed = true;
      const c = client;
      client = null;
      await c?.end().catch(() => undefined);
    },
  };
}
