import { describe, expect, it } from 'vitest';
import { applyAction, createMatch, replayUnder, RULESETS, rulesSteps, suit, type Action } from '../../src/engine';

/** A first round, played under version 2, that a 7 cutting a 6 would score differently under version 3. */
function roundWithACut() {
  for (let seed = 1; seed < 20_000; seed++) {
    let s = createMatch({ target: 50, seed, rules: RULESETS[2] }).state;
    const actions: Action[] = [];
    const act = (a: Action) => {
      s = applyAction(s, a).state;
      actions.push(a);
    };
    while (s.phase === 'exchange') act({ type: 'keep', seat: s.exchange.ready[0] ? 1 : 0 });
    while (s.phase === 'play') {
      const hand = s.hands[s.turn];
      const led = s.trick.cards[s.trick.leader];
      const follow = led ? hand.filter((c) => suit(c) === suit(led)) : [];
      act({ type: 'play', seat: s.turn, card: (follow.length ? follow : hand)[0] });
    }
    const now = replayUnder({ target: 50, seed }, actions, [{ from: 0, ruleset: 3 }]).state;
    if (now.scores.join() !== s.scores.join()) return { seed, actions, state: s, now };
  }
  throw new Error('no such round');
}

describe('rules a log was played under', () => {
  it('a match that moves to new scoring keeps the points already earned', () => {
    const { seed, actions, state, now } = roundWithACut();
    const opts = { target: 50, seed };
    expect(replayUnder(opts, actions, [{ from: 0, ruleset: 2 }]).state).toEqual(state);
    const moved = replayUnder(opts, actions, [
      { from: 0, ruleset: 2 },
      { from: actions.length, ruleset: 3 },
    ]).state;
    expect(moved.scores).toEqual(state.scores);
    expect(moved.scores).not.toEqual(now.scores);
    expect(moved.rules.cutSevenPlain).toBe(true);
  });

  it('reads every form a save has used', () => {
    expect(rulesSteps({})).toEqual([{ from: 0, ruleset: 1 }]);
    expect(rulesSteps({ ruleset: 2 })).toEqual([{ from: 0, ruleset: 2 }]);
    expect(rulesSteps({ ruleset: 3 })).toEqual([{ from: 0, ruleset: 3 }]);
    expect(rulesSteps({ ruleset: 2, rulesFrom: 9 })).toEqual([
      { from: 0, ruleset: 1 },
      { from: 9, ruleset: 2 },
    ]);
    for (const bad of [{ ruleset: 4 }, { rulesLog: [] }, { rulesLog: [null] }, { rulesLog: [{ from: 0, ruleset: 2 }, { from: 1, ruleset: 2 }] }])
      expect(() => rulesSteps(bad)).toThrow(/rules history/i);
  });
});
