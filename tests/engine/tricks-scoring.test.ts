import { describe, expect, it } from 'vitest';
import { applyAction, DEFAULT_RULES, scoreRound, trickPoints, type CardId, type Seat, type TrickRecord } from '../../src/engine';
import { playTricks, setup } from '../helpers';

const T = (leader: Seat, c0: CardId, c1: CardId, winner: Seat): TrickRecord => ({ leader, cards: [c0, c1], winner });
/** Builds 5 tricks where only the last ones matter; filler tricks are won by `fillerWinner`. */
const round = (tail: TrickRecord[], fillerWinner: Seat = 1): TrickRecord[] => {
  const filler: TrickRecord[] = [];
  const pool: [CardId, CardId][] = [
    ['8C', 'TC'],
    ['8D', 'TD'],
    ['8S', 'TS'],
    ['9C', 'JC'],
  ];
  for (let i = 0; i < 5 - tail.length; i++)
    filler.push(fillerWinner === 1 ? T(0, pool[i][0], pool[i][1], 1) : T(0, pool[i][1], pool[i][0], 0));
  return [...filler, ...tail];
};

describe('tricks', () => {
  it('lets a player play off-suit, which cannot win, and the winner leads next', () => {
    let s = setup({ hands: [['6H', '9C', 'TD', 'JD', 'QD'], ['AC', '7H', '8S', '9S', 'TS']], starter: 1 });
    s = applyAction(s, { type: 'play', seat: 1, card: 'AC' }).state;
    // Seat 0 holds 9C but plays 6H: allowed (Ogban) and cannot win.
    s = applyAction(s, { type: 'play', seat: 0, card: '6H' }).state;
    expect(s.tricks[0].winner).toBe(1);
    expect(s.turn).toBe(1);
    expect(s.trick.leader).toBe(1);
  });

  it('awards the trick to the higher card of the led suit', () => {
    let s = setup({ hands: [['6H', '9C', 'TD', 'JD', 'QD'], ['8C', '7H', '8S', '9S', 'TS']], starter: 1 });
    s = applyAction(s, { type: 'play', seat: 1, card: '8C' }).state;
    s = applyAction(s, { type: 'play', seat: 0, card: '9C' }).state;
    expect(s.tricks[0].winner).toBe(0);
    expect(s.turn).toBe(0);
  });

  it('rejects out-of-turn plays and cards not in hand', () => {
    const s = setup({ hands: [['6H', '9C', 'TD', 'JD', 'QD'], ['8C', '7H', '8S', '9S', 'TS']], starter: 1 });
    expect(() => applyAction(s, { type: 'play', seat: 0, card: '6H' })).toThrow(/not your turn/i);
    expect(() => applyAction(s, { type: 'play', seat: 1, card: '6H' })).toThrow(/not in your hand/i);
  });

  it('gives the round to the winner of the final trick', () => {
    let s = setup({ hands: [['AH', 'KH', 'QH', 'JH', '6C'], ['7H', '8H', '9H', 'TH', '7C']], starter: 0 });
    s = playTricks(s, [
      ['AH', '7H'],
      ['KH', '8H'],
      ['QH', '9H'],
      ['JH', 'TH'],
      ['6C', '7C'],
    ]);
    expect(s.phase).toBe('roundEnd');
    expect(s.lastResult!.winner).toBe(1);
    // A 7 cutting a led 6: 1 point.
    expect(s.lastResult!.points).toBe(1);
    expect(s.scores).toEqual([0, 1]);
  });
});

describe('final-trick scoring', () => {
  it('six = 3, seven = 2, higher = 1, seven cutting a six = 1', () => {
    expect(trickPoints(T(0, '6H', '9C', 0))).toBe(3);
    expect(trickPoints(T(0, '7H', '9C', 0))).toBe(2);
    expect(trickPoints(T(0, 'KH', '9C', 0))).toBe(1);
    expect(trickPoints(T(0, '6H', '7H', 1))).toBe(1);
    // A led 7 beating nothing special still scores 2.
    expect(trickPoints(T(1, '6C', '7H', 1))).toBe(2);
  });

  it('chains consecutive wins with the same low card: two sixes 6, two sevens 4', () => {
    expect(scoreRound(round([T(0, '6H', 'QS', 0), T(0, '6C', 'KS', 0)]), [null, null], DEFAULT_RULES).points).toBe(6);
    expect(scoreRound(round([T(0, '7H', 'QS', 0), T(0, '7C', 'KS', 0)]), [null, null], DEFAULT_RULES).points).toBe(4);
  });

  it('counts only the most recent card when a 6 and a 7 are mixed', () => {
    // 7♠ then 6♠: the final 6 alone = 3. 6♠ then 7♠: the final 7 alone = 2.
    expect(scoreRound(round([T(0, '7S', 'QH', 0), T(0, '6S', 'KH', 0)]), [null, null], DEFAULT_RULES).points).toBe(3);
    expect(scoreRound(round([T(0, '6S', 'QH', 0), T(0, '7S', 'KH', 0)]), [null, null], DEFAULT_RULES).points).toBe(2);
    // The prototype chained them (5); still available as an option.
    const proto = { ...DEFAULT_RULES, lowCardChainLength: 2, lowCardChainSameRank: false };
    expect(scoreRound(round([T(0, '6S', 'QH', 0), T(0, '7S', 'KH', 0)]), [null, null], proto).points).toBe(5);
  });

  it('a seven that cuts a six is like any other card: it adds nothing and stops a run', () => {
    const score = (...tail: TrickRecord[]) => scoreRound(round(tail), [null, null], DEFAULT_RULES).points;
    // 7♥ cuts 6♥ in trick 4, then a 7 or a 6 wins the last trick: the last card alone.
    expect(score(T(1, '7H', '6H', 0), T(0, '7C', 'KS', 0))).toBe(2);
    expect(score(T(1, '7H', '6H', 0), T(0, '6C', 'KS', 0))).toBe(3);
    // A seven before the cut is cut off from the run.
    expect(score(T(0, '7D', 'QS', 0), T(1, '7H', '6H', 0), T(0, '7C', 'KS', 0))).toBe(2);
    // Cutting in the last trick: 1, with no run behind it.
    expect(score(T(0, '7C', 'QS', 0), T(1, '7H', '6H', 0))).toBe(1);
    // A led seven that a six falls on is not a cut.
    expect(score(T(0, '7H', '6H', 0), T(0, '7C', 'KS', 0))).toBe(4);
    // The older scoring is still available for matches played under it.
    expect(scoreRound(round([T(1, '7H', '6H', 0), T(0, '7C', 'KS', 0)]), [null, null], { ...DEFAULT_RULES, cutSevenPlain: false }).points).toBe(3);
  });

  it('does not chain when trick 4 was won with a high card or by the opponent', () => {
    expect(scoreRound(round([T(0, 'KH', '8S', 0), T(0, '6C', '8D', 0)]), [null, null], DEFAULT_RULES).points).toBe(3);
    expect(scoreRound(round([T(0, '6H', 'TH', 1), T(1, '6C', '8D', 0)]), [null, null], DEFAULT_RULES).points).toBe(3);
  });

  it('adds a longer run of the same low card, and a different low card breaks it', () => {
    const sixes = round([T(0, '6H', 'QS', 0), T(0, '6D', 'KS', 0), T(0, '6C', 'JS', 0)]);
    expect(scoreRound(sixes, [null, null], DEFAULT_RULES).points).toBe(9);
    expect(scoreRound(sixes, [null, null], { ...DEFAULT_RULES, lowCardChainLength: 2 }).points).toBe(6);
    const broken = round([T(0, '6H', 'QS', 0), T(0, '7D', 'KS', 0), T(0, '6C', 'JS', 0)]);
    expect(scoreRound(broken, [null, null], DEFAULT_RULES).points).toBe(3);
  });
});

describe('match completion', () => {
  it('ends the match when the target is reached, after the round review', () => {
    let s = setup({ hands: [['AH', 'KH', 'QH', 'JH', '6C'], ['7H', '8H', '9H', 'TH', '8D']], starter: 0, target: 3 });
    s = playTricks(s, [
      ['AH', '7H'],
      ['KH', '8H'],
      ['QH', '9H'],
      ['JH', 'TH'],
      ['6C', '8D'],
    ]);
    expect(s.scores).toEqual([3, 0]);
    expect(s.lastResult!.decided).toBe(true);
    expect(s.phase).toBe('roundEnd');
    const r = applyAction(s, { type: 'next', seat: 1 });
    expect(r.state.phase).toBe('matchEnd');
    expect(r.state.winner).toBe(0);
    expect(r.events.some((e) => e.type === 'matchEnded')).toBe(true);
    expect(() => applyAction(r.state, { type: 'next', seat: 0 })).toThrow(/match is over/i);
  });

  it('accepts any positive target and resigning ends the match', () => {
    const s = setup({ hands: [['AH', 'KH', 'QH', 'JH', '6C'], ['7H', '8H', '9H', 'TH', '8D']], starter: 0, target: 37 });
    expect(s.target).toBe(37);
    const r = applyAction(s, { type: 'resign', seat: 0 });
    expect(r.state.phase).toBe('matchEnd');
    expect(r.state.winner).toBe(1);
    expect(r.state.resigned).toBe(0);
  });
});
