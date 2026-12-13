import { rank, suit, type CardId } from '../engine/cards';
import { canDryCard } from '../engine/rules';
import { arrangeDry } from '../engine/scoring';
import { other, type Action, type OgbanPenalty, type Seat } from '../engine/types';
import type { PlayerView } from '../engine/view';
import { buildKnowledge, higherUnknown, provenOffensesPublic, sampleOpponentHand, type Knowledge, type MemoryLevel } from './knowledge';
import { followMoves, minimax, type SearchContext, type SimState } from './search';

export type Difficulty = 'beginner' | 'intermediate' | 'expert' | 'master';
export const DIFFICULTIES: Difficulty[] = ['beginner', 'intermediate', 'expert', 'master'];

interface Profile {
  memory: MemoryLevel;
  /** Probability of noticing a proven Ogban by the opponent. */
  detect: number;
  /** Probability of accidentally failing to follow suit when it is possible. */
  accidentalOgban: number;
  /** Determinisations for Monte Carlo search; 0 means heuristic play. */
  samples: number;
  voidConfidence: number;
  /** Credit the opponent with optimal hindsight dries during search. */
  opponentDries: boolean;
  matchAware: boolean;
  /** Probability of considering a deliberate Ogban when it looks clearly profitable. */
  tacticalOgban: number;
  /** Chance of a random (non-optimal) move. */
  noise: number;
}

export const PROFILES: Record<Difficulty, Profile> = {
  beginner: { memory: 'trick', detect: 0.5, accidentalOgban: 0.02, samples: 0, voidConfidence: 0, opponentDries: false, matchAware: false, tacticalOgban: 0, noise: 0.25 },
  intermediate: { memory: 'round', detect: 0.85, accidentalOgban: 0.005, samples: 0, voidConfidence: 1, opponentDries: false, matchAware: false, tacticalOgban: 0, noise: 0.05 },
  expert: { memory: 'shuffle', detect: 0.97, accidentalOgban: 0.001, samples: 16, voidConfidence: 1, opponentDries: false, matchAware: false, tacticalOgban: 0, noise: 0 },
  master: { memory: 'shuffle', detect: 1, accidentalOgban: 0, samples: 48, voidConfidence: 0.92, opponentDries: true, matchAware: true, tacticalOgban: 0.25, noise: 0 },
};

/** What the bot remembers between decisions: which proven offenses it has already noticed or missed. */
export interface BotMemory {
  ogbanRolls: Record<string, boolean>;
}

export const newBotMemory = (): BotMemory => ({ ogbanRolls: {} });

export interface BotDecision {
  action: Action | null;
  /** Short reason, for debugging and tests. */
  why?: string;
}

/**
 * Decides the bot's next action from its own redacted view. Returns null when the bot has nothing to do.
 * The bot never sees the opponent's hand: everything it knows comes from `view`.
 */
export function decide(view: PlayerView, level: Difficulty, memory: BotMemory, rnd: () => number = Math.random): BotDecision {
  const p = PROFILES[level];
  const me = view.seat;
  // 1. Ogban: notice proven, unclaimed offenses (public deduction), rolling once per offense.
  const claimable = view.phase === 'play' || (view.phase === 'roundEnd' && view.lastResult?.kind === 'tricks' && view.lastResult.round === view.round);
  if (claimable) {
    for (const o of provenOffensesPublic(view, other(me))) {
      const key = `${view.round}:${o.trick}`;
      if (!(key in memory.ogbanRolls)) memory.ogbanRolls[key] = rnd() < p.detect;
      if (memory.ogbanRolls[key]) {
        memory.ogbanRolls[key] = false; // claim once
        return { action: { type: 'ogban', seat: me, penalty: choosePenalty(view, p.matchAware) }, why: 'ogban' };
      }
    }
  }
  if (view.phase === 'exchange') return decideExchange(view, level, rnd);
  if (view.phase !== 'play') return { action: null };

  const k = buildKnowledge(view, p.memory);
  const trickEmpty = view.trick.cards.every((c) => c === null);
  // 2. Dry: decided once, before the first trick of the round (also when the opponent is about to lead), so a dry
  //    is on the table for the whole round. Never later.
  if (trickEmpty && !view.myDry && view.tricks.length === 0) {
    const dry = p.samples ? searchDry(view, k, p, rnd) : heuristicDry(view, k, level, rnd);
    if (dry) return { action: { type: 'dry', seat: me, cards: dry }, why: 'dry' };
  }
  if (view.turn !== me) return { action: null };
  // 3. Play.
  const card = p.samples ? searchPlay(view, k, p, rnd) : heuristicPlay(view, k, level, rnd);
  return { action: { type: 'play', seat: me, card }, why: 'play' };
}

function choosePenalty(v: PlayerView, matchAware: boolean): OgbanPenalty {
  const me = v.seat;
  const opp = other(me);
  // Use the scores as they would be if a review claim voided the round.
  const scores = v.scores.slice();
  if (v.phase === 'roundEnd' && v.lastResult?.kind === 'tricks') scores[v.lastResult.winner] -= v.lastResult.points;
  if (scores[me] + 3 >= v.target) return 'add';
  if (scores[opp] >= v.target - (matchAware ? 6 : 3)) return 'deduct';
  return scores[me] >= scores[opp] || !matchAware ? 'add' : 'deduct';
}

// ------------------------------------------------------------------ exchange

function cardKeepValue(c: CardId, hand: CardId[]): number {
  const r = rank(c);
  const suitCount = hand.filter((x) => suit(x) === suit(c)).length;
  // Sixes and sevens are valuable closers; lone mid cards are the weakest.
  const base = r === 6 ? 5 : r === 7 ? 4 : r >= 10 ? r - 6 : (r - 6) * 0.6;
  return base - (suitCount - 1) * 0.4;
}

function decideExchange(v: PlayerView, level: Difficulty, rnd: () => number): BotDecision {
  const me = v.seat;
  if (v.exchange.chooseFor) {
    // Blind choice: positions are equivalent, any pick is fair.
    const n = v.exchange.chooseFor.count;
    const a = Math.floor(rnd() * n);
    let b = Math.floor(rnd() * (n - 1));
    if (b >= a) b++;
    return { action: { type: 'pickBlind', seat: me, positions: [a, b] }, why: 'blind pick' };
  }
  if (v.exchange.ready[me] || v.exchange.awaitingOpponent) return { action: null };
  const reason = v.exchange.reason;
  if (!reason) return { action: { type: 'keep', seat: me } };
  const lows = v.hand.filter((c) => rank(c) <= 7).length;
  let want: boolean;
  if (reason === 'noTen') want = level === 'beginner' ? rnd() < 0.7 : lows < 3 || v.stockCount > 12;
  else want = level === 'beginner' ? rnd() < 0.5 : lows === 0 || rnd() < 0.35;
  if (!want) return { action: { type: 'keep', seat: me }, why: 'keep' };
  if (v.exchange.selector === 'opponent') return { action: { type: 'requestBlind', seat: me }, why: 'blind exchange' };
  const ordered = v.hand.slice().sort((a, b) => cardKeepValue(a, v.hand) - cardKeepValue(b, v.hand));
  const cards = level === 'beginner' ? shuffled(v.hand, rnd).slice(0, 2) : ordered.slice(0, 2);
  return { action: { type: 'exchange', seat: me, cards }, why: 'exchange' };
}

function shuffled<T>(a: readonly T[], rnd: () => number): T[] {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

// ------------------------------------------------------------------ heuristic play (Beginner, Intermediate)

const lowest = (cards: CardId[]) => cards.reduce((a, b) => (rank(b) < rank(a) ? b : a));
const highest = (cards: CardId[]) => cards.reduce((a, b) => (rank(b) > rank(a) ? b : a));

/** Rough chance that `card`, led in the final trick, is beaten: higher unseen cards of its suit the opponent may hold. */
function beatRisk(card: CardId, k: Knowledge): number {
  const unseen = Math.max(1, k.unknown.length);
  const higher = higherUnknown(k, card);
  const risk = Math.min(1, (higher * Math.max(1, k.oppHandSize)) / unseen);
  return k.oppVoid.has(suit(card)) ? risk * 0.2 : risk;
}

const finalPoints = (c: CardId) => (rank(c) === 6 ? 3 : rank(c) === 7 ? 2 : 1);

/**
 * The card the bot plans to lead in the final trick: the best expected final-trick value (Intermediate). A dried card
 * is worth double there.
 */
function planCloser(hand: CardId[], k: Knowledge, dried: CardId[] = []): CardId | null {
  if (hand.length < 2) return null;
  let best: CardId | null = null;
  let bestValue = -Infinity;
  for (const c of hand) {
    const value = finalPoints(c) * (dried.includes(c) ? 2 : 1) * (1 - beatRisk(c, k));
    if (value > bestValue) {
      bestValue = value;
      best = c;
    }
  }
  return best;
}

function heuristicPlay(v: PlayerView, k: Knowledge, level: Difficulty, rnd: () => number): CardId {
  const p = PROFILES[level];
  const me = v.seat;
  const hand = v.hand;
  const led = v.trick.leader !== me ? v.trick.cards[v.trick.leader] : null;
  const legal = followMoves(hand, led);
  const trickNo = v.tricks.length; // 0-based
  const dried = v.myDry?.filter((c) => hand.includes(c)) ?? [];
  // Accidental Ogban: rarely discard off-suit while holding the led suit.
  if (led && legal.length < hand.length && hand.length > 1 && rnd() < p.accidentalOgban) {
    return lowest(hand.filter((c) => suit(c) !== suit(led)));
  }
  if (rnd() < p.noise) return legal[Math.floor(rnd() * legal.length)];
  if (level === 'beginner') {
    // Keep dried cards for the end where possible.
    const free = legal.filter((c) => !dried.includes(c));
    const options = free.length && hand.length > dried.length ? free : legal;
    if (!led) return highest(options);
    const wins = options.filter((c) => suit(c) === suit(led) && rank(c) > rank(led));
    return wins.length ? lowest(wins) : lowest(options);
  }
  // Intermediate: hold a planned closer for trick 5 and keep the lead going into it. A dried card is worth double as
  // the closer; when it no longer looks like the best one, it may be given up (a failed dry costs nothing).
  const closer = planCloser(hand, k, dried);
  const notCloser = legal.filter((c) => c !== closer);
  const pool = notCloser.length && hand.length > 1 ? notCloser : legal;
  // Other things equal, a dried card stays back.
  const keepDry = (cs: CardId[]) => {
    const rest = cs.filter((c) => !dried.includes(c));
    return rest.length ? rest : cs;
  };
  if (!led) {
    // Lead a card the opponent cannot beat if there is one; otherwise the strongest card, to keep control.
    const leads = keepDry(pool);
    const safe = leads.filter((c) => higherUnknown(k, c) === 0);
    if (safe.length) return highest(safe);
    return leads.reduce((a, b) => (beatRisk(b, k) < beatRisk(a, k) || (beatRisk(b, k) === beatRisk(a, k) && rank(b) > rank(a)) ? b : a));
  }
  const wins = pool.filter((c) => suit(c) === suit(led) && rank(c) > rank(led));
  if (wins.length) return lowest(keepDry(wins));
  // Cannot win without the closer: in trick 4 the lead matters more than the closer only if the closer is weak.
  if (trickNo === 3 && closer && suit(closer) === suit(led) && rank(closer) > rank(led) && finalPoints(closer) === 1) return closer;
  // Shed the least useful card: never the closer, prefer a lone low card of a suit we cannot control.
  return keepDry(pool).reduce((a, b) => (rank(b) < rank(a) ? b : a));
}

/** Before the first trick: dry one six or seven to finish the round with. A failed dry costs nothing. */
function heuristicDry(v: PlayerView, k: Knowledge, level: Difficulty, rnd: () => number): CardId[] | null {
  const lows = v.hand.filter((c) => canDryCard(rank(c), v.rules));
  if (!lows.length) return null;
  if (level === 'beginner') return rnd() < 0.6 ? [lows[Math.floor(rnd() * lows.length)]] : null;
  // Intermediate: a six before a seven, then the card with the fewest unseen higher cards of its suit.
  const value = (c: CardId) => finalPoints(c) * 10 - higherUnknown(k, c);
  return [lows.reduce((a, b) => (value(b) > value(a) ? b : a))];
}

// ------------------------------------------------------------------ Monte Carlo search (Expert, Master)

function searchContext(v: PlayerView, p: Profile, botDryLimit: number, oppDryLimit: number): SearchContext {
  const me = v.seat;
  const hindsight = [0, 0];
  hindsight[me] = botDryLimit;
  hindsight[other(me)] = p.opponentDries ? oppDryLimit : 0;
  return { rules: v.rules, bot: me, scores: v.scores, target: v.target, hindsightDry: hindsight, matchBonus: p.matchAware ? 12 : 0 };
}

function determinise(v: PlayerView, k: Knowledge, p: Profile, rnd: () => number): SimState {
  const me = v.seat;
  const opp = other(me);
  const hiddenLow = v.opponentDry && v.rules.dryLowCardsOnly ? v.opponentDry.hidden : 0;
  const oppHand = sampleOpponentHand(k, rnd, p.voidConfidence, hiddenLow);
  const hands: CardId[][] = [];
  hands[me] = v.hand.slice();
  hands[opp] = oppHand;
  const dry: SimState['dry'] = [null, null];
  if (v.myDry) dry[me] = { cards: v.myDry.slice(), beforeTrick: 0 };
  if (v.opponentDry) {
    // Hidden dried cards: assume the opponent's lowest remaining cards, keeping the exposed one first.
    const exposed = v.opponentDry.exposed;
    const rest = oppHand
      .filter((c) => c !== exposed && canDryCard(rank(c), v.rules))
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, v.opponentDry.hidden);
    const cards = exposed ? [exposed, ...rest] : rest;
    if (cards.length) dry[opp] = { cards, beforeTrick: 0 };
  }
  return { hands, leader: v.trick.leader, lead: v.trick.cards[v.trick.leader] ?? null, tricks: v.tricks.slice(), dry };
}

function canStillDry(v: PlayerView, seat: Seat): number {
  // A player can still declare a dry covering every card left if the trick has not begun.
  const n = v.handCounts[seat];
  const trickEmpty = v.trick.cards.every((c) => c === null);
  return trickEmpty ? n : Math.max(0, n - 1);
}

function searchPlay(v: PlayerView, k: Knowledge, p: Profile, rnd: () => number): CardId {
  const me = v.seat;
  const led = v.trick.leader !== me ? v.trick.cards[v.trick.leader] : null;
  const legal = followMoves(v.hand, led);
  if (legal.length === 1 && !(led && p.tacticalOgban)) return legal[0];
  // The bot dries only before the first trick, so it is never credited with a dry it could declare later.
  const ctx = searchContext(v, p, 0, canStillDry(v, other(me)));
  const candidates = legal.slice();
  // Master may weigh a deliberate Ogban when a non-following card looks far better.
  const offSuit = led && legal.length < v.hand.length ? v.hand.filter((c) => suit(c) !== suit(led)) : [];
  const totals = new Map<CardId, number>(candidates.map((c) => [c, 0]));
  const offTotals = new Map<CardId, number>(offSuit.map((c) => [c, 0]));
  const n = p.samples;
  for (let i = 0; i < n; i++) {
    const sim = determinise(v, k, p, rnd);
    for (const c of candidates) totals.set(c, totals.get(c)! + minimaxAfter(sim, me, c, ctx));
    if (p.tacticalOgban) for (const c of offSuit) offTotals.set(c, offTotals.get(c)! + minimaxAfter(sim, me, c, ctx));
  }
  let best = candidates[0];
  for (const c of candidates) if (totals.get(c)! > totals.get(best)!) best = c;
  if (offSuit.length && p.tacticalOgban) {
    let bestOff = offSuit[0];
    for (const c of offSuit) if (offTotals.get(c)! > offTotals.get(bestOff)!) bestOff = c;
    // Expected penalty if caught: lose the round (no points) and concede 3. Assume a sharp opponent (70% detection).
    const gain = (offTotals.get(bestOff)! - totals.get(best)!) / n;
    const risk = 0.7 * (3 + Math.max(0, totals.get(best)! / n));
    if (gain - risk > 2.5 && rnd() < p.tacticalOgban) return bestOff;
  }
  if (rnd() < p.accidentalOgban && offSuit.length && v.hand.length > 1) return offSuit[0];
  return best;
}

function minimaxAfter(sim: SimState, me: Seat, card: CardId, ctx: SearchContext): number {
  const hands = sim.hands.slice();
  hands[me] = hands[me].filter((c) => c !== card);
  if (!sim.lead) return minimax({ ...sim, hands, lead: card }, ctx);
  const cards: CardId[] = [];
  cards[sim.leader] = sim.lead;
  cards[me] = card;
  const follower = other(sim.leader);
  const winner = cards[follower] && suit(cards[follower]) === suit(cards[sim.leader]) && rank(cards[follower]) > rank(cards[sim.leader]) ? follower : sim.leader;
  return minimax({ hands, leader: winner, lead: null, tricks: [...sim.tricks, { leader: sim.leader, cards, winner }], dry: sim.dry }, ctx);
}

/**
 * Before the first trick: the best set of sixes and sevens (up to three) to finish the round with, or none. Each set is
 * weighed against no dry over the same sampled deals, searching the whole round.
 */
function searchDry(v: PlayerView, k: Knowledge, p: Profile, rnd: () => number): CardId[] | null {
  const me = v.seat;
  const lows = v.hand.filter((c) => canDryCard(rank(c), v.rules));
  const candidates: CardId[][] = [];
  for (let mask = 1; mask < 1 << lows.length; mask++) {
    const set = lows.filter((_, i) => mask & (1 << i));
    if (set.length > 3) continue;
    // The higher card is the one shown.
    const exposedFirst = set.slice().sort((a, b) => rank(b) - rank(a))[0];
    const order = arrangeDry(set, exposedFirst) ?? arrangeDry(set);
    if (order) candidates.push(order);
  }
  if (!candidates.length) return null;
  const n = Math.max(8, Math.floor(p.samples / 2));
  const ctx = searchContext(v, p, 0, canStillDry(v, other(me)));
  let without = 0;
  const totals = candidates.map(() => 0);
  for (let i = 0; i < n; i++) {
    const sim = determinise(v, k, p, rnd);
    without += minimax(sim, ctx);
    candidates.forEach((order, j) => {
      const d = sim.dry.slice();
      d[me] = { cards: order, beforeTrick: v.tricks.length };
      totals[j] += minimax({ ...sim, dry: d }, ctx);
    });
  }
  let best = 0;
  for (let j = 1; j < candidates.length; j++) if (totals[j] > totals[best]) best = j;
  // Declaring shows the first card, so require a clear gain.
  return totals[best] / n > without / n + 0.25 ? candidates[best] : null;
}

