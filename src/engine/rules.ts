/**
 * Configurable rule options. Defaults are the rules confirmed by the game's owner (docs/RULES.md, [owner]).
 * Where the SPA 1.1 prototype differed, its behaviour is noted and remains available.
 */
export interface RuleConfig {
  /** Cards dealt to each player. */
  handSize: 5;
  /** Cards needed in the stock to deal a two-player round. */
  cardsPerRound: 10;
  /** How many final tricks can chain low-card (6/7) points. Owner: the whole run (5). Prototype: 2. */
  lowCardChainLength: number;
  /** Chained tricks must be won with the same rank as the final trick (6s with 6s, 7s with 7s). Owner: true. Prototype: false. */
  lowCardChainSameRank: boolean;
  /**
   * A 7 that cuts a led 6 counts like any other card: 1 point in the final trick, nothing before it, never doubled by a
   * dry, and a run of low cards stops there. Owner: true. Prototype: false (it added 1 point to a chain or a dry).
   */
  cutSevenPlain: boolean;
  /** Whether dried cards must be played in the declared order. Owner and prototype: false. */
  dryStrictOrder: boolean;
  /** Only sixes and sevens may be dried. Owner: true. Prototype: false (any card). */
  dryLowCardsOnly: boolean;
  /** Multiplier applied to each dried card's points, for any number of cards. Owner and prototype: 2. */
  dryMultiplier: number;
  /** Ogban penalty size. */
  ogbanPenalty: number;
  /** Points deducted from a player whose Ogban claim has no proof. Owner and prototype: 0 (the claim is refused). */
  falseOgbanPenalty: number;
  /**
   * Who selects the two cards in a No Ten exchange.
   * - 'nonDealer': the player who did not deal (owner). The requester picks if the opponent dealt; if the requester dealt, the opponent picks blind.
   * - 'self': the requester always picks (prototype)
   * - 'opponent': the opponent always picks, blind
   */
  noTenSelector: 'nonDealer' | 'self' | 'opponent';
}

export const DEFAULT_RULES: RuleConfig = {
  handSize: 5,
  cardsPerRound: 10,
  lowCardChainLength: 5,
  lowCardChainSameRank: true,
  cutSevenPlain: true,
  dryStrictOrder: false,
  dryLowCardsOnly: true,
  dryMultiplier: 2,
  ogbanPenalty: 3,
  falseOgbanPenalty: 0,
  noTenSelector: 'nonDealer',
};

export const MAX_TARGET = 10000;

export function normaliseTarget(value: unknown, fallback = 20): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(MAX_TARGET, n);
}

export function resolveRules(partial?: Partial<RuleConfig>): RuleConfig {
  const r = { ...DEFAULT_RULES, ...(partial ?? {}) };
  r.lowCardChainLength = Math.max(1, Math.min(5, Math.floor(r.lowCardChainLength)));
  r.lowCardChainSameRank = r.lowCardChainSameRank !== false;
  r.cutSevenPlain = r.cutSevenPlain !== false;
  r.dryLowCardsOnly = r.dryLowCardsOnly !== false;
  r.dryMultiplier = Math.max(1, Math.min(10, Math.floor(r.dryMultiplier)));
  r.ogbanPenalty = Math.max(0, Math.floor(r.ogbanPenalty));
  r.falseOgbanPenalty = Math.max(0, Math.floor(r.falseOgbanPenalty));
  if (!['nonDealer', 'self', 'opponent'].includes(r.noTenSelector)) r.noTenSelector = 'nonDealer';
  r.handSize = 5;
  r.cardsPerRound = 10;
  return r;
}

/** Whether a card may be part of a dry under these rules. Matches older stored rules, where the field is absent (any card). */
export function canDryCard(rank: number, rules: Pick<RuleConfig, 'dryLowCardsOnly'>): boolean {
  return !rules.dryLowCardsOnly || rank <= 7;
}
