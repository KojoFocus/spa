import { config } from '../config';
import { openDatabase } from './client';

// Migrations prefer the direct connection: schema changes should not go through a transaction pooler.
const database = await openDatabase({ url: config.databaseListenUrl || undefined, migrate: true });
console.log(`Migrations applied (${database.kind}${database.kind === 'pglite' ? `: ${config.pgliteDir}` : ''}).`);
await database.close();
