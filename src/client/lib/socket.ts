import { io, type Socket } from 'socket.io-client';
import { ensureSession } from './session';

let socket: Socket | null = null;

export function getSocket(): Socket {
  if (!socket) {
    // WebSocket only: serverless hosts cannot keep long-polling sessions on one instance.
    socket = io({ path: '/api/socket.io', withCredentials: true, transports: ['websocket'], autoConnect: false });
    socket.on('connect_error', async (err) => {
      if (err.message === 'unauthorized') {
        try {
          await ensureSession();
          setTimeout(() => socket?.connect(), 300);
        } catch {
          /* stay disconnected; UI shows offline */
        }
      }
    });
  }
  if (!socket.connected && !socket.active) socket.connect();
  return socket;
}

export class SocketError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

/** Emits with acknowledgement; rejects with the server's message. */
export function emit<T = unknown>(event: string, payload: Record<string, unknown>, timeoutMs = 10_000): Promise<T> {
  const s = getSocket();
  return new Promise<T>((resolve, reject) => {
    s.timeout(timeoutMs).emit(event, payload, (err: Error | null, res?: { ok: boolean; data?: T; error?: string; code?: string }) => {
      if (err) return reject(new SocketError('Connection lost. Retrying…', 'timeout'));
      if (!res?.ok) return reject(new SocketError(res?.error ?? 'Something went wrong.', res?.code));
      resolve(res.data as T);
    });
  });
}
