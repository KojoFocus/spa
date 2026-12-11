import { describe, expect, it } from 'vitest';
import { applyAction, beats, createMatch, dealerOf, fullDeck, nextDealer, rank, suit, SUITS, type Seat } from '../../src/engine';
import { assertConservation, deckFor, nextRound, setup } from '../helpers';

describe('deck', () => {
  it('has 35 unique cards, ranks 6–A in four suits, without the ace of spades', () => {
    const d = fullDeck();
    expect(d).toHaveLength(35);
    expect(new Set(d).size).toBe(35);
    expect(d).not.toContain('AS');
    for (const s of SUITS) {
      const ranks = d.filter((c) => suit(c) === s).map(rank).sort((a, b) => a - b);
      expect(ranks).toEqual(s === 'S' ? [6, 7, 8, 9, 10, 11, 12, 13] : [6, 7, 8, 9, 10, 11, 12, 13, 14]);
    }
  });

  it('orders A > K > Q > J > 10 > 9 > 8 > 7 > 6 within a suit, with no trumps', () => {
    const order = ['AH', 'KH', 'QH', 'JH', 'TH', '9H', '8H', '7H', '6H'];
    for (let i = 0; i < order.length - 1; i++) {
      expect(beats(order[i], order[i + 1])).toBe(true);
      expect(beats(order[i + 1], order[i])).toBe(false);
    }
    expect(beats('AC', '6H')).toBe(false);
    expect(beats('6H', '6H')).toBe(false);
  });

  it('shuffles deterministically from the seed with no duplicates', () => {
    const a = createMatch({ target: 10, seed: 'abc' }).state;
    const b = createMatch({ target: 10, seed: 'abc' }).state;
    const c = createMatch({ target: 10, seed: 'xyz' }).state;
    expect(a.hands).toEqual(b.hands);
    expect(a.stock).toEqual(b.stock);
    expect([...a.hands.flat(), ...a.stock]).toHaveLength(35);
    expect(new Set([...a.hands.flat(), ...a.stock]).size).toBe(35);
    expect(JSON.stringify(a.hands)).not.toEqual(JSON.stringify(c.hands));
  });
});

describe('dealing', () => {
  it('has the dealer deal 3 to the opponent, 3 to themselves, 2 to the opponent, 2 to themselves; the opponent leads', () => {
    const deck = fullDeck();
    for (const starter of [0, 1] as Seat[]) {
      const s = createMatch({ target: 10, seed: 1, starter, deck }).state;
      const dealer = starter === 0 ? 1 : 0;
      expect(dealerOf(s)).toBe(dealer);
      expect(s.hands[starter]).toEqual([deck[0], deck[1], deck[2], deck[6], deck[7]]);
      expect(s.hands[dealer]).toEqual([deck[3], deck[4], deck[5], deck[8], deck[9]]);
      expect(s.stock).toEqual(deck.slice(10));
      expect(s.turn).toBe(starter);
      expect(s.trick.leader).toBe(starter);
    }
  });

  it('chooses the first dealer randomly', () => {
    const starters = new Set<number>();
    for (let i = 0; i < 40; i++) starters.add(createMatch({ target: 10, seed: i }).state.starter);
    expect(starters).toEqual(new Set([0, 1]));
  });

  it('lets only the round winner shuffle and deal; the loser leads the next round', () => {
    let s = setup({ hands: [['AH', 'KH', 'QH', 'JH', 'TC'], ['6C', '7C', '8C', '9C', '6D']], starter: 0 });
    // Seat 0 leads hearts and wins every trick.
    for (const c of ['AH', 'KH', 'QH', 'JH']) {
      s = applyAction(s, { type: 'play', seat: 0, card: c }).state;
      s = applyAction(s, { type: 'play', seat: 1, card: s.hands[1][0] }).state;
    }
    s = applyAction(s, { type: 'play', seat: 0, card: 'TC' }).state;
    s = applyAction(s, { type: 'play', seat: 1, card: s.hands[1][0] }).state;
    expect(s.phase).toBe('roundEnd');
    expect(s.lastResult!.winner).toBe(0);
    expect(nextDealer(s.lastResult!)).toBe(0);
    expect(() => applyAction(s, { type: 'next', seat: 1 })).toThrow(/round winner/i);
    expect(() => applyAction(s, { type: 'next', seat: 1, shuffle: true })).toThrow(/round winner/i);
    expect(() => applyAction(s, { type: 'shuffle', seat: 1 })).toThrow(/round winner/i);
    const dealt = applyAction(s, { type: 'next', seat: 0 });
    s = dealt.state;
    expect(dealt.events).toContainEqual({ type: 'dealt', round: 2, starter: 1, dealer: 0 });
    expect(s.starter).toBe(1);
    expect(dealerOf(s)).toBe(0);
    expect(s.turn).toBe(1);
    expect(s.round).toBe(2);
    assertConservation(s);
  });

  it('keeps the undealt stock between rounds without reshuffling', () => {
    let s = setup({ hands: [['AH', 'KH', 'QH', 'JH', 'TC'], ['6C', '7C', '8C', '9C', '6D']], starter: 0 });
    const stockBefore = s.stock.slice();
    for (let i = 0; i < 5; i++) {
      s = applyAction(s, { type: 'play', seat: s.turn, card: s.hands[s.turn][0] }).state;
      s = applyAction(s, { type: 'play', seat: s.turn, card: s.hands[s.turn][0] }).state;
    }
    s = nextRound(s);
    if (s.phase === 'exchange') for (const seat of [0, 1] as Seat[]) if (!s.exchange.ready[seat]) s = applyAction(s, { type: 'keep', seat }).state;
    expect([...s.hands[0], ...s.hands[1]].sort()).toEqual(stockBefore.slice(0, 10).sort());
    expect(s.shuffles).toBe(1);
  });

  it('builds scenario decks correctly', () => {
    const d = deckFor([['6S', '7S', '8S', '9S', 'TS'], ['6H', '7H', '8H', '9H', 'TH']], 1);
    const s = createMatch({ target: 5, seed: 1, starter: 1, deck: d }).state;
    expect(s.hands[0]).toEqual(['6S', '7S', '8S', '9S', 'TS']);
    expect(s.hands[1]).toEqual(['6H', '7H', '8H', '9H', 'TH']);
  });
});
