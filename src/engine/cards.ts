/**
 * Cards are two-character ids: rank then suit. `6S`, `7H`, `TC` (ten), `JD`, `QS`, `KH`, `AC`.
 * The SPA deck has 35 cards: ranks 6–A in four suits, without the ace of spades.
 */
export type Suit = 'S' | 'H' | 'C' | 'D';
export type CardId = string;

export const SUITS: readonly Suit[] = ['S', 'H', 'C', 'D'];
export const RANK_CHARS = ['6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'] as const;
export const SUIT_SYMBOL: Record<Suit, string> = { S: '♠', H: '♥', C: '♣', D: '♦' };
export const SUIT_NAME: Record<Suit, string> = { S: 'spades', H: 'hearts', C: 'clubs', D: 'diamonds' };
const RANK_NAME: Record<number, string> = { 11: 'jack', 12: 'queen', 13: 'king', 14: 'ace' };
const RANK_LABEL: Record<number, string> = { 10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };

const RANK_VALUE: Record<string, number> = { '6': 6, '7': 7, '8': 8, '9': 9, T: 10, J: 11, Q: 12, K: 13, A: 14 };

export function rank(card: CardId): number {
  return RANK_VALUE[card[0]];
}

export function suit(card: CardId): Suit {
  return card[1] as Suit;
}

export function makeCard(r: number, s: Suit): CardId {
  return RANK_CHARS[r - 6] + s;
}

export function isCardId(x: unknown): x is CardId {
  return (
    typeof x === 'string' &&
    x.length === 2 &&
    x[0] in RANK_VALUE &&
    (SUITS as readonly string[]).includes(x[1]) &&
    x !== 'AS'
  );
}

/** The 35-card deck in a fixed canonical order. */
export function fullDeck(): CardId[] {
  const deck: CardId[] = [];
  for (const s of SUITS) for (let r = 6; r <= 14; r++) if (!(s === 'S' && r === 14)) deck.push(makeCard(r, s));
  return deck;
}

export const DECK_SIZE = 35;

/** True when `card` beats `led`: same suit and higher. There are no trumps. */
export function beats(card: CardId, led: CardId): boolean {
  return suit(card) === suit(led) && rank(card) > rank(led);
}

export function isRed(card: CardId): boolean {
  const s = suit(card);
  return s === 'H' || s === 'D';
}

/** Short label such as `10♥` or `A♣`. */
export function cardLabel(card: CardId): string {
  const r = rank(card);
  return (RANK_LABEL[r] ?? String(r)) + SUIT_SYMBOL[suit(card)];
}

export function rankLabel(card: CardId): string {
  const r = rank(card);
  return RANK_LABEL[r] ?? String(r);
}

/** Spoken label for screen readers: `six of spades`. */
export function cardSpoken(card: CardId): string {
  const r = rank(card);
  const words = ['six', 'seven', 'eight', 'nine', 'ten'];
  return `${RANK_NAME[r] ?? words[r - 6]} of ${SUIT_NAME[suit(card)]}`;
}

/** Display order: suits grouped (♠ ♥ ♣ ♦), high to low within a suit. */
export function sortHand(cards: readonly CardId[]): CardId[] {
  return cards.slice().sort((a, b) => SUITS.indexOf(suit(a)) - SUITS.indexOf(suit(b)) || rank(b) - rank(a));
}
