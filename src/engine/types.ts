import type { CardId, Suit } from './cards';
import type { RuleConfig } from './rules';

export type Seat = 0 | 1;
export const SEATS: readonly Seat[] = [0, 1];
export const other = (s: Seat): Seat => (s === 0 ? 1 : 0);

/** `deal`: before round 1, waiting for the first dealer to shuffle and deal (`opening: 'dealer'`). */
export type Phase = 'deal' | 'exchange' | 'play' | 'roundEnd' | 'matchEnd';
export type ExchangeReason = 'noTen' | 'sameSuit';
export type OgbanPenalty = 'add' | 'deduct';

export interface TrickRecord {
  leader: Seat;
  /** Card played by each seat, indexed by seat. */
  cards: CardId[];
  winner: Seat;
}

export interface CurrentTrick {
  leader: Seat;
  cards: (CardId | null)[];
}

export interface DryDeclaration {
  /** Declared cards in intended playing order. cards[0] is exposed to the opponent. */
  cards: CardId[];
  /** Index (0-based) of the trick that had not yet begun when the dry was declared. */
  beforeTrick: number;
}

export interface Offense {
  seat: Seat;
  /** The led suit the player failed to follow. */
  suit: Suit;
  /** 0-based trick index of the offense. */
  trick: number;
  /** The off-suit card that was played. */
  card: CardId;
  /** The card that was led. Absent in matches saved before it was recorded. */
  led?: CardId;
  /** Trick index at which the offender played the suit later, proving the offense. */
  provenAt: number | null;
  /** The card of the led suit that proved it. */
  proof?: CardId | null;
  claimed: boolean;
}

/** What a successful Ogban claim shows both players: all of it was played face up. */
export interface OgbanEvidence {
  /** 0-based index of the trick where the led suit was not followed. */
  trick: number;
  led: CardId;
  /** The off-suit card played instead. */
  card: CardId;
  /** 0-based index of the later trick where the offender played the suit. */
  provenAt: number;
  proof: CardId;
}

export interface BlindRequest {
  requester: Seat;
  chooser: Seat;
  reason: ExchangeReason;
  /** Secret random order of the requester's hand. The chooser picks positions in it. */
  order: CardId[];
}

export interface ExchangeState {
  ready: boolean[];
  pending: (BlindRequest | null)[];
  counts: number[];
}

export interface DiscardEntry {
  card: CardId;
  round: number;
  /** Played cards are public. Exchanged cards are known only to their owner. */
  kind: 'played' | 'exchanged';
  owner: Seat;
}

export interface ScoreLine {
  label: string;
  points: number;
}

export interface DryOutcome {
  seat: Seat;
  cards: CardId[];
  success: boolean;
}

export interface RoundResult {
  round: number;
  kind: 'tricks' | 'ogban';
  /** Seat that gained from this result: the round winner or the Ogban claimant. */
  winner: Seat;
  /** Points added to `winner` by the trick result (0 for Ogban). */
  points: number;
  lines: ScoreLine[];
  dries: DryOutcome[];
  ogban: {
    claimant: Seat;
    offender: Seat;
    penalty: OgbanPenalty;
    amount: number;
    suit: Suit;
    trick: number;
    /** For the replay. Absent in matches saved before it was recorded. */
    evidence?: OgbanEvidence;
  } | null;
  /** True when a later Ogban claim replaced this trick result. */
  voided: boolean;
  scores: number[];
  /** Leads the next round: the loser (or the Ogban offender). The other seat, `winner`, shuffles and deals. */
  nextStarter: Seat;
  /** True when a score has reached the target: the next `next` action ends the match. */
  decided: boolean;
}

export interface SeatStats {
  roundsWon: number;
  tricksWon: number;
  driesDeclared: number;
  driesWon: number;
  dryPoints: number;
  ogbanCommitted: number;
  ogbanCaught: number;
  ogbanConceded: number;
  falseClaims: number;
  exchanges: number;
  sixesWon: number;
  sevensWon: number;
}

export interface MatchState {
  v: 1;
  rules: RuleConfig;
  target: number;
  seed: number;
  rng: number;
  phase: Phase;
  scores: number[];
  round: number;
  /** Leads the first trick of the current round (the previous round's loser). The other seat dealt. */
  starter: Seat;
  stock: CardId[];
  discard: DiscardEntry[];
  shuffles: number;
  hands: CardId[][];
  exchange: ExchangeState;
  trick: CurrentTrick;
  turn: Seat;
  tricks: TrickRecord[];
  dry: (DryDeclaration | null)[];
  offenses: Offense[];
  lastResult: RoundResult | null;
  results: RoundResult[];
  winner: Seat | null;
  resigned: Seat | null;
  stats: SeatStats[];
  /** Number of accepted actions. Used for ordering and to drop duplicates. */
  seq: number;
}

export type Action =
  | { type: 'keep'; seat: Seat }
  | { type: 'exchange'; seat: Seat; cards: CardId[] }
  | { type: 'requestBlind'; seat: Seat }
  | { type: 'pickBlind'; seat: Seat; positions: number[] }
  | { type: 'play'; seat: Seat; card: CardId }
  | { type: 'dry'; seat: Seat; cards: CardId[] }
  | { type: 'withdrawDry'; seat: Seat }
  | { type: 'ogban'; seat: Seat; penalty: OgbanPenalty }
  | { type: 'shuffle'; seat: Seat }
  | { type: 'next'; seat: Seat; shuffle?: boolean }
  | { type: 'resign'; seat: Seat };

export type ActionType = Action['type'];

export type GameEvent =
  | { type: 'shuffled'; round: number }
  | { type: 'dealt'; round: number; starter: Seat; dealer: Seat }
  | { type: 'exchangePhase'; ready: boolean[] }
  | { type: 'kept'; seat: Seat }
  | { type: 'blindRequested'; seat: Seat; chooser: Seat; reason: ExchangeReason }
  | {
      type: 'exchanged';
      seat: Seat;
      chooser: Seat;
      reason: ExchangeReason;
      /** Private to `seat`. */
      removed?: CardId[];
      /** Private to `seat`. */
      added?: CardId[];
    }
  | { type: 'playStarted'; leader: Seat }
  | { type: 'cardPlayed'; seat: Seat; card: CardId; trick: number }
  | { type: 'trickWon'; trick: number; winner: Seat; cards: CardId[] }
  | { type: 'dryDeclared'; seat: Seat; exposed: CardId; count: number; cards?: CardId[] }
  | { type: 'dryWithdrawn'; seat: Seat }
  | { type: 'roundEnded'; result: RoundResult }
  | { type: 'ogbanClaimed'; claimant: Seat; offender: Seat; penalty: OgbanPenalty; amount: number; suit: Suit; trick: number }
  | { type: 'ogbanRejected'; claimant: Seat; penalty: number }
  | { type: 'matchEnded'; winner: Seat; resigned: Seat | null; scores: number[] }
  | { type: 'resigned'; seat: Seat };

export interface ApplyResult {
  state: MatchState;
  events: GameEvent[];
}

export class RuleError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'RuleError';
  }
}
