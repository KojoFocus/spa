/**
 * Configurable rule options. Defaults reproduce the SPA 1.1 prototype.
 * Each option marked [unconfirmed] in docs/RULES.md lives here, so confirming a rule is a one-line change.
 */
export interface RuleConfig {
  /** Cards dealt to each player. */
  handSize: 5;
  /** Cards needed in the stock to deal a two-player round. */
  cardsPerRound: 10;
  /** [unconfirmed] How many final tricks can chain low-card (6/7) points. Prototype: 2. */
  lowCardChainLength: number;
  /** [unconfirmed] Whether dried cards must be played in the declared order. Prototype: false. */
  dryStrictOrder: boolean;
  /** [unconfirmed] Multiplier for a successful dry. Prototype: 2. */
  dryMultiplier: number;
  /** Ogban penalty size. */
  ogbanPenalty: number;
  /** [unconfirmed] Points deducted from a player whose Ogban claim has no proof. Prototype: 0 (claim rejected). */
  falseOgbanPenalty: number;
  /**
   * [unconfirmed] Who selects the two cards in a No Ten exchange.
   * - 'self': the requester (prototype)
   * - 'opponent': the opponent, blind
   * - 'dealer': the dealer of the round; the requester if they dealt, otherwise the opponent blind
   */
  noTenSelector: 'self' | 'opponent' | 'dealer';
}

export const DEFAULT_RULES: RuleConfig = {
  handSize: 5,
  cardsPerRound: 10,
  lowCardChainLength: 2,
  dryStrictOrder: false,
  dryMultiplier: 2,
  ogbanPenalty: 3,
  falseOgbanPenalty: 0,
  noTenSelector: 'self',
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
  r.dryMultiplier = Math.max(1, Math.min(10, Math.floor(r.dryMultiplier)));
  r.ogbanPenalty = Math.max(0, Math.floor(r.ogbanPenalty));
  r.falseOgbanPenalty = Math.max(0, Math.floor(r.falseOgbanPenalty));
  if (!['self', 'opponent', 'dealer'].includes(r.noTenSelector)) r.noTenSelector = 'self';
  r.handSize = 5;
  r.cardsPerRound = 10;
  return r;
}
