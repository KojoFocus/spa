import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { parseCookies, SESSION_COOKIE, userFromToken } from './auth';
import { config } from './config';
import type { DB } from './db/client';
import { socketBudget } from './rateLimit';
import { RoomError, type RoomManager } from './rooms/manager';
import type { Room } from './rooms/types';

type Ack = (res: { ok: true; data?: unknown } | { ok: false; error: string; code?: string }) => void;

interface SocketData {
  userId: string;
  rooms: Set<string>;
}

export const SOCKET_PATH = '/api/socket.io';

/** First value of a possibly comma-separated forwarded header. */
const firstHeader = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.split(',')[0]?.trim();

/**
 * Real-time layer. Clients authenticate with the session cookie during the handshake and receive only
 * personalised RoomViews (redacted by the engine). Every action is validated by the RoomManager.
 *
 * Several server instances may run at once (serverless hosting). A client can reach any of them: room state lives in
 * the database and instances tell each other about changes, so each instance only talks to its own sockets.
 */
export function attachSockets(http: HttpServer, db: DB, manager: RoomManager, log: (m: string, e?: unknown) => void) {
  const io = new Server(http, {
    path: SOCKET_PATH,
    serveClient: false,
    // Serverless platforms cannot keep long-polling sessions on one instance.
    transports: ['websocket'],
    maxHttpBufferSize: 32_000,
    pingInterval: 20_000,
    pingTimeout: 20_000,
    cors: config.allowedOrigins.length ? { origin: config.allowedOrigins, credentials: true } : undefined,
    allowRequest: (req, cb) => {
      // Same-origin by default: reject cross-site WebSocket hijacking.
      const origin = req.headers.origin;
      if (!origin || !config.isProd) return cb(null, true);
      const hosts = [req.headers.host, config.trustProxy ? firstHeader(req.headers['x-forwarded-host']) : undefined].filter(Boolean);
      const allowed = config.allowedOrigins.includes(origin) || hosts.some((h) => origin === `https://${h}` || origin === `http://${h}`);
      cb(null, allowed);
    },
  });

  io.use(async (socket, next) => {
    try {
      const token = parseCookies(socket.handshake.headers.cookie)[SESSION_COOKIE];
      const user = await userFromToken(db, token);
      if (!user) return next(new Error('unauthorized'));
      (socket.data as SocketData).userId = user.id;
      (socket.data as SocketData).rooms = new Set();
      next();
    } catch (e) {
      next(e as Error);
    }
  });

  const channel = (code: string) => `room:${code}`;

  manager.hasWatchers = (code) => (io.sockets.adapter.rooms.get(channel(code))?.size ?? 0) > 0;
  manager.onChange = async (room: Room) => {
    const sockets = await io.in(channel(room.code)).fetchSockets();
    if (!sockets.length) return;
    const online = await manager.onlineUsers(room.code);
    for (const s of sockets) {
      const userId = (s.data as SocketData).userId;
      if (manager.isMember(room, userId)) s.emit('room:state', manager.view(room, userId, online));
    }
  };

  io.on('connection', (socket: Socket) => {
    const data = socket.data as SocketData;
    const budget = socketBudget();

    const on = (event: string, fn: (payload: Record<string, unknown>) => Promise<unknown>) => {
      socket.on(event, async (payload: unknown, ack?: Ack) => {
        const reply: Ack = typeof ack === 'function' ? ack : () => undefined;
        if (!budget()) {
          reply({ ok: false, error: 'Slow down.', code: 'rate' });
          return;
        }
        try {
          const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
          reply({ ok: true, data: await fn(p) });
        } catch (e) {
          if (e instanceof RoomError) reply({ ok: false, error: e.message, code: e.code });
          else {
            log(`socket ${event} failed`, e);
            reply({ ok: false, error: 'Something went wrong.' });
          }
        }
      });
    };
    const member = (room: Room) => {
      if (!manager.isMember(room, data.userId)) throw new RoomError('notMember', 'Join this game first.', 403);
    };
    /** A change to a room, applied under its lock by whichever instance received it. */
    const change = (event: string, fn: (p: Record<string, unknown>, room: Room, db: DB) => unknown) =>
      on(event, async (p) => {
        await manager.mutate(String(p.code ?? ''), async (room, tx) => {
          member(room);
          await fn(p, room, tx);
        });
      });

    // Subscribes, and doubles as the client's periodic check-in: it refreshes presence and returns the current view.
    on('room:watch', async (p) => {
      const room = await manager.require(String(p.code ?? ''));
      member(room);
      if (!data.rooms.has(room.code)) {
        data.rooms.add(room.code);
        await socket.join(channel(room.code));
      }
      await manager.watch(socket.id, room.code, data.userId);
      return manager.view(room, data.userId, await manager.onlineUsers(room.code));
    });
    on('room:unwatch', async (p) => {
      const code = String(p.code ?? '').toUpperCase();
      if (data.rooms.delete(code)) {
        await socket.leave(channel(code));
        await manager.unwatch(socket.id, code);
      }
    });
    change('room:start', (_p, room, tx) => manager.start(room, data.userId, tx));
    change('room:leave', (_p, room) => manager.leave(room, data.userId));
    change('room:kick', (p, room) => manager.kick(room, data.userId, String(p.userId)));
    change('room:team', (p, room) => manager.setTeam(room, data.userId, String(p.userId ?? data.userId), p.team as 'A' | 'B'));
    change('room:entry', (p, room) => manager.setEntry(room, data.userId, p.entry));
    change('game:act', (p, room) => manager.act(room, data.userId, { tableId: p.tableId, actionId: p.actionId, action: p.action }));
    change('game:rematch', (p, room) => manager.rematch(room, data.userId, p.tableId));
    change('tour:walkover', (p, room) => manager.walkover(room, data.userId, p.matchId, p.winner));
    change('table:award', async (p, room, tx) => manager.award(room, data.userId, p.tableId, p.winnerSeat, await manager.onlineUsers(room.code, tx)));

    socket.on('disconnect', () => {
      data.rooms.clear();
      void manager.disconnect(socket.id).catch((e) => log('presence update failed', e));
    });
  });

  return io;
}
