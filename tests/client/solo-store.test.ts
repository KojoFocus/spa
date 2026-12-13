import { beforeEach, describe, expect, it } from 'vitest';
import { newBotMemory } from '../../src/ai/bot';
import { applyAction, createMatch, CURRENT_RULESET, rank, RULESETS, type Action, type MatchState } from '../../src/engine';

// The solo store keeps the match in localStorage: a small in-memory stand-in.
const mem = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  key: () => null,
  length: 0,
} as Storage;

const { loadSolo, replaySolo } = await import('../../src/client/solo/store');

/** A match begun when any card could be dried: plays to the first trick of play, optionally drying a high card. */
function legacyLog(highDry: boolean): { actions: Action[]; state: MatchState } {
  let s = createMatch({ target: 20, seed: 5, opening: 'dealer', rules: RULESETS[1] }).state;
  const actions: Action[] = [];
  const act = (a: Action) => {
    s = applyAction(s, a).state;
    actions.push(a);
  };
  act({ type: 'next', seat: (1 - s.starter) as 0 | 1, shuffle: true });
  while (s.phase === 'exchange') act({ type: 'keep', seat: s.exchange.ready[0] ? 1 : 0 });
  const high = s.hands[1].find((c) => rank(c) > 7)!;
  if (highDry) act({ type: 'dry', seat: 1, cards: [high] });
  return { actions, state: s };
}

function store(actions: Action[]) {
  const save = { v: 2, id: crypto.randomUUID(), seed: 5, target: 20, difficulty: 'beginner', actions, memory: newBotMemory(), names: ['You', 'Ama'], startedAt: 0, opening: 'dealer' };
  localStorage.setItem('spa.solo.current', JSON.stringify(save));
}

describe('solo saves from before a rule change', () => {
  beforeEach(() => mem.clear());

  it('move to the current rules from the next action, once', () => {
    const { actions } = legacyLog(false);
    store(actions);
    const s = loadSolo()!;
    expect(s.ruleset).toBe(CURRENT_RULESET);
    expect(s.rulesLog).toEqual([
      { from: 0, ruleset: 1 },
      { from: actions.length, ruleset: CURRENT_RULESET },
    ]);
    expect(replaySolo(s).rules).toMatchObject({ dryLowCardsOnly: true, cutSevenPlain: true });
    localStorage.setItem('spa.solo.current', JSON.stringify(s));
    expect(loadSolo()).toEqual(s);
  });

  it('keep every earlier move of the rules', () => {
    // Begun on version 1, moved to version 2 at action 1, loaded now.
    const { actions } = legacyLog(false);
    store(actions);
    const raw = JSON.parse(localStorage.getItem('spa.solo.current')!);
    localStorage.setItem('spa.solo.current', JSON.stringify({ ...raw, ruleset: 2, rulesFrom: 1 }));
    expect(loadSolo()!.rulesLog).toEqual([
      { from: 0, ruleset: 1 },
      { from: 1, ruleset: 2 },
      { from: actions.length, ruleset: CURRENT_RULESET },
    ]);
  });

  it('move to the current rules from the next action, dropping a high-card dry on the table', () => {
    const { actions, state } = legacyLog(true);
    expect(state.dry[1]).not.toBeNull();
    store(actions);
    const s = loadSolo()!;
    expect(s.ruleset).toBe(CURRENT_RULESET);
    const now = replaySolo(s);
    expect(now.rules.dryLowCardsOnly).toBe(true);
    expect(now.dry[1]).toBeNull();
    const high = now.hands[1].find((c) => rank(c) > 7)!;
    expect(() => applyAction(now, { type: 'dry', seat: 1, cards: [high] })).toThrow(/sixes and sevens/i);
  });
});
