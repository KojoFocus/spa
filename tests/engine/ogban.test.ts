import { describe, expect, it } from 'vitest';
import { applyAction, provenOffense, viewFor, type CardId } from '../../src/engine';
import { assertConservation, playTricks, setup } from '../helpers';

// Seat 1 leads hearts; seat 0 holds a heart (7H) but plays 9C instead: an offense.
const hands: [CardId[], CardId[]] = [
  ['7H', '9C', 'TD', 'JD', 'QS'],
  ['AH', '8C', '8S', '9S', 'TS'],
];

function offended() {
  let s = setup({ hands, starter: 1 });
  s = applyAction(s, { type: 'play', seat: 1, card: 'AH' }).state;
  s = applyAction(s, { type: 'play', seat: 0, card: '9C' }).state;
  return s;
}

describe('Ogban', () => {
  it('allows the off-suit play and records the offense privately', () => {
    const s = offended();
    expect(s.offenses).toHaveLength(1);
    expect(s.offenses[0]).toMatchObject({ seat: 0, suit: 'H', trick: 0, provenAt: null });
    const v = viewFor(s, 1);
    expect(JSON.stringify(v)).not.toMatch(/offense/i);
    expect(JSON.stringify(v)).not.toContain('7H');
  });

  it('rejects a claim before the offense is proven, without penalty by default', () => {
    const s = offended();
    expect(() => applyAction(s, { type: 'ogban', seat: 1, penalty: 'add' })).toThrow(/no proven ogban/i);
  });

  it('can penalise false claims when configured', () => {
    let s = setup({ hands, starter: 1, rules: { falseOgbanPenalty: 2 } });
    s = applyAction(s, { type: 'ogban', seat: 1, penalty: 'add' }).state;
    expect(s.scores).toEqual([0, -2]);
    expect(s.phase).toBe('play');
  });

  it('is proven when the offender later plays the suit, and the claimant takes +3', () => {
    let s = offended();
    // Seat 1 won trick 1 and leads; seat 0 later plays the heart.
    s = applyAction(s, { type: 'play', seat: 1, card: '8S' }).state;
    s = applyAction(s, { type: 'play', seat: 0, card: 'QS' }).state;
    s = applyAction(s, { type: 'play', seat: 0, card: '7H' }).state;
    expect(provenOffense(s, 1)).not.toBeNull();
    const r = applyAction(s, { type: 'ogban', seat: 1, penalty: 'add' });
    expect(r.state.scores).toEqual([0, 3]);
    expect(r.state.phase).toBe('roundEnd');
    expect(r.state.lastResult).toMatchObject({ kind: 'ogban', winner: 1, nextStarter: 0 });
    // The evidence for the replay: trick 1 led AH, 9C played instead; the 7H in trick 3 proves the heart was held.
    expect(r.state.lastResult!.ogban!.evidence).toEqual({ trick: 0, led: 'AH', card: '9C', provenAt: 2, proof: '7H' });
    expect(viewFor(r.state, 0).lastResult!.ogban!.evidence).toEqual(r.state.lastResult!.ogban!.evidence);
    expect(r.state.hands).toEqual([[], []]);
    expect(r.state.dry).toEqual([null, null]);
    assertConservation(r.state);
    // The claimant deals the next round and the offender leads it.
    expect(() => applyAction(r.state, { type: 'next', seat: 0 })).toThrow(/round winner/i);
    const n = applyAction(r.state, { type: 'next', seat: 1 }).state;
    expect(n.starter).toBe(0);
  });

  it('can deduct 3 from the offender, allowing negative scores', () => {
    let s = offended();
    s = playTricks(s, [['8S', 'QS']]);
    s = applyAction(s, { type: 'play', seat: 0, card: '7H' }).state;
    s = applyAction(s, { type: 'ogban', seat: 1, penalty: 'deduct' }).state;
    expect(s.scores).toEqual([-3, 0]);
  });

  it('ends the round immediately and clears dry declarations', () => {
    let s = offended();
    s = applyAction(s, { type: 'dry', seat: 1, cards: ['9S'] }).state;
    s = playTricks(s, [['8S', 'QS']]);
    s = applyAction(s, { type: 'play', seat: 0, card: '7H' }).state;
    s = applyAction(s, { type: 'ogban', seat: 1, penalty: 'add' }).state;
    expect(s.dry).toEqual([null, null]);
    expect(s.tricks.length).toBeLessThan(5);
  });

  it('only the opponent of the offender can claim, and only once', () => {
    let s = offended();
    s = playTricks(s, [['8S', 'QS']]);
    s = applyAction(s, { type: 'play', seat: 0, card: '7H' }).state;
    expect(() => applyAction(s, { type: 'ogban', seat: 0, penalty: 'add' })).toThrow(/no proven/i);
    s = applyAction(s, { type: 'ogban', seat: 1, penalty: 'add' }).state;
    expect(() => applyAction(s, { type: 'ogban', seat: 1, penalty: 'add' })).toThrow();
  });

  it('can be claimed at the round review when proven in the final trick, replacing the round points', () => {
    // Seat 1 leads clubs in trick 4; seat 0 holds 6C but plays 6H. Seat 0 wins trick 5 leading 6C (proof).
    let s = setup({
      hands: [
        ['KS', 'TD', 'QD', '6C', '6H'],
        ['8S', '9S', 'TS', '9C', 'AH'],
      ],
      starter: 0,
      target: 3,
    });
    s = playTricks(s, [
      ['KS', '8S'],
      ['TD', '9S'],
      ['QD', 'TS'],
    ]);
    // Seat 0 leads 6H; seat 1 wins with AH and leads 9C; seat 0 discards... instead build the offense directly:
    s = applyAction(s, { type: 'play', seat: 0, card: '6H' }).state;
    s = applyAction(s, { type: 'play', seat: 1, card: '9C' }).state;
    // Seat 1 held AH (hearts) but played 9C: offense by seat 1. Seat 0 wins trick 4 (off-suit cannot win).
    expect(s.tricks[3].winner).toBe(0);
    s = applyAction(s, { type: 'play', seat: 0, card: '6C' }).state;
    s = applyAction(s, { type: 'play', seat: 1, card: 'AH' }).state; // proof in the final trick
    expect(s.phase).toBe('roundEnd');
    // Seat 0 won with 6C after winning trick 4 with 6H: chain 3 + 3 = 6, reaching the target.
    expect(s.scores).toEqual([6, 0]);
    expect(s.lastResult!.decided).toBe(true);
    // The loser (seat 1) cannot claim: the offense is theirs. Seat 0 may claim it.
    expect(() => applyAction(s, { type: 'ogban', seat: 1, penalty: 'add' })).toThrow(/no proven/i);
    const claimed = applyAction(s, { type: 'ogban', seat: 0, penalty: 'deduct' }).state;
    expect(claimed.results[0].voided).toBe(true);
    expect(claimed.scores).toEqual([0, -3]);
    expect(claimed.lastResult!.decided).toBe(false);
    expect(claimed.phase).toBe('roundEnd');
  });

  it('checks whether the penalty ends the match', () => {
    let s = setup({ hands, starter: 1, target: 3 });
    s = applyAction(s, { type: 'play', seat: 1, card: 'AH' }).state;
    s = applyAction(s, { type: 'play', seat: 0, card: '9C' }).state;
    s = playTricks(s, [['8S', 'QS']]);
    s = applyAction(s, { type: 'play', seat: 0, card: '7H' }).state;
    s = applyAction(s, { type: 'ogban', seat: 1, penalty: 'add' }).state;
    expect(s.lastResult!.decided).toBe(true);
    s = applyAction(s, { type: 'next', seat: 0 }).state;
    expect(s.phase).toBe('matchEnd');
    expect(s.winner).toBe(1);
  });

  it('continues normally when the offense is never claimed', () => {
    let s = offended();
    s = playTricks(s, [['8S', 'QS']]);
    s = applyAction(s, { type: 'play', seat: 0, card: '7H' }).state;
    s = applyAction(s, { type: 'play', seat: 1, card: s.hands[1][0] }).state;
    expect(s.phase).toBe('play');
    expect(s.tricks).toHaveLength(3);
  });
});
