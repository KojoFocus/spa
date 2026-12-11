import os from 'node:os';
import { log, startServer } from './app';
import { config } from './config';

const started = await startServer();
const lan = Object.values(os.networkInterfaces())
  .flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => `http://${i!.address}:${started.port}`);

log(`SPA ${config.isProd ? 'production' : 'development'} server ready`);
console.log(`\n  Local:    ${started.url}`);
for (const u of lan) console.log(`  Network:  ${u}`);
console.log(`  Database: ${started.database.kind === 'pglite' ? `embedded PostgreSQL (PGlite) at ${config.pgliteDir}` : 'PostgreSQL (DATABASE_URL)'}\n`);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log(`${signal} received, saving rooms and shutting down…`);
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  try {
    await started.close();
  } catch (e) {
    log('Shutdown error', e);
  }
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', (e) => log('Unhandled rejection', e));
