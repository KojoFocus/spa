import { rank, suit, type CardId } from '../engine/cards';
import { canDryCard, type RuleConfig } from '../engine/rules';
import { arrangeDry, drySucceeded, scoreRound, trickWinner } from '../engine/scoring';
import { other, type DryDeclaration, type Seat, type TrickRecord } from '../engine/types';

/** Perfect-information round state used inside a determinisation. */
export interface SimState {
  hands: CardId[][];
  leader: Seat;
  /** Card already led in the current trick (by `leader`), if any. */
  lead: CardId | null;
  tricks: TrickRecord[];
  dry: (DryDeclaration | null)[];
}

export interface SearchContext {
  rules: RuleConfig;
  bot: Seat;
  scores: number[];
  target: number;
  /**
   * Largest dry a player may still be credited with in hindsight (a declaration they could still make).
   * 0 disables it. Index by seat. Ignored for a seat that already declared.
   */
  hindsightDry: number[];
  /** Value of winning the match on this round. */
  matchBonus: number;
}

/** Cards a player may play under the follow-suit rule. */
export function followMoves(hand: readonly CardId[], led: CardId | null): CardId[] {
  if (!led) return hand.slice();
  const same = hand.filter((c) => suit(c) === suit(led));
  return same.length ? same : hand.slice();
}

/** Round points for the winner, crediting an undeclared dry the winner could still have made. */
export function evaluateRound(tricks: TrickRecord[], dry: (DryDeclaration | null)[], ctx: SearchContext): { winner: Seat; points: number } {
  const base = scoreRound(tricks, dry, ctx.rules);
  const w = base.winner;
  let points = base.points;
  const limit = ctx.hindsightDry[w];
  if (!dry[w] && limit > 0) {
    for (let k = 1; k <= Math.min(limit, tricks.length); k++) {
      const tail = tricks.slice(-k);
      if (!tail.every((t) => t.winner === w && canDryCard(rank(t.cards[w]), ctx.rules))) break;
      const order = arrangeDry(tail.map((t) => t.cards[w]));
      if (!order) continue;
      const d: DryDeclaration = { cards: order, beforeTrick: tricks.length - k };
      if (!drySucceeded(tricks, w, d, ctx.rules)) continue;
      const alt = dry.slice();
      alt[w] = d;
      points = Math.max(points, scoreRound(tricks, alt, ctx.rules).points);
    }
  }
  return { winner: w, points };
}

export function utility(winner: Seat, points: number, ctx: SearchContext): number {
  let u = winner === ctx.bot ? points : -points;
  if (ctx.matchBonus && ctx.scores[winner] + points >= ctx.target) u += winner === ctx.bot ? ctx.matchBonus : -ctx.matchBonus;
  return u;
}

let nodes = 0;
export const searchStats = () => nodes;

/** Exact alpha-beta minimax over the remaining tricks. Bot maximises. */
export function minimax(s: SimState, ctx: SearchContext, alpha = -Infinity, beta = Infinity): number {
  nodes++;
  if (s.tricks.length === 5 || (s.hands[0].length === 0 && s.hands[1].length === 0 && !s.lead)) {
    const r = evaluateRound(s.tricks, s.dry, ctx);
    return utility(r.winner, r.points, ctx);
  }
  const mover: Seat = s.lead ? other(s.leader) : s.leader;
  const moves = followMoves(s.hands[mover], s.lead);
  const maximizing = mover === ctx.bot;
  let best = maximizing ? -Infinity : Infinity;
  for (const card of moves) {
    const v = minimax(step(s, mover, card), ctx, alpha, beta);
    if (maximizing) {
      if (v > best) best = v;
      if (best > alpha) alpha = best;
    } else {
      if (v < best) best = v;
      if (best < beta) beta = best;
    }
    if (alpha >= beta) break;
  }
  return best;
}

/** Plays `card` for `mover` and returns the next state (copy-on-write). */
export function step(s: SimState, mover: Seat, card: CardId): SimState {
  const hands = s.hands.slice();
  hands[mover] = hands[mover].filter((c) => c !== card);
  if (!s.lead) return { hands, leader: s.leader, lead: card, tricks: s.tricks, dry: s.dry };
  const cards: CardId[] = [];
  cards[s.leader] = s.lead;
  cards[mover] = card;
  const winner = trickWinner(s.leader, cards);
  return { hands, leader: winner, lead: null, tricks: [...s.tricks, { leader: s.leader, cards, winner }], dry: s.dry };
}
