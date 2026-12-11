import { fullDeck, rank, suit, type CardId, type Suit } from '../engine/cards';
import { other, type Seat } from '../engine/types';
import type { PlayerView } from '../engine/view';

export type MemoryLevel = 'trick' | 'round' | 'shuffle';

export interface Knowledge {
  me: Seat;
  opp: Seat;
  /** Cards that could be in the opponent's hand (not including cards known to be there). */
  unknown: CardId[];
  /** Cards known to be in the opponent's hand (their exposed dry card). */
  oppKnown: CardId[];
  oppHandSize: number;
  /** Suits the opponent failed to follow this round: probably void, unless they committed Ogban. */
  oppVoid: Set<Suit>;
  /** All cards seen this round, in order. */
  roundCards: CardId[];
}

/**
 * Builds what the bot knows from its own view, at a given memory level.
 * - trick: only its hand and the cards on the table now (Beginner)
 * - round: plus every card played this round (Intermediate)
 * - shuffle: plus cards from earlier rounds since the shuffle and its own exchanged cards (Expert, Master)
 */
export function buildKnowledge(v: PlayerView, memory: MemoryLevel): Knowledge {
  const me = v.seat;
  const opp = other(me);
  const seen = new Set<CardId>(v.hand);
  for (const c of v.trick.cards) if (c) seen.add(c);
  const roundCards: CardId[] = [];
  for (const t of v.tricks) for (const c of [t.cards[t.leader], t.cards[other(t.leader)]]) roundCards.push(c);
  for (const s of [v.trick.leader, other(v.trick.leader)]) {
    const c = v.trick.cards[s];
    if (c) roundCards.push(c);
  }
  if (memory !== 'trick') for (const c of roundCards) seen.add(c);
  if (memory === 'shuffle') {
    for (const c of v.earlierPlayed) seen.add(c);
    for (const c of v.myExchanged) seen.add(c);
  }
  const oppKnown: CardId[] = [];
  if (v.opponentDry?.exposed) oppKnown.push(v.opponentDry.exposed);
  for (const c of oppKnown) seen.add(c);
  const oppVoid = new Set<Suit>();
  if (memory !== 'trick') {
    for (const t of v.tricks) {
      if (t.leader === opp) continue;
      const led = t.cards[t.leader];
      if (suit(t.cards[opp]) !== suit(led)) oppVoid.add(suit(led));
    }
    const led = v.trick.cards[v.trick.leader];
    if (v.trick.leader === me && led && v.trick.cards[opp] && suit(v.trick.cards[opp]!) !== suit(led)) oppVoid.add(suit(led));
  }
  // Exposed dry card proves the suit is not void.
  for (const c of oppKnown) oppVoid.delete(suit(c));
  return {
    me,
    opp,
    unknown: fullDeck().filter((c) => !seen.has(c)),
    oppKnown,
    oppHandSize: v.handCounts[opp],
    oppVoid,
    roundCards,
  };
}

/** Count of unknown cards of a suit that beat `card`. */
export function higherUnknown(k: Knowledge, card: CardId): number {
  return k.unknown.filter((c) => suit(c) === suit(card) && rank(c) > rank(card)).length;
}

/** Proven Ogban offenses by `offender`, deduced from public cards of this round only. */
export function provenOffensesPublic(v: PlayerView, offender: Seat): { trick: number; suit: Suit }[] {
  const plays: { trick: number; card: CardId; following: boolean; led: CardId | null }[] = [];
  v.tricks.forEach((t, i) => {
    plays.push({ trick: i, card: t.cards[offender], following: t.leader !== offender, led: t.cards[t.leader] });
  });
  const cur = v.trick.cards[offender];
  if (cur) plays.push({ trick: v.tricks.length, card: cur, following: v.trick.leader !== offender, led: v.trick.cards[v.trick.leader] });
  const out: { trick: number; suit: Suit }[] = [];
  for (const p of plays) {
    if (!p.following || !p.led || suit(p.card) === suit(p.led)) continue;
    const s = suit(p.led);
    if (plays.some((q) => q.trick > p.trick && suit(q.card) === s)) out.push({ trick: p.trick, suit: s });
  }
  return out;
}

/** Weighted random subset sampling of the opponent's hand, honouring known cards and likely voids. */
export function sampleOpponentHand(k: Knowledge, rnd: () => number, voidConfidence: number, minLow = 0): CardId[] {
  const need = k.oppHandSize - k.oppKnown.length;
  if (need <= 0) return k.oppKnown.slice(0, k.oppHandSize);
  const treatVoid = new Set<Suit>([...k.oppVoid].filter(() => rnd() < voidConfidence));
  let pool = k.unknown.filter((c) => !treatVoid.has(suit(c)));
  if (pool.length < need) pool = k.unknown.slice();
  const hand = k.oppKnown.slice();
  const p = pool.slice();
  const draw = (from: CardId[]) => {
    const c = from[Math.floor(rnd() * from.length)];
    hand.push(c);
    p.splice(p.indexOf(c), 1);
  };
  // Hidden dried cards (sixes and sevens) are drawn from the low cards first.
  for (let i = 0; i < Math.min(minLow, need); i++) {
    const low = p.filter((c) => rank(c) <= 7);
    if (!low.length) break;
    draw(low);
  }
  while (hand.length < k.oppKnown.length + need && p.length) draw(p);
  return hand;
}
