/** Team-match aggregation over parallel head-to-head tables (Team A seat 0 vs Team B seat 1). */
export type TeamFormat = 'wins' | 'points';
export type TeamSide = 'A' | 'B';

export interface TableOutcome {
  /** Scores as [Team A player, Team B player]. */
  scores: [number, number];
  finished: boolean;
  /** Winning side, once finished. */
  winner: TeamSide | null;
}

export interface TeamStandings {
  A: { tables: number; points: number };
  B: { tables: number; points: number };
  finished: number;
  total: number;
  decided: boolean;
  winner: TeamSide | 'draw' | null;
}

export function teamStandings(tables: TableOutcome[], format: TeamFormat): TeamStandings {
  const s: TeamStandings = {
    A: { tables: 0, points: 0 },
    B: { tables: 0, points: 0 },
    finished: 0,
    total: tables.length,
    decided: false,
    winner: null,
  };
  for (const t of tables) {
    s.A.points += t.scores[0];
    s.B.points += t.scores[1];
    if (t.finished && t.winner) {
      s[t.winner].tables++;
      s.finished++;
    }
  }
  s.decided = tables.length > 0 && s.finished === tables.length;
  if (s.decided) {
    const keys: ('tables' | 'points')[] = format === 'wins' ? ['tables', 'points'] : ['points', 'tables'];
    s.winner = 'draw';
    for (const k of keys) {
      if (s.A[k] !== s.B[k]) {
        s.winner = s.A[k] > s.B[k] ? 'A' : 'B';
        break;
      }
    }
  }
  return s;
}

/** Pairs Team A member i with Team B member i. */
export function pairTables<T>(teamA: T[], teamB: T[]): [T, T][] {
  if (teamA.length !== teamB.length) throw new Error('Teams must be the same size');
  return teamA.map((a, i) => [a, teamB[i]]);
}
