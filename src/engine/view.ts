import type { CardId } from './cards';
import { canExchange, exchangeReason, exchangeSelector, needsShuffle } from './engine';
import type { RuleConfig } from './rules';
import {
  other,
  type CurrentTrick,
  type ExchangeReason,
  type GameEvent,
  type MatchState,
  type Phase,
  type RoundResult,
  type Seat,
  type SeatStats,
  type TrickRecord,
} from './types';

export interface OpponentDryView {
  /** The exposed first card while it is still in the opponent's hand, otherwise null. */
  exposed: CardId | null;
  /** Dried cards still in the opponent's hand and not exposed. */
  hidden: number;
  /** Total declared. */
  count: number;
  /** Dried cards the opponent has already played this round. They came off the table face up, so they are public. */
  played: CardId[];
}

export interface PlayerView {
  seat: Seat;
  phase: Phase;
  target: number;
  scores: number[];
  round: number;
  starter: Seat;
  turn: Seat;
  hand: CardId[];
  handCounts: number[];
  stockCount: number;
  needsShuffle: boolean;
  shuffles: number;
  /** Cards played in earlier rounds since the last shuffle. They are public, and the UI shows them face down. */
  earlierPlayed: CardId[];
  /** Exchanged or uncollected cards since the last shuffle: count only. */
  hiddenDiscardCount: number;
  /** Cards this player exchanged away since the last shuffle (private to them). */
  myExchanged: CardId[];
  trick: CurrentTrick;
  tricks: TrickRecord[];
  myDry: CardId[] | null;
  opponentDry: OpponentDryView | null;
  exchange: {
    ready: boolean[];
    /** This player's qualifying reason, if they may still exchange. */
    reason: ExchangeReason | null;
    selector: 'self' | 'opponent' | null;
    /** This player is waiting for the opponent to pick blind. */
    awaitingOpponent: boolean;
    /** The opponent asked this player to choose blind: number of face-down cards to choose from. */
    chooseFor: { count: number; reason: ExchangeReason } | null;
    counts: number[];
  };
  lastResult: RoundResult | null;
  winner: Seat | null;
  resigned: Seat | null;
  stats: SeatStats[];
  rules: RuleConfig;
  seq: number;
}

/**
 * The only function that turns secret match state into something a player (or a bot) may see.
 * It never includes the opponent's hand, the stock order, the seed, the opponent's exchanged cards,
 * hidden dried cards or Ogban offense records.
 */
export function viewFor(s: MatchState, seat: Seat): PlayerView {
  const opp = other(seat);
  const od = s.dry[opp];
  let opponentDry: OpponentDryView | null = null;
  if (od) {
    const inHand = od.cards.filter((c) => s.hands[opp].includes(c));
    const exposed = s.hands[opp].includes(od.cards[0]) ? od.cards[0] : null;
    // In playing order (public), not declared order.
    const onTable = [...s.tricks.map((t) => t.cards[opp]), s.trick.cards[opp]];
    const played = onTable.filter((c): c is CardId => !!c && od.cards.includes(c));
    opponentDry = { exposed, hidden: inHand.length - (exposed ? 1 : 0), count: od.cards.length, played };
  }
  const reason = s.phase === 'exchange' && !s.exchange.ready[seat] && canExchange(s, seat) ? exchangeReason(s.hands[seat]) : null;
  const incoming = s.exchange.pending[opp];
  return {
    seat,
    phase: s.phase,
    target: s.target,
    scores: s.scores.slice(),
    round: s.round,
    starter: s.starter,
    turn: s.turn,
    hand: s.hands[seat].slice(),
    handCounts: s.hands.map((h) => h.length),
    stockCount: s.stock.length,
    needsShuffle: needsShuffle(s),
    shuffles: s.shuffles,
    earlierPlayed: s.discard.filter((d) => d.kind === 'played' && d.round < s.round).map((d) => d.card),
    hiddenDiscardCount: s.discard.filter((d) => d.kind !== 'played').length,
    myExchanged: s.discard.filter((d) => d.kind === 'exchanged' && d.owner === seat && d.round === s.round).map((d) => d.card),
    trick: { leader: s.trick.leader, cards: s.trick.cards.slice() },
    tricks: structuredClone(s.tricks),
    myDry: s.dry[seat] ? s.dry[seat]!.cards.slice() : null,
    opponentDry,
    exchange: {
      ready: s.exchange.ready.slice(),
      reason,
      selector: reason ? exchangeSelector(s, seat, reason) : null,
      awaitingOpponent: !!s.exchange.pending[seat],
      chooseFor: s.phase === 'exchange' && incoming && incoming.chooser === seat ? { count: incoming.order.length, reason: incoming.reason } : null,
      counts: s.exchange.counts.slice(),
    },
    // Only during the review: once the next round is dealt, the old result is history.
    lastResult: s.lastResult && (s.phase === 'roundEnd' || s.phase === 'matchEnd') ? structuredClone(s.lastResult) : null,
    winner: s.winner,
    resigned: s.resigned,
    stats: structuredClone(s.stats),
    rules: { ...s.rules },
    seq: s.seq,
  };
}

/** Removes private details from an event for a given viewer. Returns null when the event must not be sent. */
export function redactEvent(e: GameEvent, viewer: Seat): GameEvent | null {
  switch (e.type) {
    case 'exchanged':
      if (e.seat === viewer) return e;
      return { type: 'exchanged', seat: e.seat, chooser: e.chooser, reason: e.reason };
    case 'dryDeclared':
      if (e.seat === viewer) return e;
      return { type: 'dryDeclared', seat: e.seat, exposed: e.exposed, count: e.count };
    default:
      return e;
  }
}
