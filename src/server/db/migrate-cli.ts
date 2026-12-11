import { config } from '../config';
import { openDatabase } from './client';

const database = await openDatabase();
console.log(`Migrations applied (${database.kind}${database.kind === 'pglite' ? `: ${config.pgliteDir}` : ''}).`);
await database.close();
