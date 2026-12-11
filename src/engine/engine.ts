import { fullDeck, isCardId, rank, suit, type CardId } from './cards';
import { nextFloat, shuffleInPlace, toSeed } from './rng';
import { canDryCard, normaliseTarget, resolveRules, type RuleConfig } from './rules';
import { scoreRound, trickWinner, validDryOrder } from './scoring';
import {
  RuleError,
  other,
  type Action,
  type ApplyResult,
  type ExchangeReason,
  type GameEvent,
  type MatchState,
  type RoundResult,
  type Seat,
  type SeatStats,
} from './types';

export interface MatchOptions {
  target: number;
  seed: number | string;
  rules?: Partial<RuleConfig>;
  /** Force the first starter, who leads round 1; the other seat deals it (tests). Random by default. */
  starter?: Seat;
  /** Preset order for the first deck (tests and scripted tutorials). Must be a permutation of the 35-card deck. */
  deck?: CardId[];
  /**
   * How round 1 begins. `dealer`: the match waits in the `deal` phase until the first dealer shuffles and deals
   * (`next` with `shuffle`). `dealt` (default, for tests and matches saved before this option): round 1 is shuffled
   * and dealt at once.
   */
  opening?: 'dealt' | 'dealer';
}

const emptyStats = (): SeatStats => ({
  roundsWon: 0,
  tricksWon: 0,
  driesDeclared: 0,
  driesWon: 0,
  dryPoints: 0,
  ogbanCommitted: 0,
  ogbanCaught: 0,
  ogbanConceded: 0,
  falseClaims: 0,
  exchanges: 0,
  sixesWon: 0,
  sevensWon: 0,
});

/** Creates a match. Round 1 is shuffled and dealt at once, or waits for the first dealer (`opening: 'dealer'`). */
export function createMatch(opts: MatchOptions): ApplyResult {
  const seed = toSeed(opts.seed);
  const s: MatchState = {
    v: 1,
    rules: resolveRules(opts.rules),
    target: normaliseTarget(opts.target),
    seed,
    rng: seed,
    phase: 'play',
    scores: [0, 0],
    round: 0,
    starter: 0,
    stock: [],
    discard: [],
    shuffles: 0,
    hands: [[], []],
    exchange: { ready: [true, true], pending: [null, null], counts: [0, 0] },
    trick: { leader: 0, cards: [null, null] },
    turn: 0,
    tricks: [],
    dry: [null, null],
    offenses: [],
    lastResult: null,
    results: [],
    winner: null,
    resigned: null,
    stats: [emptyStats(), emptyStats()],
    seq: 0,
  };
  const events: GameEvent[] = [];
  s.starter = opts.starter ?? (nextFloat(s) < 0.5 ? 0 : 1);
  if (opts.opening === 'dealer') {
    // The first dealer shuffles before dealing. A preset deck stands in for an unshuffled stock (tests).
    s.phase = 'deal';
    if (opts.deck) s.stock = presetDeck(opts.deck);
    return { state: s, events };
  }
  doShuffle(s, events);
  if (opts.deck) s.stock = presetDeck(opts.deck);
  dealRound(s, events);
  return { state: s, events };
}

function presetDeck(deck: CardId[]): CardId[] {
  const canonical = fullDeck();
  if (deck.length !== canonical.length || new Set(deck).size !== canonical.length || !deck.every((c) => canonical.includes(c)))
    throw new RuleError('badDeck', 'Preset deck must be a permutation of the 35-card deck.');
  return deck.slice();
}

/** Pure reducer: returns a new state. Throws RuleError when the action is not allowed. */
export function applyAction(state: MatchState, action: Action): ApplyResult {
  const s: MatchState = structuredClone(state);
  const events: GameEvent[] = [];
  if (action.seat !== 0 && action.seat !== 1) throw new RuleError('badSeat', 'Unknown player.');
  if (s.phase === 'matchEnd') throw new RuleError('matchOver', 'The match is over.');
  switch (action.type) {
    case 'keep':
      keep(s, action.seat, events);
      break;
    case 'exchange':
      exchangeSelf(s, action.seat, action.cards, events);
      break;
    case 'requestBlind':
      requestBlind(s, action.seat, events);
      break;
    case 'pickBlind':
      pickBlind(s, action.seat, action.positions, events);
      break;
    case 'play':
      play(s, action.seat, action.card, events);
      break;
    case 'dry':
      declareDry(s, action.seat, action.cards, events);
      break;
    case 'withdrawDry':
      withdrawDry(s, action.seat, events);
      break;
    case 'ogban':
      claimOgban(s, action.seat, action.penalty, events);
      break;
    case 'shuffle':
      shuffleBetweenRounds(s, action.seat, events);
      break;
    case 'next':
      next(s, action.seat, !!action.shuffle, events);
      break;
    case 'resign':
      resign(s, action.seat, events);
      break;
    default:
      throw new RuleError('unknownAction', 'Unknown action.');
  }
  s.seq++;
  return { state: s, events };
}

/** Rebuilds a match from its seed and action log. Used to verify solo results on the server. */
export function replay(opts: MatchOptions, actions: readonly Action[]): MatchState {
  let s = createMatch(opts).state;
  for (const a of actions) s = applyAction(s, a).state;
  return s;
}

/** The rules a match stored before `dryLowCardsOnly` existed was played under: any card could be dried. */
export const LEGACY_RULES: Partial<RuleConfig> = { dryLowCardsOnly: false };

/**
 * Moves a match in progress to new rules from this point on. A dry declaration that the new rules would refuse is
 * dropped, as if withdrawn. Earlier tricks and scores stand.
 */
export function adoptRules(state: MatchState, partial?: Partial<RuleConfig>): MatchState {
  const rules = resolveRules(partial);
  const dry = state.dry.map((d) => (d && d.cards.every((c) => canDryCard(rank(c), rules)) ? d : null));
  return { ...state, rules, dry };
}

/** Whether a stored match predates `dryLowCardsOnly` (its rules lack the field). */
export const predatesDryRule = (state: MatchState) => (state.rules as Partial<RuleConfig>).dryLowCardsOnly === undefined;

// ---------------------------------------------------------------- dealing and shuffling

function doShuffle(s: MatchState, events: GameEvent[]) {
  s.stock = shuffleInPlace(s, fullDeck());
  s.discard = [];
  s.shuffles++;
  events.push({ type: 'shuffled', round: s.round + 1 });
}

export function exchangeReason(hand: readonly CardId[], handSize = 5): ExchangeReason | null {
  if (hand.length !== handSize) return null;
  if (hand.every((c) => suit(c) === suit(hand[0]))) return 'sameSuit';
  if (hand.every((c) => rank(c) < 10)) return 'noTen';
  return null;
}

/** Whether `seat` may exchange now (qualifying hand and at least two cards in the stock). */
export function canExchange(s: MatchState, seat: Seat): boolean {
  return s.stock.length >= 2 && exchangeReason(s.hands[seat], s.rules.handSize) !== null;
}

/** The seat that dealt the current round: the opponent of the starter. */
export function dealerOf(s: Pick<MatchState, 'starter'>): Seat {
  return other(s.starter);
}

/** The seat that shuffles and deals after this result: the round winner, or the Ogban claimant. */
export function nextDealer(r: Pick<RoundResult, 'nextStarter'>): Seat {
  return other(r.nextStarter);
}

/** Who selects the cards for `seat`'s exchange. */
export function exchangeSelector(s: MatchState, seat: Seat, reason: ExchangeReason): 'self' | 'opponent' {
  if (reason === 'sameSuit') return 'opponent';
  const rule = s.rules.noTenSelector;
  if (rule === 'self') return 'self';
  if (rule === 'opponent') return 'opponent';
  // The player who did not deal picks.
  return seat === dealerOf(s) ? 'opponent' : 'self';
}

function dealRound(s: MatchState, events: GameEvent[]) {
  if (s.stock.length < s.rules.cardsPerRound) throw new RuleError('shuffleRequired', 'Not enough cards: shuffle first.');
  s.round++;
  const p = s.starter;
  const dealer = other(p);
  s.hands = [[], []];
  // The dealer deals 3 to the opponent, 3 to themselves, 2 to the opponent, 2 to themselves.
  for (const n of [3, 2]) for (const seat of [p, dealer]) s.hands[seat].push(...s.stock.splice(0, n));
  s.trick = { leader: p, cards: [null, null] };
  s.turn = p;
  s.tricks = [];
  s.dry = [null, null];
  s.offenses = [];
  s.exchange = { ready: [!canExchange(s, 0), !canExchange(s, 1)], pending: [null, null], counts: [0, 0] };
  events.push({ type: 'dealt', round: s.round, starter: p, dealer });
  if (s.exchange.ready.every(Boolean)) startPlay(s, events);
  else {
    s.phase = 'exchange';
    events.push({ type: 'exchangePhase', ready: s.exchange.ready.slice() });
  }
}

function startPlay(s: MatchState, events: GameEvent[]) {
  s.phase = 'play';
  s.exchange.pending = [null, null];
  events.push({ type: 'playStarted', leader: s.trick.leader });
}

// ---------------------------------------------------------------- exchanges

function requireExchangePhase(s: MatchState, seat: Seat) {
  if (s.phase !== 'exchange') throw new RuleError('notExchangePhase', 'Exchanges happen before the first trick.');
  if (s.exchange.ready[seat]) throw new RuleError('alreadyReady', 'You have already kept your hand.');
}

function keep(s: MatchState, seat: Seat, events: GameEvent[]) {
  requireExchangePhase(s, seat);
  s.exchange.ready[seat] = true;
  s.exchange.pending[seat] = null;
  events.push({ type: 'kept', seat });
  if (s.exchange.ready.every(Boolean)) startPlay(s, events);
}

function qualifyingReason(s: MatchState, seat: Seat): ExchangeReason {
  const reason = exchangeReason(s.hands[seat], s.rules.handSize);
  if (!reason) throw new RuleError('notEligible', 'This hand cannot be exchanged.');
  if (s.stock.length < 2) throw new RuleError('stockEmpty', 'Not enough cards left in the stock to exchange.');
  return reason;
}

function swapCards(s: MatchState, seat: Seat, chooser: Seat, reason: ExchangeReason, removed: CardId[], events: GameEvent[]) {
  s.hands[seat] = s.hands[seat].filter((c) => !removed.includes(c));
  const added = s.stock.splice(0, 2);
  s.hands[seat].push(...added);
  for (const card of removed) s.discard.push({ card, round: s.round, kind: 'exchanged', owner: seat });
  s.exchange.counts[seat]++;
  s.exchange.pending[seat] = null;
  s.stats[seat].exchanges++;
  events.push({ type: 'exchanged', seat, chooser, reason, removed, added });
  if (!canExchange(s, seat)) {
    s.exchange.ready[seat] = true;
    events.push({ type: 'kept', seat });
  }
  if (s.exchange.ready.every(Boolean)) startPlay(s, events);
}

function exchangeSelf(s: MatchState, seat: Seat, cards: CardId[], events: GameEvent[]) {
  requireExchangePhase(s, seat);
  const reason = qualifyingReason(s, seat);
  if (exchangeSelector(s, seat, reason) !== 'self') throw new RuleError('opponentChooses', 'Your opponent chooses the cards for this exchange.');
  if (!Array.isArray(cards) || cards.length !== 2 || cards[0] === cards[1] || !cards.every((c) => isCardId(c) && s.hands[seat].includes(c)))
    throw new RuleError('pickTwo', 'Select exactly two cards from your hand.');
  swapCards(s, seat, seat, reason, cards.slice(), events);
}

function requestBlind(s: MatchState, seat: Seat, events: GameEvent[]) {
  requireExchangePhase(s, seat);
  const reason = qualifyingReason(s, seat);
  if (exchangeSelector(s, seat, reason) !== 'opponent') throw new RuleError('selfChooses', 'You choose the cards for this exchange.');
  if (s.exchange.pending[seat]) throw new RuleError('alreadyRequested', 'Exchange already requested.');
  const chooser = other(seat);
  s.exchange.pending[seat] = { requester: seat, chooser, reason, order: shuffleInPlace(s, s.hands[seat].slice()) };
  events.push({ type: 'blindRequested', seat, chooser, reason });
}

function pickBlind(s: MatchState, seat: Seat, positions: number[], events: GameEvent[]) {
  if (s.phase !== 'exchange') throw new RuleError('notExchangePhase', 'Exchanges happen before the first trick.');
  const req = s.exchange.pending[other(seat)];
  if (!req || req.chooser !== seat) throw new RuleError('noRequest', 'There is no exchange for you to choose.');
  if (
    !Array.isArray(positions) ||
    positions.length !== 2 ||
    positions[0] === positions[1] ||
    !positions.every((i) => Number.isInteger(i) && i >= 0 && i < req.order.length)
  )
    throw new RuleError('pickTwo', 'Choose exactly two cards.');
  swapCards(s, req.requester, seat, req.reason, positions.map((i) => req.order[i]), events);
}

// ---------------------------------------------------------------- play

function play(s: MatchState, seat: Seat, card: CardId, events: GameEvent[]) {
  if (s.phase !== 'play') throw new RuleError('notPlayPhase', s.phase === 'exchange' ? 'Waiting for exchanges to finish.' : 'The round is over.');
  if (s.turn !== seat) throw new RuleError('notYourTurn', 'It is not your turn.');
  const hand = s.hands[seat];
  if (!isCardId(card) || !hand.includes(card)) throw new RuleError('cardNotInHand', 'That card is not in your hand.');
  const trickIndex = s.tricks.length;
  const led = s.trick.leader !== seat ? s.trick.cards[s.trick.leader] : null;

  // Ogban bookkeeping. Off-suit play is allowed but recorded when the player held the led suit.
  if (led && suit(card) !== suit(led) && hand.some((c) => suit(c) === suit(led))) {
    s.offenses.push({ seat, suit: suit(led), trick: trickIndex, card, led, provenAt: null, proof: null, claimed: false });
    s.stats[seat].ogbanCommitted++;
  }
  for (const o of s.offenses)
    if (o.seat === seat && !o.claimed && o.provenAt === null && o.trick < trickIndex && o.suit === suit(card)) {
      o.provenAt = trickIndex;
      o.proof = card;
    }

  s.hands[seat] = hand.filter((c) => c !== card);
  s.trick.cards[seat] = card;
  events.push({ type: 'cardPlayed', seat, card, trick: trickIndex });

  if (s.trick.cards[other(seat)] === null) {
    s.turn = other(seat);
    return;
  }
  const cards = s.trick.cards as CardId[];
  const winner = trickWinner(s.trick.leader, cards);
  s.tricks.push({ leader: s.trick.leader, cards: cards.slice(), winner });
  s.stats[winner].tricksWon++;
  events.push({ type: 'trickWon', trick: trickIndex, winner, cards: cards.slice() });
  if (s.tricks.length === s.rules.handSize) {
    finishRound(s, events);
    return;
  }
  s.trick = { leader: winner, cards: [null, null] };
  s.turn = winner;
}

function collectRoundCards(s: MatchState) {
  for (const t of s.tricks) t.cards.forEach((card, seat) => s.discard.push({ card, round: s.round, kind: 'played', owner: seat as Seat }));
  s.trick.cards.forEach((card, seat) => card && s.discard.push({ card, round: s.round, kind: 'played', owner: seat as Seat }));
  // Unplayed cards (round ended by Ogban) are collected face down.
  s.hands.forEach((hand, seat) => hand.forEach((card) => s.discard.push({ card, round: s.round, kind: 'exchanged', owner: seat as Seat })));
  s.hands = [[], []];
}

function finishRound(s: MatchState, events: GameEvent[]) {
  const sc = scoreRound(s.tricks, s.dry, s.rules);
  const w = sc.winner;
  s.scores[w] += sc.points;
  const st = s.stats[w];
  st.roundsWon++;
  const lastCard = s.tricks[s.tricks.length - 1].cards[w];
  if (rank(lastCard) === 6) st.sixesWon++;
  if (rank(lastCard) === 7) st.sevensWon++;
  const dries = ([0, 1] as Seat[])
    .filter((seat) => s.dry[seat]?.cards.length)
    .map((seat) => ({ seat, cards: s.dry[seat]!.cards.slice(), success: seat === w && !!sc.drySuccess }));
  if (sc.drySuccess) {
    st.driesWon++;
    st.dryPoints += sc.dryPoints;
  }
  const result: RoundResult = {
    round: s.round,
    kind: 'tricks',
    winner: w,
    points: sc.points,
    lines: sc.lines,
    dries,
    ogban: null,
    voided: false,
    scores: s.scores.slice(),
    nextStarter: other(w),
    decided: s.scores.some((x) => x >= s.target),
  };
  s.lastResult = result;
  s.results.push(result);
  s.phase = 'roundEnd';
  s.trick = { leader: other(w), cards: [null, null] };
  collectRoundCards(s);
  events.push({ type: 'roundEnded', result: structuredClone(result) });
}

// ---------------------------------------------------------------- dry

function declareDry(s: MatchState, seat: Seat, cards: CardId[], events: GameEvent[]) {
  if (s.phase !== 'play') throw new RuleError('notPlayPhase', 'You can dry once play begins.');
  if (s.trick.cards.some((c) => c !== null)) throw new RuleError('trickStarted', 'Dry before the next trick begins.');
  if (s.dry[seat]) throw new RuleError('alreadyDried', 'Withdraw your current dry first.');
  const hand = s.hands[seat];
  if (!Array.isArray(cards) || cards.length < 1 || cards.length > hand.length) throw new RuleError('dryCount', 'Select the cards to dry.');
  if (new Set(cards).size !== cards.length || !cards.every((c) => isCardId(c) && hand.includes(c)))
    throw new RuleError('dryCards', 'Dry with cards from your hand.');
  if (!cards.every((c) => canDryCard(rank(c), s.rules))) throw new RuleError('dryLowCards', 'Only sixes and sevens can be dried.');
  if (!validDryOrder(cards)) throw new RuleError('drySameSuit', 'Separate cards of the same suit with another suit.');
  s.dry[seat] = { cards: cards.slice(), beforeTrick: s.tricks.length };
  s.stats[seat].driesDeclared++;
  events.push({ type: 'dryDeclared', seat, exposed: cards[0], count: cards.length, cards: cards.slice() });
}

function withdrawDry(s: MatchState, seat: Seat, events: GameEvent[]) {
  if (s.phase !== 'play') throw new RuleError('notPlayPhase', 'There is no dry to withdraw.');
  if (!s.dry[seat]) throw new RuleError('noDry', 'There is no dry to withdraw.');
  s.dry[seat] = null;
  s.stats[seat].driesDeclared--;
  events.push({ type: 'dryWithdrawn', seat });
}

// ---------------------------------------------------------------- Ogban

/** Whether `claimant` currently holds a valid Ogban claim. Server-side only: never expose it to clients. */
export function provenOffense(s: MatchState, claimant: Seat) {
  if (s.phase === 'play' || (s.phase === 'roundEnd' && s.lastResult?.kind === 'tricks' && s.lastResult.round === s.round))
    return s.offenses.find((o) => o.seat === other(claimant) && !o.claimed && o.provenAt !== null) ?? null;
  return null;
}

function claimOgban(s: MatchState, seat: Seat, penalty: 'add' | 'deduct', events: GameEvent[]) {
  if (penalty !== 'add' && penalty !== 'deduct') throw new RuleError('badPenalty', 'Choose +3 or −3.');
  if (s.phase !== 'play' && s.phase !== 'roundEnd') throw new RuleError('noOgbanNow', 'Ogban can be claimed during play or at the round review.');
  if (s.phase === 'roundEnd' && (s.lastResult?.kind !== 'tricks' || s.lastResult.round !== s.round))
    throw new RuleError('noOgbanNow', 'This round has already been settled.');
  const offense = provenOffense(s, seat);
  const offender = other(seat);
  if (!offense) {
    if (s.rules.falseOgbanPenalty > 0) {
      s.scores[seat] -= s.rules.falseOgbanPenalty;
      s.stats[seat].falseClaims++;
      events.push({ type: 'ogbanRejected', claimant: seat, penalty: s.rules.falseOgbanPenalty });
      return;
    }
    throw new RuleError('noProof', 'No proven Ogban.');
  }
  offense.claimed = true;
  // A claim at the round review replaces the round's trick result.
  if (s.phase === 'roundEnd' && s.lastResult) {
    const prev = s.lastResult;
    s.scores[prev.winner] -= prev.points;
    prev.voided = true;
    const st = s.stats[prev.winner];
    st.roundsWon--;
    for (const d of prev.dries)
      if (d.success) {
        s.stats[d.seat].driesWon--;
        s.stats[d.seat].dryPoints -= prev.points;
      }
  }
  const amount = s.rules.ogbanPenalty;
  if (penalty === 'add') s.scores[seat] += amount;
  else s.scores[offender] -= amount;
  s.stats[seat].ogbanCaught++;
  s.stats[offender].ogbanConceded++;
  if (s.phase === 'play') collectRoundCards(s);
  s.dry = [null, null];
  s.trick = { leader: offender, cards: [null, null] };
  const result: RoundResult = {
    round: s.round,
    kind: 'ogban',
    winner: seat,
    points: 0,
    lines: [{ label: penalty === 'add' ? 'Ogban · +3 to claimant' : 'Ogban · −3 to offender', points: amount }],
    dries: [],
    ogban: {
      claimant: seat,
      offender,
      penalty,
      amount,
      suit: offense.suit,
      trick: offense.trick,
      ...(offense.led && offense.proof && offense.provenAt !== null
        ? { evidence: { trick: offense.trick, led: offense.led, card: offense.card, provenAt: offense.provenAt, proof: offense.proof } }
        : {}),
    },
    voided: false,
    scores: s.scores.slice(),
    nextStarter: offender,
    decided: s.scores.some((x) => x >= s.target),
  };
  s.lastResult = result;
  s.results.push(result);
  s.phase = 'roundEnd';
  events.push({ type: 'ogbanClaimed', claimant: seat, offender, penalty, amount, suit: offense.suit, trick: offense.trick });
  events.push({ type: 'roundEnded', result: structuredClone(result) });
}

// ---------------------------------------------------------------- between rounds

function requireRoundEnd(s: MatchState) {
  if (s.phase !== 'roundEnd') throw new RuleError('roundNotOver', 'Finish the round first.');
}

/** The round winner shuffles and deals. */
function requireDealer(s: MatchState, seat: Seat) {
  if (seat !== nextDealer(s.lastResult!)) throw new RuleError('notDealer', 'The round winner shuffles and deals.');
}

function shuffleBetweenRounds(s: MatchState, seat: Seat, events: GameEvent[]) {
  if (s.phase === 'deal') {
    requireFirstDealer(s, seat);
    doShuffle(s, events);
    return;
  }
  requireRoundEnd(s);
  if (s.lastResult?.decided) throw new RuleError('matchDecided', 'The match is decided.');
  requireDealer(s, seat);
  doShuffle(s, events);
}

/** Whether the stock can supply another full round without a shuffle. */
export function needsShuffle(s: MatchState): boolean {
  return s.stock.length < s.rules.cardsPerRound;
}

/** Before round 1 (`opening: 'dealer'`), only the first dealer may shuffle and deal. */
function requireFirstDealer(s: MatchState, seat: Seat) {
  if (seat !== dealerOf(s)) throw new RuleError('notDealer', 'The dealer shuffles and deals the first round.');
}

function next(s: MatchState, seat: Seat, shuffle: boolean, events: GameEvent[]) {
  if (s.phase === 'deal') {
    requireFirstDealer(s, seat);
    if (!shuffle && needsShuffle(s)) throw new RuleError('shuffleRequired', 'Shuffle the cards first.');
    if (shuffle) doShuffle(s, events);
    dealRound(s, events);
    return;
  }
  requireRoundEnd(s);
  const result = s.lastResult!;
  // Either player may close the review of a deciding round.
  if (result.decided) {
    const winner = (s.scores[0] >= s.target ? 0 : 1) as Seat;
    endMatch(s, winner, null, events);
    return;
  }
  requireDealer(s, seat);
  if (!shuffle && needsShuffle(s)) throw new RuleError('shuffleRequired', 'Not enough cards for another round: shuffle first.');
  if (shuffle) doShuffle(s, events);
  s.starter = result.nextStarter;
  dealRound(s, events);
}

function endMatch(s: MatchState, winner: Seat, resigned: Seat | null, events: GameEvent[]) {
  s.phase = 'matchEnd';
  s.winner = winner;
  s.resigned = resigned;
  events.push({ type: 'matchEnded', winner, resigned, scores: s.scores.slice() });
}

function resign(s: MatchState, seat: Seat, events: GameEvent[]) {
  events.push({ type: 'resigned', seat });
  endMatch(s, other(seat), seat, events);
}
