/**
 * Vercel Function entry. Vercel runs this module on demand, possibly as several instances at once, and sends every
 * /api request (including the Socket.IO WebSocket) to it. The static client is served by Vercel's CDN.
 */
import http from 'node:http';
import { createApp, log } from './app';
import { config } from './config';

async function build(): Promise<http.Server> {
  try {
    const { server } = await createApp({ client: 'none' });
    return server;
  } catch (e) {
    // Most likely no database is connected yet. Solo play keeps working; online play and records answer 503.
    log('Server could not start', e);
    const error = config.databaseUrl ? 'The online service is unavailable. Please try again later.' : 'Online play is not set up yet.';
    return http.createServer((_req, res) => {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error, status: 'unavailable' }));
    });
  }
}

export default await build();
