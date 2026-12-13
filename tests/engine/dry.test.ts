import { describe, expect, it } from 'vitest';
import { adoptRules, applyAction, arrangeDry, DEFAULT_RULES, predatesCurrentRules, scoreRound, validDryOrder, viewFor, type CardId, type Seat, type TrickRecord } from '../../src/engine';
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
  it('single dry: six = 6, seven = 4', () => {
    expect(scoreRound([...filler(4), T(0, '6H', '9C', 0)], [dry(['6H']), null], DEFAULT_RULES).points).toBe(6);
    expect(scoreRound([...filler(4), T(0, '7H', '9C', 0)], [dry(['7H']), null], DEFAULT_RULES).points).toBe(4);
  });

  it('a dried seven that cuts a six earns nothing as a dry: only the last card counts', () => {
    // Trick 4: dried 7♥ cuts 6♥. Trick 5: dried 6♣. Only the 6♣ counts, doubled.
    const cutFirst = [...filler(3), T(1, '7H', '6H', 0), T(0, '6C', '9D', 0)];
    const r = scoreRound(cutFirst, [dry(['7H', '6C']), null], DEFAULT_RULES);
    expect(r.points).toBe(6);
    expect(r.drySuccess).toBe(true);
    expect(r.lines.reduce((a, l) => a + l.points, 0)).toBe(6);
    expect(r.lines[0]).toEqual({ label: 'Dry · 7♥ (cuts a 6)', points: 0 });
    // The same with a dried seven to finish: 4.
    expect(scoreRound([...filler(3), T(1, '7H', '6H', 0), T(0, '7C', '9D', 0)], [dry(['7H', '7C']), null], DEFAULT_RULES).points).toBe(4);
    // A dry trick before the cut does not count either: like any other card, the 7 ends the run.
    expect(
      scoreRound([...filler(2), T(0, '6S', '9H', 0), T(1, '7H', '6H', 0), T(0, '6C', '9D', 0)], [dry(['6S', '7H', '6C']), null], DEFAULT_RULES).points,
    ).toBe(6);
    // Cutting in the last trick: 1, like any other card, and the dry did not hold.
    const last = scoreRound([...filler(4), T(1, '7H', '6H', 0)], [dry(['7H']), null], DEFAULT_RULES);
    expect(last.points).toBe(1);
    expect(last.drySuccess).toBe(false);
    // The older scoring is still available for matches played under it.
    const before = { ...DEFAULT_RULES, cutSevenPlain: false };
    expect(scoreRound(cutFirst, [dry(['7H', '6C']), null], before).points).toBe(8);
    expect(scoreRound([...filler(4), T(1, '7H', '6H', 0)], [dry(['7H']), null], before).points).toBe(2);
  });

  it('a six and a seven earn 10; two sixes 12; two sevens 8', () => {
    expect(scoreRound([...filler(3), T(0, '6H', '9S', 0), T(0, '7C', '9D', 0)], [dry(['6H', '7C']), null], DEFAULT_RULES).points).toBe(10);
    expect(scoreRound([...filler(3), T(0, '6H', '9S', 0), T(0, '6C', '9D', 0)], [dry(['6H', '6C']), null], DEFAULT_RULES).points).toBe(12);
    expect(scoreRound([...filler(3), T(0, '7H', '9S', 0), T(0, '7C', '9D', 0)], [dry(['7H', '7C']), null], DEFAULT_RULES).points).toBe(8);
  });

  it('triple and quadruple dries double the summed trick points', () => {
    // 6♠ 7♦ 7♠ = 2 × (3 + 2 + 2) = 14
    expect(
      scoreRound([...filler(2), T(0, '6S', '9H', 0), T(0, '7D', '9C', 0), T(0, '7S', 'TH', 0)], [dry(['6S', '7D', '7S']), null], DEFAULT_RULES).points,
    ).toBe(14);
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
    // Declared 6♠ 7♦ 7♠ but played 6♠ 7♠ 7♦: the 6♠ trick is followed by another spade and does not count.
    expect(
      scoreRound([...filler(2), T(0, '6S', '9H', 0), T(0, '7S', '9C', 0), T(0, '7D', 'TH', 0)], [dry(['6S', '7D', '7S']), null], DEFAULT_RULES)
        .points,
    ).toBe(2 * (2 + 2));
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
    expect(applyAction(s, { type: 'dry', seat: 0, cards: ['6S', '7H', '7S'] }).state.dry[0]!.cards).toEqual(['6S', '7H', '7S']);
  });

  it('accepts only sixes and sevens', () => {
    const s = setup({ hands, starter: 0 });
    expect(() => applyAction(s, { type: 'dry', seat: 0, cards: ['AC'] })).toThrow(/sixes and sevens/i);
    expect(() => applyAction(s, { type: 'dry', seat: 0, cards: ['6S', '8D', '7S'] })).toThrow(/sixes and sevens/i);
    expect(applyAction(s, { type: 'dry', seat: 0, cards: ['7H'] }).state.dry[0]!.cards).toEqual(['7H']);
    // The older rule (any card) stays available, and applies to rooms stored before the rule existed.
    const any = setup({ hands, starter: 0, rules: { dryLowCardsOnly: false } });
    expect(applyAction(any, { type: 'dry', seat: 0, cards: ['AC'] }).state.dry[0]!.cards).toEqual(['AC']);
    const stored = structuredClone(s);
    delete (stored.rules as { dryLowCardsOnly?: boolean }).dryLowCardsOnly;
    expect(predatesCurrentRules(stored)).toBe(true);
    expect(predatesCurrentRules(s)).toBe(false);
    expect(applyAction(stored, { type: 'dry', seat: 0, cards: ['AC'] }).state.dry[0]!.cards).toEqual(['AC']);
  });

  it('a match begun under the older rule moves to sixes and sevens, dropping a high-card dry', () => {
    let s = setup({ hands, starter: 0, rules: { dryLowCardsOnly: false } });
    s = applyAction(s, { type: 'dry', seat: 0, cards: ['AC', '7H'] }).state;
    s = adoptRules(s);
    expect(s.rules.dryLowCardsOnly).toBe(true);
    expect(s.dry[0]).toBeNull();
    expect(viewFor(s, 1).opponentDry).toBeNull();
    expect(() => applyAction(s, { type: 'dry', seat: 0, cards: ['AC'] })).toThrow(/sixes and sevens/i);
    // A dry of sixes and sevens survives the move.
    let t = setup({ hands, starter: 0, rules: { dryLowCardsOnly: false } });
    t = adoptRules(applyAction(t, { type: 'dry', seat: 0, cards: ['6S', '7H'] }).state);
    expect(t.dry[0]!.cards).toEqual(['6S', '7H']);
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
    s = applyAction(s, { type: 'dry', seat: 0, cards: ['6S', '7H', '7S'] }).state;
    const opp = viewFor(s, 1);
    expect(opp.opponentDry).toEqual({ exposed: '6S', hidden: 2, count: 3, played: [] });
    expect(JSON.stringify(opp)).not.toContain('7H');
    expect(JSON.stringify(opp)).not.toContain('7S');
    expect(() => applyAction(s, { type: 'dry', seat: 0, cards: ['6S'] })).toThrow(/withdraw/i);
    const r = applyAction(s, { type: 'withdrawDry', seat: 0 });
    expect(r.state.dry[0]).toBeNull();
    expect(viewFor(r.state, 1).opponentDry).toBeNull();
  });

  it('scores a successful dry in a real round, and dried cards remain playable', () => {
    let s = setup({ hands: [['AH', 'KH', 'QH', '7D', '6C'], ['8H', '9H', 'TH', 'JH', '8S']], starter: 0 });
    s = playTricks(s, [
      ['AH', '8H'],
      ['KH', '9H'],
      ['QH', 'TH'],
    ]);
    s = applyAction(s, { type: 'dry', seat: 0, cards: ['6C', '7D'] }).state;
    // Played out of the declared order: the opponent learns each dried card as it comes off the table, in playing order.
    s = applyAction(s, { type: 'play', seat: 0, card: '7D' }).state;
    expect(viewFor(s, 1).opponentDry).toEqual({ exposed: '6C', hidden: 0, count: 2, played: ['7D'] });
    s = applyAction(s, { type: 'play', seat: 1, card: 'JH' }).state;
    s = playTricks(s, [['6C', '8S']]);
    expect(viewFor(s, 1).opponentDry!.played).toEqual(['7D', '6C']);
    expect(s.lastResult!.winner).toBe(0);
    // Dry tricks: 7♦ (2) and 6♣ (3) → 2 × 5 = 10.
    expect(s.lastResult!.points).toBe(10);
    expect(s.lastResult!.dries).toEqual([{ seat: 0, cards: ['6C', '7D'], success: true }]);
    expect(s.stats[0].driesWon).toBe(1);
  });
});
