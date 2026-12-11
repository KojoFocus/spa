import { beats, cardLabel, rank, suit, type CardId } from './cards';
import type { RuleConfig } from './rules';
import { other, type DryDeclaration, type ScoreLine, type Seat, type TrickRecord } from './types';

/** Winner of a completed trick. An off-suit card can never win. */
export function trickWinner(leader: Seat, cards: readonly CardId[]): Seat {
  const follower = other(leader);
  return beats(cards[follower], cards[leader]) ? follower : leader;
}

/**
 * Points for a trick won with a low card: 6 = 3, 7 = 2 (1 when a following 7 cuts a led 6), otherwise 1.
 */
export function trickPoints(t: TrickRecord): number {
  const w = t.winner;
  const c = t.cards[w];
  const o = t.cards[other(w)];
  const r = rank(c);
  if (r === 6) return 3;
  if (r === 7) return t.leader !== w && rank(o) === 6 && suit(o) === suit(c) ? 1 : 2;
  return 1;
}

const isLow = (c: CardId) => rank(c) <= 7;

export interface RoundScore {
  winner: Seat;
  points: number;
  lines: ScoreLine[];
  /** null when the winner had no dry declared. */
  drySuccess: boolean | null;
  dryPoints: number;
}

/** True when the dry declared by `seat` succeeded on these five tricks. */
export function drySucceeded(tricks: readonly TrickRecord[], seat: Seat, d: DryDeclaration, rules: RuleConfig): boolean {
  const n = d.cards.length;
  if (n === 0 || n > tricks.length) return false;
  const tail = tricks.slice(-n);
  if (rules.dryStrictOrder) return tail.every((t, i) => t.winner === seat && t.cards[seat] === d.cards[i]);
  return tail.every((t) => t.winner === seat && d.cards.includes(t.cards[seat]));
}

/**
 * Scores a completed round (five tricks):
 *  - final trick points;
 *  - low-card chain: walking back from the final trick, consecutive wins by the same player with the same low rank
 *    (6s after a final 6, 7s after a final 7) add their points. A mixed 6 and 7 stops the chain, so only the most
 *    recent counts. `lowCardChainSameRank: false` and `lowCardChainLength: 2` restore the prototype;
 *  - a successful dry replaces this with multiplier × the summed points of the dry tricks, skipping a trick whose
 *    winning card shares a suit with the next dry trick's card. Chain tricks before the dry tricks add their points
 *    undoubled (the prototype's single-dry bonus).
 */
export function scoreRound(
  tricks: readonly TrickRecord[],
  dries: readonly (DryDeclaration | null)[],
  rules: RuleConfig,
): RoundScore {
  const last = tricks[tricks.length - 1];
  const w = last.winner;
  const lines: ScoreLine[] = [];

  // Low-card chain, walking back from the final trick.
  const chain: TrickRecord[] = [last];
  const finalCard = last.cards[w];
  if (isLow(finalCard)) {
    for (let i = tricks.length - 2; i >= 0 && chain.length < rules.lowCardChainLength; i--) {
      const t = tricks[i];
      const c = t.cards[w];
      if (t.winner !== w || !isLow(c) || (rules.lowCardChainSameRank && rank(c) !== rank(finalCard))) break;
      chain.unshift(t);
    }
  }
  const chainEarlier = chain.slice(0, -1);
  let points = trickPoints(last);
  lines.push({ label: `Final trick · ${cardLabel(last.cards[w])}`, points: trickPoints(last) });
  for (const t of chainEarlier.slice().reverse()) {
    points += trickPoints(t);
    lines.push({ label: `Trick ${tricks.indexOf(t) + 1} · ${cardLabel(t.cards[w])}`, points: trickPoints(t) });
  }

  const d = dries[w];
  let drySuccess: boolean | null = null;
  let dryPoints = 0;
  if (d && d.cards.length) {
    drySuccess = drySucceeded(tricks, w, d, rules);
    if (drySuccess) {
      const tail = tricks.slice(-d.cards.length);
      const eligible = tail.filter((t, i) => i === tail.length - 1 || suit(t.cards[w]) !== suit(tail[i + 1].cards[w]));
      const base = eligible.reduce((sum, t) => sum + trickPoints(t), 0);
      const beforeDry = chainEarlier.filter((t) => !tail.includes(t));
      const bonus = beforeDry.reduce((sum, t) => sum + trickPoints(t), 0);
      points = rules.dryMultiplier * base + bonus;
      dryPoints = points;
      lines.length = 0;
      for (const t of tail) {
        const counted = eligible.includes(t);
        lines.push({
          label: `Dry · ${cardLabel(t.cards[w])}${counted ? '' : ' (same suit follows)'}`,
          points: counted ? trickPoints(t) : 0,
        });
      }
      lines.push({ label: `Dry × ${rules.dryMultiplier}`, points: rules.dryMultiplier * base - base });
      if (bonus) {
        for (const t of beforeDry) lines.push({ label: `Trick ${tricks.indexOf(t) + 1} · ${cardLabel(t.cards[w])}`, points: trickPoints(t) });
      }
    }
  }
  return { winner: w, points, lines, drySuccess, dryPoints };
}

/** Validates a dry declaration's order: no two consecutive cards of the same suit. */
export function validDryOrder(cards: readonly CardId[]): boolean {
  for (let i = 1; i < cards.length; i++) if (suit(cards[i]) === suit(cards[i - 1])) return false;
  return true;
}

/**
 * Finds a valid declaration order for a set of cards (no adjacent same suit), keeping `first` in front when given.
 * Returns null when impossible.
 */
export function arrangeDry(cards: readonly CardId[], first?: CardId): CardId[] | null {
  const rest = cards.filter((c) => c !== first);
  const out: CardId[] = first ? [first] : [];
  const pool = rest.slice();
  const place = (): boolean => {
    if (!pool.length) return true;
    // Most frequent suit first keeps the arrangement feasible.
    const counts = new Map<string, number>();
    for (const c of pool) counts.set(suit(c), (counts.get(suit(c)) ?? 0) + 1);
    const ordered = pool.slice().sort((a, b) => (counts.get(suit(b)) ?? 0) - (counts.get(suit(a)) ?? 0));
    for (const c of ordered) {
      if (out.length && suit(out[out.length - 1]) === suit(c)) continue;
      out.push(c);
      pool.splice(pool.indexOf(c), 1);
      if (place()) return true;
      pool.push(c);
      out.pop();
    }
    return false;
  };
  return place() ? out : null;
}
