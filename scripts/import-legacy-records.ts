/**
 * Imports results from the 1.2 starter's records.json into the database.
 *   npm run db:import-legacy -- path/to/records.json
 *
 * Legacy records were keyed by display name only, so imported matches are stored without accounts (user_id null).
 * They are kept for history and analysis; they do not appear in any player's personal records.
 * Running the import twice does not duplicate anything (source keys are unique).
 */
import fs from 'node:fs';
import { matches, matchPlayers } from '../src/server/db/schema';
import { openDatabase } from '../src/server/db/client';

interface LegacyRecord {
  date: string;
  code: string;
  mode: string;
  players: { name: string; id: string }[];
  tables: { ids: string[]; score: number[] }[];
}

const file = process.argv[2] ?? 'records.json';
if (!fs.existsSync(file)) {
  console.error(`No legacy records at ${file}`);
  process.exit(1);
}
const records = JSON.parse(fs.readFileSync(file, 'utf8')) as LegacyRecord[];
const { db, close } = await openDatabase();
let imported = 0;
for (const r of records) {
  for (const [i, t] of r.tables.entries()) {
    const sourceKey = `legacy:${r.code}:${r.date}:${i}`;
    const winnerSeat = t.score[0] >= t.score[1] ? 0 : 1;
    const ended = new Date(r.date);
    const rows = await db
      .insert(matches)
      .values({
        sourceKey,
        mode: r.mode === 'private' ? 'friend' : r.mode === 'team' ? 'team' : 'tournament',
        target: Math.max(...t.score, 1),
        rounds: 0,
        startedAt: ended,
        endedAt: ended,
        durationMs: 0,
        winnerSeat,
        roomCode: r.code,
        verified: false,
      })
      .onConflictDoNothing({ target: matches.sourceKey })
      .returning({ id: matches.id });
    if (!rows.length) continue;
    await db.insert(matchPlayers).values(
      t.ids.map((id, seat) => ({
        matchId: rows[0].id,
        seat,
        userId: null,
        displayName: r.players.find((p) => p.id === id)?.name ?? 'Player',
        isBot: false,
        score: t.score[seat],
        won: seat === winnerSeat,
      })),
    );
    imported++;
  }
}
console.log(`Imported ${imported} legacy matches from ${file}.`);
await close();
