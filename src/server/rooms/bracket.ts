/**
 * Single-elimination bracket. Entrants are identified by key. The bracket size is the next power of two;
 * top seeds receive byes. Designed so a round-robin generator can sit beside it later (same Entry type,
 * matches with round/slot and a winner).
 */
export interface BracketEntry {
  key: string;
  name: string;
  seed: number; // 1 = top seed
}

export type BracketMatchStatus = 'waiting' | 'ready' | 'playing' | 'done';

export interface BracketMatch {
  id: string; // r{round}m{slot}
  round: number; // 1-based
  slot: number; // 0-based within the round
  a: string | null;
  b: string | null;
  winner: string | null;
  status: BracketMatchStatus;
  bye: boolean;
  walkover: boolean;
  /** Final score summary for display, e.g. [20, 14] or team tables won. */
  score: [number, number] | null;
}

export interface Bracket {
  size: number;
  rounds: number;
  matches: BracketMatch[];
}

export function nextPow2(n: number): number {
  let p = 2;
  while (p < n) p *= 2;
  return p;
}

/** Standard seed positions: for 8 → [1, 8, 4, 5, 2, 7, 3, 6]. */
export function seedPositions(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

export const matchId = (round: number, slot: number) => `r${round}m${slot}`;

export function generateBracket(entries: BracketEntry[]): Bracket {
  if (entries.length < 2) throw new Error('A tournament needs at least two entrants');
  const size = nextPow2(entries.length);
  const rounds = Math.log2(size);
  const bySeed = new Map(entries.map((e) => [e.seed, e.key]));
  const positions = seedPositions(size);
  const matches: BracketMatch[] = [];
  for (let r = 1; r <= rounds; r++) {
    const count = size / 2 ** r;
    for (let slot = 0; slot < count; slot++)
      matches.push({ id: matchId(r, slot), round: r, slot, a: null, b: null, winner: null, status: 'waiting', bye: false, walkover: false, score: null });
  }
  const bracket: Bracket = { size, rounds, matches };
  for (let slot = 0; slot < size / 2; slot++) {
    const m = get(bracket, 1, slot);
    m.a = bySeed.get(positions[slot * 2]) ?? null;
    m.b = bySeed.get(positions[slot * 2 + 1]) ?? null;
  }
  for (const m of bracket.matches.filter((x) => x.round === 1)) {
    if (m.a && m.b) m.status = 'ready';
    else if (m.a || m.b) {
      m.bye = true;
      finish(bracket, m.id, (m.a ?? m.b)!, null);
    }
  }
  return bracket;
}

function get(b: Bracket, round: number, slot: number): BracketMatch {
  return b.matches.find((m) => m.round === round && m.slot === slot)!;
}

export function findMatch(b: Bracket, id: string): BracketMatch | undefined {
  return b.matches.find((m) => m.id === id);
}

/** Records a winner and advances them. Returns matches that became ready. */
export function finish(b: Bracket, id: string, winner: string, score: [number, number] | null, walkover = false): BracketMatch[] {
  const m = findMatch(b, id);
  if (!m) throw new Error('Unknown match');
  if (m.status === 'done') return [];
  if (winner !== m.a && winner !== m.b) throw new Error('Winner is not in this match');
  m.winner = winner;
  m.status = 'done';
  m.score = score;
  m.walkover = walkover;
  if (m.round === b.rounds) return [];
  const next = get(b, m.round + 1, Math.floor(m.slot / 2));
  if (m.slot % 2 === 0) next.a = winner;
  else next.b = winner;
  if (next.a && next.b && next.status === 'waiting') {
    next.status = 'ready';
    return [next];
  }
  return [];
}

export function champion(b: Bracket): string | null {
  return get(b, b.rounds, 0).winner;
}

export function roundName(round: number, rounds: number): string {
  const fromEnd = rounds - round;
  if (fromEnd === 0) return 'Final';
  if (fromEnd === 1) return 'Semi-finals';
  if (fromEnd === 2) return 'Quarter-finals';
  return `Round of ${2 ** (fromEnd + 1)}`;
}

/** How far an entrant got: champion, final, semi, quarter, round-of-16. */
export function finishFor(b: Bracket, key: string): string {
  if (champion(b) === key) return 'champion';
  let last = 0;
  for (const m of b.matches) if ((m.a === key || m.b === key) && !m.bye) last = Math.max(last, m.round);
  if (!last) last = 1;
  const fromEnd = b.rounds - last;
  return fromEnd === 0 ? 'final' : fromEnd === 1 ? 'semi' : fromEnd === 2 ? 'quarter' : 'round-of-16';
}

/** Orders entrants for seeding. `ratings` maps key → win rate (for 'record' seeding). */
export function seedEntrants<T extends { key: string }>(
  list: T[],
  method: 'random' | 'registration' | 'record',
  rnd: () => number,
  ratings: Map<string, number> = new Map(),
): (T & { seed: number })[] {
  const arr = list.slice();
  if (method === 'random') {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
  } else if (method === 'record') {
    arr.sort((x, y) => (ratings.get(y.key) ?? 0) - (ratings.get(x.key) ?? 0));
  }
  return arr.map((e, i) => ({ ...e, seed: i + 1 }));
}
