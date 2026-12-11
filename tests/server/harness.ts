import { io, type Socket } from 'socket.io-client';
import { decide, newBotMemory, type BotMemory } from '../../src/ai/bot';
import { startServer } from '../../src/server/app';
import { openDatabase, type Database } from '../../src/server/db/client';
import type { RoomView } from '../../src/shared/protocol';

export async function testServer(opts: { database?: Database; dealGraceMs?: number } = {}) {
  process.env.DISABLE_RATE_LIMIT = '1';
  const database = opts.database ?? (await openDatabase({ pgliteDir: 'memory://' }));
  const server = await startServer({ port: 0, host: '127.0.0.1', database, client: 'none', dealGraceMs: opts.dealGraceMs ?? 60_000, quiet: true });
  const base = `http://127.0.0.1:${server.port}`;
  return { ...server, base, database };
}

/** A test player: cookie-based HTTP client plus a Socket.IO connection. */
export class Player {
  cookie = '';
  socket: Socket | null = null;
  payloads: string[] = [];
  memory: BotMemory = newBotMemory();
  id = '';

  constructor(
    public base: string,
    public name: string,
  ) {}

  async api<T = unknown>(path: string, body?: unknown, method?: string): Promise<{ status: number; data: T; headers: Headers }> {
    const res = await fetch(this.base + '/api' + path, {
      method: method ?? (body !== undefined ? 'POST' : 'GET'),
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) {
      const m = /spa_sid=([^;]*)/.exec(set);
      if (m) this.cookie = m[1] ? `spa_sid=${m[1]}` : '';
    }
    const text = await res.text();
    return { status: res.status, data: (text ? JSON.parse(text) : null) as T, headers: res.headers };
  }

  async guest() {
    const r = await this.api<{ user: { id: string } }>('/auth/guest', { name: this.name });
    this.id = r.data.user.id;
    return r;
  }

  async connect() {
    this.socket = io(this.base, { path: '/api/socket.io', transports: ['websocket'], extraHeaders: { cookie: this.cookie }, reconnection: false, forceNew: true });
    this.socket.on('room:state', (v: RoomView) => this.payloads.push(JSON.stringify(v)));
    await new Promise<void>((resolve, reject) => {
      this.socket!.once('connect', () => resolve());
      this.socket!.once('connect_error', reject);
    });
  }

  disconnect() {
    this.socket?.disconnect();
    this.socket = null;
  }

  emit<T = unknown>(event: string, payload: Record<string, unknown>): Promise<T> {
    return new Promise((resolve, reject) => {
      this.socket!.timeout(10_000).emit(event, payload, (err: Error | null, res: { ok: boolean; data?: T; error?: string; code?: string }) => {
        if (err) return reject(err);
        if (!res.ok) return reject(Object.assign(new Error(res.error), { code: res.code }));
        resolve(res.data as T);
      });
    });
  }

  async view(code: string): Promise<RoomView> {
    const v = await this.emit<RoomView>('room:watch', { code });
    this.payloads.push(JSON.stringify(v));
    return v;
  }
}

/**
 * Drives every listed player with the Beginner bot until their tables finish, the way a real client would:
 * only through their own redacted RoomView. Returns the number of actions sent.
 */
export async function playOut(code: string, players: Player[], opts: { maxSteps?: number; check?: (views: Map<Player, RoomView>) => void } = {}) {
  let steps = 0;
  for (let guard = 0; guard < (opts.maxSteps ?? 6000); guard++) {
    const views = new Map<Player, RoomView>();
    for (const p of players) views.set(p, await p.view(code));
    opts.check?.(views);
    let acted = false;
    for (const p of players) {
      const v = views.get(p)!;
      const t = v.myTable;
      if (!t || t.view.phase === 'matchEnd') continue;
      let action: Record<string, unknown> | null = null;
      if (t.view.phase === 'roundEnd' || t.view.phase === 'deal') {
        if (t.canDeal) action = { type: 'next', shuffle: t.view.needsShuffle };
        else if (t.canReady) action = { type: 'ready' };
      } else {
        const d = decide(t.view, 'beginner', p.memory);
        if (d.action) {
          const { seat: _seat, ...rest } = d.action;
          void _seat;
          action = rest;
        }
      }
      if (!action) continue;
      await p.emit('game:act', { code, tableId: t.id, actionId: crypto.randomUUID(), action });
      steps++;
      acted = true;
      break;
    }
    if (!acted) {
      const unfinished = players.some((p) => {
        const t = views.get(p)!.myTable;
        return t && t.view.phase !== 'matchEnd';
      });
      if (!unfinished) return steps;
    }
  }
  throw new Error('playOut did not finish');
}
