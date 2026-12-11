import { describe, expect, it } from 'vitest';
import { applyAction, arrangeDry, DEFAULT_RULES, scoreRound, validDryOrder, viewFor, type CardId, type Seat, type TrickRecord } from '../../src/engine';
import { playTricks, setup } from '../helpers';

const T = (leader: Seat, c0: CardId, c1: CardId, winner: Seat): TrickRecord => ({ leader, cards: [c0, c1], winner });
const filler = (n: number): TrickRecord[] =>
  [
    T(0, 'TC', '8C', 0),
    T(0, 'TD', '8D', 0),
    T(0, 'TS', '8S', 0),
    T(0, 'JC', '9C', 0),
  ].slice(0, n);
const dry = (cards: CardId[]) => ({ cards, beforeTrick: 5 - cards.length });

describe('dry scoring', () => {
  it('single dry: six = 6, seven = 4, seven cutting a six = 2', () => {
    expect(scoreRound([...filler(4), T(0, '6H', '9C', 0)], [dry(['6H']), null], DEFAULT_RULES).points).toBe(6);
    expect(scoreRound([...filler(4), T(0, '7H', '9C', 0)], [dry(['7H']), null], DEFAULT_RULES).points).toBe(4);
    expect(scoreRound([...filler(4), T(1, '7H', '6H', 0)], [dry(['7H']), null], DEFAULT_RULES).points).toBe(2);
  });

  it('a six and a seven earn 10; two sixes 12; two sevens 8', () => {
    expect(scoreRound([...filler(3), T(0, '6H', '9S', 0), T(0, '7C', '9D', 0)], [dry(['6H', '7C']), null], DEFAULT_RULES).points).toBe(10);
    expect(scoreRound([...filler(3), T(0, '6H', '9S', 0), T(0, '6C', '9D', 0)], [dry(['6H', '6C']), null], DEFAULT_RULES).points).toBe(12);
    expect(scoreRound([...filler(3), T(0, '7H', '9S', 0), T(0, '7C', '9D', 0)], [dry(['7H', '7C']), null], DEFAULT_RULES).points).toBe(8);
  });

  it('triple and quadruple dries double the summed trick points', () => {
    // 6♠ 8♦ 7♠ = 2 × (3 + 1 + 2) = 12
    expect(
      scoreRound([...filler(2), T(0, '6S', '9H', 0), T(0, '8D', '9C', 0), T(0, '7S', 'TH', 0)], [dry(['6S', '8D', '7S']), null], DEFAULT_RULES).points,
    ).toBe(12);
    expect(
      scoreRound(
        [...filler(1), T(0, '6S', '9H', 0), T(0, '6D', '9C', 0), T(0, '7S', 'TH', 0), T(0, '6C', 'JH', 0)],
        [dry(['6S', '6D', '7S', '6C']), null],
        DEFAULT_RULES,
      ).points,
    ).toBe(2 * (3 + 3 + 2 + 3));
  });

  it('adds the undoubled points of a same-rank chain that runs back before the dry', () => {
    // Trick 4 won with a 6 (3), dry 6 in trick 5 (2 × 3) = 9.
    expect(scoreRound([...filler(3), T(0, '6S', '9H', 0), T(0, '6H', '9C', 0)], [dry(['6H']), null], DEFAULT_RULES).points).toBe(9);
    // A 7 then a dry 6 is mixed, so the 7 does not chain: 6.
    expect(scoreRound([...filler(3), T(0, '7S', '9H', 0), T(0, '6H', '9C', 0)], [dry(['6H']), null], DEFAULT_RULES).points).toBe(6);
    // Three sixes with the last two dried: 2 × (3 + 3) + 3 = 15.
    expect(
      scoreRound([...filler(2), T(0, '6S', '9H', 0), T(0, '6D', '9C', 0), T(0, '6H', 'QS', 0)], [dry(['6D', '6H']), null], DEFAULT_RULES).points,
    ).toBe(15);
  });

  it('skips a dry trick whose card shares a suit with the next one (out-of-order play)', () => {
    // Declared 6♠ 8♦ 7♠ but played 6♠ 7♠ 8♦: the 6♠ trick is followed by another spade and does not count.
    expect(
      scoreRound([...filler(2), T(0, '6S', '9H', 0), T(0, '7S', '9C', 0), T(0, '8D', 'TH', 0)], [dry(['6S', '8D', '7S']), null], DEFAULT_RULES)
        .points,
    ).toBe(2 * (2 + 1));
  });

  it('a failed dry scores normally without penalty', () => {
    // Dried 6H but won the final trick with another card.
    const r = scoreRound([...filler(4), T(0, '6C', '9C', 1)], [null, dry(['6H'])], DEFAULT_RULES);
    expect(r.points).toBe(1);
    expect(r.drySuccess).toBe(false);
    // Dry of two cards where trick 4 was lost.
    const r2 = scoreRound([...filler(3), T(0, 'KH', '6S', 0), T(0, '9D', '7C', 0)], [null, dry(['6S', '7C'])], DEFAULT_RULES);
    expect(r2.winner).toBe(0);
    expect(r2.points).toBe(1);
  });

  it('accepts any order by default and the declared order when strict', () => {
    const tricks = [...filler(3), T(0, '7C', '9S', 0), T(0, '6H', '9D', 0)];
    expect(scoreRound(tricks, [dry(['6H', '7C']), null], DEFAULT_RULES).points).toBe(10);
    expect(scoreRound(tricks, [dry(['6H', '7C']), null], { ...DEFAULT_RULES, dryStrictOrder: true }).drySuccess).toBe(false);
  });
});

describe('dry declarations', () => {
  const hands: [CardId[], CardId[]] = [
    ['6S', '7S', '7H', '8D', 'AC'],
    ['9S', '9H', '9D', 'KC', 'QC'],
  ];

  it('rejects consecutive cards of the same suit, unless separated', () => {
    expect(validDryOrder(['6S', '7S'])).toBe(false);
    expect(validDryOrder(['6S', '7H'])).toBe(true);
    expect(validDryOrder(['6S', '8D', '7S'])).toBe(true);
    const s = setup({ hands, starter: 1 });
    expect(() => applyAction(s, { type: 'dry', seat: 0, cards: ['6S', '7S'] })).toThrow(/same suit/i);
    expect(applyAction(s, { type: 'dry', seat: 0, cards: ['6S', '8D', '7S'] }).state.dry[0]!.cards).toEqual(['6S', '8D', '7S']);
  });

  it('finds a valid arrangement when one exists', () => {
    expect(arrangeDry(['6S', '7S', '8D'])).toEqual(['6S', '8D', '7S']);
    expect(arrangeDry(['6S', '7S'])).toBeNull();
    expect(arrangeDry(['6S', '7H', '7S'], '7H')).toBeNull();
    expect(arrangeDry(['6S', '7H', '7S'], '6S')).toEqual(['6S', '7H', '7S']);
  });

  it('can be declared before the opponent leads, and closes once the lead card is played', () => {
    let s = setup({ hands, starter: 1 });
    // Seat 1 is due to lead; seat 0 may still dry.
    expect(applyAction(s, { type: 'dry', seat: 0, cards: ['6S'] }).state.dry[0]).not.toBeNull();
    s = applyAction(s, { type: 'play', seat: 1, card: '9S' }).state;
    expect(() => applyAction(s, { type: 'dry', seat: 0, cards: ['6S'] })).toThrow(/before the next trick/i);
  });

  it('exposes only the first card to the opponent and can be withdrawn', () => {
    let s = setup({ hands, starter: 0 });
    s = applyAction(s, { type: 'dry', seat: 0, cards: ['7H', '6S', '8D'] }).state;
    const opp = viewFor(s, 1);
    expect(opp.opponentDry).toEqual({ exposed: '7H', hidden: 2, count: 3 });
    expect(JSON.stringify(opp)).not.toContain('6S');
    expect(JSON.stringify(opp)).not.toContain('8D');
    expect(() => applyAction(s, { type: 'dry', seat: 0, cards: ['6S'] })).toThrow(/withdraw/i);
    const r = applyAction(s, { type: 'withdrawDry', seat: 0 });
    expect(r.state.dry[0]).toBeNull();
    expect(viewFor(r.state, 1).opponentDry).toBeNull();
  });

  it('scores a successful dry in a real round, and dried cards remain playable', () => {
    let s = setup({ hands: [['AH', 'KH', 'QH', 'JD', '6C'], ['7H', '8H', '9H', 'TH', '8S']], starter: 0 });
    s = playTricks(s, [
      ['AH', '7H'],
      ['KH', '8H'],
      ['QH', '9H'],
    ]);
    s = applyAction(s, { type: 'dry', seat: 0, cards: ['6C', 'JD'] }).state;
    s = playTricks(s, [
      ['JD', 'TH'],
      ['6C', '8S'],
    ]);
    expect(s.lastResult!.winner).toBe(0);
    // Dry tricks: J♦ (1) and 6♣ (3) → 2 × 4 = 8.
    expect(s.lastResult!.points).toBe(8);
    expect(s.lastResult!.dries).toEqual([{ seat: 0, cards: ['6C', 'JD'], success: true }]);
    expect(s.stats[0].driesWon).toBe(1);
  });
});
