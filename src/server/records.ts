import { and, desc, eq, gte, inArray, lte, ne, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { GameEvent, MatchState } from '../engine/types';
import type { DB } from './db/client';
import { matches, matchEvents, matchPlayers, teamMatches, teamMatchMembers, tournamentEntries, tournaments } from './db/schema';

export type MatchMode = 'computer' | 'friend' | 'team' | 'tournament';

export interface RecordPlayer {
  userId: string | null;
  name: string;
  isBot: boolean;
  team?: 'A' | 'B' | null;
}

export interface MatchRecordInput {
  sourceKey: string;
  mode: MatchMode;
  difficulty?: string | null;
  state: MatchState;
  players: [RecordPlayer, RecordPlayer];
  startedAt: Date;
  endedAt: Date;
  roomCode?: string | null;
  teamMatchId?: string | null;
  tournamentId?: string | null;
  tournamentRound?: number | null;
  events: GameEvent[];
  verified?: boolean;
}

/** Stores a finished match once. Repeated calls with the same sourceKey return the existing id. */
export async function recordMatch(db: DB, input: MatchRecordInput): Promise<{ id: string; created: boolean }> {
  const s = input.state;
  const winner = s.winner;
  if (s.phase !== 'matchEnd' || winner === null) throw new Error('Match is not finished');
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(matches)
      .values({
        sourceKey: input.sourceKey,
        mode: input.mode,
        difficulty: input.difficulty ?? null,
        target: s.target,
        rounds: s.round,
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        durationMs: Math.max(0, Math.min(2_000_000_000, input.endedAt.getTime() - input.startedAt.getTime())),
        forfeit: s.resigned !== null,
        winnerSeat: winner,
        roomCode: input.roomCode ?? null,
        teamMatchId: input.teamMatchId ?? null,
        tournamentId: input.tournamentId ?? null,
        tournamentRound: input.tournamentRound ?? null,
        verified: input.verified ?? true,
      })
      .onConflictDoNothing({ target: matches.sourceKey })
      .returning({ id: matches.id });
    if (!inserted.length) {
      const existing = await tx.select({ id: matches.id }).from(matches).where(eq(matches.sourceKey, input.sourceKey)).limit(1);
      return { id: existing[0].id, created: false };
    }
    const id = inserted[0].id;
    await tx.insert(matchPlayers).values(
      input.players.map((p, seat) => ({
        matchId: id,
        seat,
        userId: p.userId,
        displayName: p.name,
        isBot: p.isBot,
        team: p.team ?? null,
        score: s.scores[seat],
        won: winner === seat,
        roundsWon: s.stats[seat].roundsWon,
        driesDeclared: s.stats[seat].driesDeclared,
        driesWon: s.stats[seat].driesWon,
        ogbanCommitted: s.stats[seat].ogbanCommitted,
        ogbanCaught: s.stats[seat].ogbanCaught,
        ogbanConceded: s.stats[seat].ogbanConceded,
      })),
    );
    if (input.events.length) {
      const rows = input.events.slice(0, 5000).map((e, i) => ({ matchId: id, seq: i, type: e.type, payload: e as unknown as Record<string, unknown> }));
      for (let i = 0; i < rows.length; i += 500) await tx.insert(matchEvents).values(rows.slice(i, i + 500));
    }
    return { id, created: true };
  });
}

export interface TeamRecordInput {
  id: string;
  sourceKey: string;
  roomCode: string;
  tournamentId?: string | null;
  tournamentRound?: number | null;
  teamSize: number;
  format: string;
  names: { A: string; B: string };
  winner: 'A' | 'B' | 'draw';
  tables: { A: number; B: number };
  points: { A: number; B: number };
  members: { userId: string | null; name: string; team: 'A' | 'B'; position: number }[];
}

export async function recordTeamMatch(db: DB, t: TeamRecordInput): Promise<boolean> {
  return db.transaction(async (tx) => {
    const r = await tx
      .insert(teamMatches)
      .values({
        id: t.id,
        sourceKey: t.sourceKey,
        roomCode: t.roomCode,
        tournamentId: t.tournamentId ?? null,
        tournamentRound: t.tournamentRound ?? null,
        teamSize: t.teamSize,
        format: t.format,
        teamAName: t.names.A,
        teamBName: t.names.B,
        winner: t.winner,
        tablesA: t.tables.A,
        tablesB: t.tables.B,
        pointsA: t.points.A,
        pointsB: t.points.B,
      })
      .onConflictDoNothing({ target: teamMatches.sourceKey })
      .returning({ id: teamMatches.id });
    if (!r.length) return false;
    if (t.members.length) await tx.insert(teamMatchMembers).values(t.members.map((m) => ({ teamMatchId: t.id, ...m, displayName: m.name })));
    return true;
  });
}

export interface TournamentRecordInput {
  id: string;
  sourceKey: string;
  roomCode: string;
  name: string;
  entrants: 'individual' | 'team';
  teamSize: number | null;
  size: number;
  target: number;
  championName: string;
  bracket: unknown;
  startedAt: Date;
  entries: { userId: string | null; displayName: string; entryName: string; seed: number; finish: string }[];
}

export async function recordTournament(db: DB, t: TournamentRecordInput): Promise<boolean> {
  return db.transaction(async (tx) => {
    const r = await tx
      .insert(tournaments)
      .values({
        id: t.id,
        sourceKey: t.sourceKey,
        roomCode: t.roomCode,
        name: t.name,
        entrants: t.entrants,
        teamSize: t.teamSize,
        size: t.size,
        target: t.target,
        championName: t.championName,
        bracket: t.bracket as Record<string, unknown>,
        startedAt: t.startedAt,
      })
      .onConflictDoNothing({ target: tournaments.sourceKey })
      .returning({ id: tournaments.id });
    if (!r.length) return false;
    if (t.entries.length) await tx.insert(tournamentEntries).values(t.entries.map((e) => ({ tournamentId: t.id, ...e })));
    return true;
  });
}

// ------------------------------------------------------------------------------------------------ queries

export interface RecordFilters {
  opponent?: string; // user id, or "bot:<difficulty>"
  from?: Date;
  to?: Date;
  mode?: MatchMode;
  teamMatchId?: string;
  tournamentId?: string;
  limit?: number;
  offset?: number;
}

const opp = alias(matchPlayers, 'opp');

function conditions(userId: string, f: RecordFilters): SQL[] {
  const c: SQL[] = [eq(matchPlayers.userId, userId)];
  if (f.from) c.push(gte(matches.endedAt, f.from));
  if (f.to) c.push(lte(matches.endedAt, f.to));
  if (f.mode) c.push(eq(matches.mode, f.mode));
  if (f.teamMatchId) c.push(eq(matches.teamMatchId, f.teamMatchId));
  if (f.tournamentId) c.push(eq(matches.tournamentId, f.tournamentId));
  if (f.opponent) {
    if (f.opponent.startsWith('bot:')) c.push(and(eq(opp.isBot, true), eq(matches.difficulty, f.opponent.slice(4)))!);
    else c.push(eq(opp.userId, f.opponent));
  }
  return c;
}

export async function listMatches(db: DB, userId: string, f: RecordFilters) {
  const rows = await db
    .select({
      id: matches.id,
      mode: matches.mode,
      difficulty: matches.difficulty,
      target: matches.target,
      rounds: matches.rounds,
      endedAt: matches.endedAt,
      durationMs: matches.durationMs,
      forfeit: matches.forfeit,
      teamMatchId: matches.teamMatchId,
      tournamentId: matches.tournamentId,
      myScore: matchPlayers.score,
      won: matchPlayers.won,
      myDries: matchPlayers.driesWon,
      myOgbanCommitted: matchPlayers.ogbanCommitted,
      myOgbanCaught: matchPlayers.ogbanCaught,
      oppName: opp.displayName,
      oppUserId: opp.userId,
      oppIsBot: opp.isBot,
      oppScore: opp.score,
    })
    .from(matchPlayers)
    .innerJoin(matches, eq(matches.id, matchPlayers.matchId))
    .innerJoin(opp, and(eq(opp.matchId, matches.id), ne(opp.seat, matchPlayers.seat)))
    .where(and(...conditions(userId, f)))
    .orderBy(desc(matches.endedAt))
    .limit(Math.min(500, f.limit ?? 50))
    .offset(f.offset ?? 0);
  return rows.map((r) => ({ ...r, endedAt: r.endedAt.toISOString() }));
}

export async function summary(db: DB, userId: string, f: RecordFilters = {}) {
  const rows = await db
    .select({
      won: matchPlayers.won,
      endedAt: matches.endedAt,
      driesWon: matchPlayers.driesWon,
      driesDeclared: matchPlayers.driesDeclared,
      ogbanCommitted: matchPlayers.ogbanCommitted,
      ogbanCaught: matchPlayers.ogbanCaught,
      ogbanConceded: matchPlayers.ogbanConceded,
      score: matchPlayers.score,
      oppScore: opp.score,
    })
    .from(matchPlayers)
    .innerJoin(matches, eq(matches.id, matchPlayers.matchId))
    .innerJoin(opp, and(eq(opp.matchId, matches.id), ne(opp.seat, matchPlayers.seat)))
    .where(and(...conditions(userId, f)))
    .orderBy(matches.endedAt);
  let best = 0;
  let run = 0;
  for (const r of rows) {
    run = r.won ? run + 1 : 0;
    best = Math.max(best, run);
  }
  let current = 0;
  let currentKind: 'W' | 'L' | null = null;
  for (let i = rows.length - 1; i >= 0; i--) {
    const k = rows[i].won ? 'W' : 'L';
    if (currentKind === null) currentKind = k;
    if (k !== currentKind) break;
    current++;
  }
  const won = rows.filter((r) => r.won).length;
  const sum = (k: 'driesWon' | 'driesDeclared' | 'ogbanCommitted' | 'ogbanCaught' | 'ogbanConceded' | 'score' | 'oppScore') =>
    rows.reduce((a, r) => a + r[k], 0);
  return {
    played: rows.length,
    won,
    lost: rows.length - won,
    winRate: rows.length ? won / rows.length : 0,
    streak: { kind: currentKind, length: current },
    bestWinStreak: best,
    driesWon: sum('driesWon'),
    driesDeclared: sum('driesDeclared'),
    ogbanCommitted: sum('ogbanCommitted'),
    ogbanCaught: sum('ogbanCaught'),
    ogbanConceded: sum('ogbanConceded'),
    pointsFor: sum('score'),
    pointsAgainst: sum('oppScore'),
  };
}

/** Opponents (people and computer levels) this user has played, with counts. */
export async function opponents(db: DB, userId: string) {
  const rows = await db
    .select({
      userId: opp.userId,
      name: sql<string>`max(${opp.displayName})`,
      isBot: opp.isBot,
      difficulty: matches.difficulty,
      played: sql<number>`count(*)::int`,
      won: sql<number>`sum(case when ${matchPlayers.won} then 1 else 0 end)::int`,
    })
    .from(matchPlayers)
    .innerJoin(matches, eq(matches.id, matchPlayers.matchId))
    .innerJoin(opp, and(eq(opp.matchId, matches.id), ne(opp.seat, matchPlayers.seat)))
    .where(eq(matchPlayers.userId, userId))
    .groupBy(opp.userId, opp.isBot, matches.difficulty);
  return rows
    .map((r) => ({ ...r, key: r.isBot ? `bot:${r.difficulty}` : r.userId }))
    .filter((r) => r.key)
    .sort((a, b) => b.played - a.played);
}

/** Head-to-head between two people, from both players' records. */
export async function headToHead(db: DB, userId: string, otherId: string) {
  const list = await listMatches(db, userId, { opponent: otherId, limit: 500 });
  const mine = list.filter((m) => m.won).length;
  return {
    played: list.length,
    wins: mine,
    losses: list.length - mine,
    pointsFor: list.reduce((a, m) => a + m.myScore, 0),
    pointsAgainst: list.reduce((a, m) => a + m.oppScore, 0),
    opponentName: list[0]?.oppName ?? null,
    recent: list.slice(0, 10),
    leader: mine === list.length - mine ? 'level' : mine > list.length - mine ? 'you' : 'them',
  };
}

export async function teamRecords(db: DB, userId: string) {
  const rows = await db
    .select({ tm: teamMatches, team: teamMatchMembers.team })
    .from(teamMatchMembers)
    .innerJoin(teamMatches, eq(teamMatches.id, teamMatchMembers.teamMatchId))
    .where(eq(teamMatchMembers.userId, userId))
    .orderBy(desc(teamMatches.completedAt))
    .limit(200);
  if (!rows.length) return [];
  const members = await db
    .select()
    .from(teamMatchMembers)
    .where(
      inArray(
        teamMatchMembers.teamMatchId,
        rows.map((r) => r.tm.id),
      ),
    );
  return rows.map(({ tm, team }) => ({
    id: tm.id,
    myTeam: team,
    names: { A: tm.teamAName, B: tm.teamBName },
    winner: tm.winner,
    tables: { A: tm.tablesA, B: tm.tablesB },
    points: { A: tm.pointsA, B: tm.pointsB },
    teamSize: tm.teamSize,
    format: tm.format,
    completedAt: tm.completedAt.toISOString(),
    tournamentId: tm.tournamentId,
    members: members.filter((m) => m.teamMatchId === tm.id).map((m) => ({ name: m.displayName, team: m.team, userId: m.userId })),
  }));
}

export async function tournamentRecords(db: DB, userId: string) {
  const rows = await db
    .select({ t: tournaments, finish: tournamentEntries.finish, entryName: tournamentEntries.entryName, seed: tournamentEntries.seed })
    .from(tournamentEntries)
    .innerJoin(tournaments, eq(tournaments.id, tournamentEntries.tournamentId))
    .where(eq(tournamentEntries.userId, userId))
    .orderBy(desc(tournaments.completedAt))
    .limit(200);
  return rows.map(({ t, finish, entryName, seed }) => ({
    id: t.id,
    name: t.name,
    entrants: t.entrants,
    size: t.size,
    champion: t.championName,
    finish,
    entryName,
    seed,
    completedAt: t.completedAt.toISOString(),
  }));
}

export function toCsv(rows: Awaited<ReturnType<typeof listMatches>>): string {
  const head = ['date', 'mode', 'difficulty', 'opponent', 'result', 'your_score', 'opponent_score', 'target', 'rounds', 'duration_min', 'forfeit', 'dries_won', 'ogban_committed', 'ogban_caught'];
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    // Guard against spreadsheet formula injection.
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = rows.map((r) =>
    [
      r.endedAt,
      r.mode,
      r.difficulty ?? '',
      r.oppName,
      r.won ? 'won' : 'lost',
      r.myScore,
      r.oppScore,
      r.target,
      r.rounds,
      (r.durationMs / 60000).toFixed(1),
      r.forfeit,
      r.myDries,
      r.myOgbanCommitted,
      r.myOgbanCaught,
    ]
      .map(esc)
      .join(','),
  );
  return [head.join(','), ...lines].join('\n') + '\n';
}
