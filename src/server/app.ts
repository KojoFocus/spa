import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { attachUser } from './auth';
import { config } from './config';
import { openDatabase, type Database } from './db/client';
import { RoomManager } from './rooms/manager';
import { apiRouter, errorHandler } from './routes';
import { attachSockets } from './socket';

export interface StartOptions {
  port?: number;
  host?: string;
  database?: Database;
  /** 'vite' for dev middleware, 'static' for the built client, 'none' for API-only tests. */
  client?: 'vite' | 'static' | 'none';
  dealGraceMs?: number;
  quiet?: boolean;
}

export function log(msg: string, err?: unknown) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  if (err) console.error(line, err instanceof Error ? (config.isProd ? err.message : err) : err);
  else console.log(line);
}

function securityHeaders(prod: boolean) {
  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    if (prod) {
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data:",
          "connect-src 'self' ws: wss:",
          "worker-src 'self' blob:",
          "manifest-src 'self'",
          "frame-ancestors 'none'",
          "base-uri 'self'",
          "form-action 'self'",
          "object-src 'none'",
        ].join('; '),
      );
      if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  };
}

/** Builds the server without listening: the HTTP server, Socket.IO and the room manager. */
export async function createApp(opts: Omit<StartOptions, 'port' | 'host'> = {}) {
  const database = opts.database ?? (await openDatabase());
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);
  const server = http.createServer(app);
  const manager = new RoomManager({
    db: database.db,
    listen: database.listen,
    dealGraceMs: opts.dealGraceMs ?? config.dealGraceSeconds * 1000,
    log,
  });
  const io = attachSockets(server, database.db, manager, log);
  await manager.init();

  app.use(securityHeaders(config.isProd));
  app.use('/api', express.json({ limit: '1mb' }));
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', attachUser(database.db));
  app.use('/api', apiRouter(database, manager));
  app.use('/api', errorHandler(log));

  const clientMode = opts.client ?? (config.isProd ? 'static' : 'vite');
  let vite: { close: () => Promise<void> } | null = null;
  if (clientMode === 'vite') {
    const { createServer } = await import('vite');
    const v = await createServer({ server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
    app.use(v.middlewares);
    vite = v;
  } else if (clientMode === 'static') {
    const dir = path.resolve(process.cwd(), 'dist/client');
    if (!fs.existsSync(path.join(dir, 'index.html'))) throw new Error('dist/client is missing. Run `npm run build` first.');
    app.use(
      '/assets',
      express.static(path.join(dir, 'assets'), { immutable: true, maxAge: '1y', index: false }),
    );
    app.use(express.static(dir, { index: false, maxAge: '1h' }));
    const html = fs.readFileSync(path.join(dir, 'index.html'));
    app.get(/^\/(?!api\/).*/, (_req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.end(html);
    });
  }

  let closing: Promise<void> | null = null;
  const close = () =>
    (closing ??= (async () => {
      await manager.close();
      await io.close();
      // Socket.IO starts closing the HTTP server; wait until it has (a server that never listened closes at once).
      await new Promise<void>((resolve) => (server.listening ? server.close(() => resolve()) : resolve()));
      await vite?.close();
      if (!opts.database) await database.close();
    })());

  return { app, server, io, manager, database, close };
}

export async function startServer(opts: StartOptions = {}) {
  const built = await createApp(opts);
  const { server } = built;
  await new Promise<void>((resolve) => server.listen(opts.port ?? config.port, opts.host ?? config.host, resolve));
  const port = (server.address() as AddressInfo).port;
  const url = `http://localhost:${port}`;
  return { ...built, url, port };
}
