import {
  applyAction,
  createMatch,
  fullDeck,
  nextDealer,
  type Action,
  type CardId,
  type GameEvent,
  type MatchState,
  type RuleConfig,
  type Seat,
} from '../src/engine';

/** Builds a deck so that the deal gives exactly `hands` (indexed by seat) when `starter` leads and the other seat deals. */
export function deckFor(hands: [CardId[], CardId[]], starter: Seat, stockHead: CardId[] = []): CardId[] {
  const d = starter === 0 ? 1 : 0;
  const hd = hands[d];
  const hp = hands[starter];
  // The dealer deals 3 to the starter, 3 to themselves, 2 to the starter, 2 to themselves.
  const dealt = [hp[0], hp[1], hp[2], hd[0], hd[1], hd[2], hp[3], hp[4], hd[3], hd[4]];
  const used = new Set([...dealt, ...stockHead]);
  if (used.size !== dealt.length + stockHead.length) throw new Error('Duplicate cards in scenario');
  return [...dealt, ...stockHead, ...fullDeck().filter((c) => !used.has(c))];
}

export interface Setup {
  hands: [CardId[], CardId[]];
  starter: Seat;
  target?: number;
  rules?: Partial<RuleConfig>;
  stockHead?: CardId[];
  /** Skip the exchange phase by keeping both hands. Default true. */
  autoKeep?: boolean;
}

export function setup(opts: Setup): MatchState {
  let s = createMatch({
    target: opts.target ?? 100,
    seed: 1234,
    rules: opts.rules,
    starter: opts.starter,
    deck: deckFor(opts.hands, opts.starter, opts.stockHead),
  }).state;
  if (opts.autoKeep !== false && s.phase === 'exchange') {
    for (const seat of [0, 1] as Seat[]) if (!s.exchange.ready[seat]) s = applyAction(s, { type: 'keep', seat }).state;
  }
  return s;
}

/** Applies actions in sequence and returns the final state and all events. */
export function run(s: MatchState, actions: Action[]): { state: MatchState; events: GameEvent[] } {
  const events: GameEvent[] = [];
  for (const a of actions) {
    const r = applyAction(s, a);
    s = r.state;
    events.push(...r.events);
  }
  return { state: s, events };
}

/** Deals the next round as the round winner (the dealer), optionally shuffling first. */
export function nextRound(s: MatchState, shuffle = false): MatchState {
  return applyAction(s, { type: 'next', seat: nextDealer(s.lastResult!), shuffle }).state;
}

/** Plays tricks given as [leaderCard, followerCard] pairs, following whoever is on turn. */
export function playTricks(s: MatchState, tricks: [CardId, CardId][]): MatchState {
  for (const [a, b] of tricks) {
    s = applyAction(s, { type: 'play', seat: s.turn, card: a }).state;
    s = applyAction(s, { type: 'play', seat: s.turn, card: b }).state;
  }
  return s;
}

/** Every card must be in exactly one place: a hand, the current trick, the stock or the discard pile. */
export function assertConservation(s: MatchState) {
  const all = [
    ...s.hands.flat(),
    ...s.stock,
    ...s.discard.map((d) => d.card),
    ...(s.phase === 'play' ? s.tricks.flatMap((t) => t.cards) : []),
    ...(s.phase === 'play' ? (s.trick.cards.filter(Boolean) as CardId[]) : []),
  ];
  const set = new Set(all);
  if (all.length !== 35 || set.size !== 35) throw new Error(`Card conservation broken: ${all.length} cards, ${set.size} unique`);
}
