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

/**
 * Real-time layer. Clients authenticate with the session cookie during the handshake and receive only
 * personalised RoomViews (redacted by the engine). Every action is validated by the RoomManager.
 */
export function attachSockets(http: HttpServer, db: DB, manager: RoomManager, log: (m: string, e?: unknown) => void) {
  const io = new Server(http, {
    path: '/socket.io',
    serveClient: false,
    maxHttpBufferSize: 32_000,
    pingInterval: 20_000,
    pingTimeout: 20_000,
    connectionStateRecovery: { maxDisconnectionDuration: 2 * 60_000, skipMiddlewares: false },
    cors: config.allowedOrigins.length ? { origin: config.allowedOrigins, credentials: true } : undefined,
    allowRequest: (req, cb) => {
      // Same-origin by default: reject cross-site WebSocket hijacking.
      const origin = req.headers.origin;
      if (!origin || !config.isProd) return cb(null, true);
      const host = req.headers.host;
      const allowed = config.allowedOrigins.includes(origin) || (host && (origin === `https://${host}` || origin === `http://${host}`));
      cb(null, !!allowed);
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

  const broadcast = async (room: Room) => {
    const sockets = await io.in(`room:${room.code}`).fetchSockets();
    for (const s of sockets) {
      const userId = (s.data as SocketData).userId;
      if (manager.isMember(room, userId)) s.emit('room:state', manager.view(room, userId));
    }
  };
  manager.onChange = (room) => {
    void broadcast(room).catch((e) => log('broadcast failed', e));
  };

  io.on('connection', (socket: Socket) => {
    const data = socket.data as SocketData;
    const budget = socketBudget();

    const handle = (event: string, fn: (payload: Record<string, unknown>, room: Room) => Promise<unknown> | unknown) => {
      socket.on(event, async (payload: unknown, ack?: Ack) => {
        const reply: Ack = typeof ack === 'function' ? ack : () => undefined;
        if (!budget()) {
          reply({ ok: false, error: 'Slow down.', code: 'rate' });
          return;
        }
        try {
          const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
          const room = await manager.require(String(p.code ?? ''));
          if (!manager.isMember(room, data.userId)) throw new RoomError('notMember', 'Join this game first.', 403);
          const out = await fn(p, room);
          reply({ ok: true, data: out });
        } catch (e) {
          if (e instanceof RoomError) reply({ ok: false, error: e.message, code: e.code });
          else {
            log(`socket ${event} failed`, e);
            reply({ ok: false, error: 'Something went wrong.' });
          }
        }
      });
    };

    handle('room:watch', (_p, room) => {
      if (!data.rooms.has(room.code)) {
        data.rooms.add(room.code);
        void socket.join(`room:${room.code}`);
        manager.setPresence(room.code, data.userId, +1);
      }
      return manager.view(room, data.userId);
    });
    handle('room:unwatch', (_p, room) => {
      if (data.rooms.delete(room.code)) {
        void socket.leave(`room:${room.code}`);
        manager.setPresence(room.code, data.userId, -1);
      }
    });
    handle('room:start', (_p, room) => manager.start(room, data.userId));
    handle('room:leave', (_p, room) => manager.leave(room, data.userId));
    handle('room:kick', (p, room) => manager.kick(room, data.userId, String(p.userId)));
    handle('room:team', (p, room) => manager.setTeam(room, data.userId, String(p.userId ?? data.userId), p.team as 'A' | 'B'));
    handle('room:entry', (p, room) => manager.setEntry(room, data.userId, p.entry));
    handle('game:act', (p, room) => manager.act(room, data.userId, { tableId: p.tableId, actionId: p.actionId, action: p.action }));
    handle('game:rematch', (p, room) => manager.rematch(room, data.userId, p.tableId));
    handle('tour:walkover', (p, room) => manager.walkover(room, data.userId, p.matchId, p.winner));
    handle('table:award', (p, room) => manager.award(room, data.userId, p.tableId, p.winnerSeat));

    socket.on('disconnect', () => {
      for (const code of data.rooms) manager.setPresence(code, data.userId, -1);
      data.rooms.clear();
    });
  });

  return io;
}
