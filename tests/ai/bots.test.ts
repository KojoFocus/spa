import { describe, expect, it } from 'vitest';
import { decide, newBotMemory, PROFILES, type BotMemory, type Difficulty } from '../../src/ai/bot';
import { provenOffensesPublic } from '../../src/ai/knowledge';
import { applyAction, createMatch, nextDealer, RuleError, suit, viewFor, type MatchState, type Seat } from '../../src/engine';
import { setup } from '../helpers';

function mulberry(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Plays a bot-vs-bot match. The round winner deals, shuffling only when needed. */
function botMatch(levels: [Difficulty, Difficulty], seed: number, target = 10, maxSteps = 3000): MatchState {
  let s = createMatch({ target, seed }).state;
  const mem: BotMemory[] = [newBotMemory(), newBotMemory()];
  const rnd = mulberry(seed * 31 + 7);
  for (let step = 0; step < maxSteps && s.phase !== 'matchEnd'; step++) {
    let acted = false;
    for (const seat of [0, 1] as Seat[]) {
      const d = decide(viewFor(s, seat), levels[seat], mem[seat], rnd);
      if (!d.action) continue;
      try {
        s = applyAction(s, d.action).state;
        acted = true;
        break;
      } catch (e) {
        if (!(e instanceof RuleError)) throw e;
        throw new Error(`Bot ${levels[seat]} chose an illegal action ${JSON.stringify(d.action)}: ${e.message}`, { cause: e });
      }
    }
    if (!acted) {
      if (s.phase === 'roundEnd') s = applyAction(s, { type: 'next', seat: nextDealer(s.lastResult!), shuffle: s.stock.length < 10 }).state;
      else throw new Error(`Stalled in phase ${s.phase}`);
    }
  }
  return s;
}

describe('computer opponents', () => {
  it('cannot cheat: decisions depend only on the redacted view', () => {
    // Two worlds that differ only in the opponent's hidden cards produce identical views and decisions.
    const a = setup({ hands: [['AH', 'KC', '9D', '7S', '6C'], ['QH', '8C', 'TD', '9S', '7D']], starter: 1 });
    const b = setup({ hands: [['TH', 'JC', '8D', '6S', '6D'], ['QH', '8C', 'TD', '9S', '7D']], starter: 1 });
    const va = viewFor(a, 1);
    const vb = viewFor(b, 1);
    expect(va.hand).toEqual(vb.hand);
    for (const level of ['beginner', 'intermediate', 'expert', 'master'] as Difficulty[]) {
      const da = decide(structuredClone(va), level, newBotMemory(), mulberry(5));
      const db = decide(structuredClone(vb), level, newBotMemory(), mulberry(5));
      expect(da.action).toEqual(db.action);
    }
  });

  it('every level plays complete, legal matches', () => {
    for (const level of ['beginner', 'intermediate', 'expert'] as Difficulty[]) {
      const s = botMatch([level, level], 11, 8);
      expect(s.phase).toBe('matchEnd');
    }
    const m = botMatch(['master', 'intermediate'], 3, 5);
    expect(m.phase).toBe('matchEnd');
  }, 120_000);

  it('profiles are genuinely different', () => {
    const p = PROFILES;
    expect(p.beginner.memory).toBe('trick');
    expect(p.intermediate.memory).toBe('round');
    expect(p.expert.memory).toBe('shuffle');
    expect(p.master.samples).toBeGreaterThan(p.expert.samples);
    expect(p.beginner.detect).toBeLessThan(p.intermediate.detect);
    expect(p.intermediate.detect).toBeLessThan(p.expert.detect);
    expect(p.master.detect).toBe(1);
    expect(p.beginner.accidentalOgban).toBeGreaterThan(p.intermediate.accidentalOgban);
    expect(p.expert.accidentalOgban).toBeLessThan(p.intermediate.accidentalOgban);
  });

  it('stronger levels beat weaker ones over many matches', () => {
    let expertWins = 0;
    const n = 24;
    for (let i = 0; i < n; i++) {
      // Alternate seats to remove any seat bias.
      const flip = i % 2 === 1;
      const s = botMatch(flip ? ['beginner', 'expert'] : ['expert', 'beginner'], 1000 + i, 10);
      if (s.winner === (flip ? 1 : 0)) expertWins++;
    }
    expect(expertWins / n).toBeGreaterThan(0.6);
    // About 63% over 2000 matches. 600 keeps the check well clear of luck (one standard error is 2%).
    let interWins = 0;
    const m = 600;
    for (let i = 0; i < m; i++) {
      const flip = i % 2 === 1;
      const s = botMatch(flip ? ['beginner', 'intermediate'] : ['intermediate', 'beginner'], 5000 + i, 10);
      if (s.winner === (flip ? 1 : 0)) interWins++;
    }
    expect(interWins / m).toBeGreaterThan(0.55);
  }, 240_000);

  it('detects a proven Ogban from public cards only and claims it (Master always)', () => {
    // Seat 0 (bot) leads hearts; seat 1 holds 7H but discards 9C, then later plays 7H.
    let s = setup({ hands: [['AH', '8C', '8S', '9S', 'TS'], ['7H', '9C', 'TD', 'JD', 'QS']], starter: 0 });
    s = applyAction(s, { type: 'play', seat: 0, card: 'AH' }).state;
    s = applyAction(s, { type: 'play', seat: 1, card: '9C' }).state;
    s = applyAction(s, { type: 'play', seat: 0, card: '8S' }).state;
    s = applyAction(s, { type: 'play', seat: 1, card: 'QS' }).state;
    s = applyAction(s, { type: 'play', seat: 1, card: '7H' }).state;
    const v = viewFor(s, 0);
    expect(provenOffensesPublic(v, 1)).toEqual([{ trick: 0, suit: 'H' }]);
    const d = decide(v, 'master', newBotMemory(), mulberry(1));
    expect(d.action?.type).toBe('ogban');
    expect(() => applyAction(s, d.action!)).not.toThrow();
  });

  it('beginners sometimes miss an Ogban, and each offense is rolled once', () => {
    let misses = 0;
    for (let i = 0; i < 60; i++) {
      let s = setup({ hands: [['AH', '8C', '8S', '9S', 'TS'], ['7H', '9C', 'TD', 'JD', 'QS']], starter: 0 });
      s = applyAction(s, { type: 'play', seat: 0, card: 'AH' }).state;
      s = applyAction(s, { type: 'play', seat: 1, card: '9C' }).state;
      s = applyAction(s, { type: 'play', seat: 0, card: '8S' }).state;
      s = applyAction(s, { type: 'play', seat: 1, card: 'QS' }).state;
      s = applyAction(s, { type: 'play', seat: 1, card: '7H' }).state;
      const mem = newBotMemory();
      const rnd = mulberry(i + 1);
      const first = decide(viewFor(s, 0), 'beginner', mem, rnd);
      const second = decide(viewFor(s, 0), 'beginner', mem, rnd);
      if (first.action?.type !== 'ogban') {
        misses++;
        expect(second.action?.type).not.toBe('ogban');
      }
    }
    expect(misses).toBeGreaterThan(10);
    expect(misses).toBeLessThan(50);
  });

  it('dries before the first trick, so the dry is on the table all round, and never later', () => {
    // Cards nobody can beat (three aces and the top spade) to keep the lead, and the 6 of clubs to finish with.
    const hands: [string[], string[]] = [['AH', 'AD', 'AC', 'KS', '6C'], ['7H', '8H', '9H', '6D', '7S']];
    for (const level of ['intermediate', 'expert', 'master'] as Difficulty[]) {
      // Leading the first trick, and also when the opponent is about to lead it.
      for (const starter of [0, 1] as Seat[]) {
        const s = setup({ hands, starter });
        const d = decide(viewFor(s, 0), level, newBotMemory(), mulberry(2));
        expect(d.action, `${level}, starter ${starter}`).toEqual({ type: 'dry', seat: 0, cards: ['6C'] });
      }
    }
    // Not drying before the first trick means no dry this round, even leading the last trick with the six.
    let s = setup({ hands, starter: 0 });
    for (const [a, b] of [
      ['AH', '7H'],
      ['AD', '6D'],
      ['AC', '8H'],
      ['KS', '7S'],
    ])
      s = applyAction(applyAction(s, { type: 'play', seat: 0, card: a }).state, { type: 'play', seat: 1, card: b }).state;
    for (const level of ['beginner', 'intermediate', 'expert', 'master'] as Difficulty[]) {
      for (let i = 0; i < 5; i++) expect(decide(viewFor(s, 0), level, newBotMemory(), mulberry(i)).action).toEqual({ type: 'play', seat: 0, card: '6C' });
    }
  });

  it('keeps its dried card for the end', () => {
    let s = setup({ hands: [['AH', 'AD', 'AC', 'KS', '6C'], ['7H', '8H', '9H', '6D', '7S']], starter: 0 });
    s = applyAction(s, { type: 'dry', seat: 0, cards: ['6C'] }).state;
    // Beginners sometimes play at random, so only the stronger levels are held to it.
    for (const level of ['intermediate', 'expert', 'master'] as Difficulty[]) {
      for (let i = 0; i < 5; i++) {
        const d = decide(viewFor(s, 0), level, newBotMemory(), mulberry(i));
        expect(d.action?.type).toBe('play');
        if (d.action?.type === 'play') expect(d.action.card).not.toBe('6C');
      }
    }
  });

  it('never dries a card above seven, even a sure winner', () => {
    // The last ace of clubs cannot lose, but only sixes and sevens can be dried.
    let s = setup({ hands: [['KH', 'QH', 'JH', 'TH', 'AC'], ['7H', '8H', '9H', '6D', '7S']], starter: 0 });
    for (const level of ['beginner', 'intermediate', 'expert', 'master'] as Difficulty[]) {
      for (let i = 0; i < 5; i++) expect(decide(viewFor(s, 0), level, newBotMemory(), mulberry(i)).action?.type).toBe('play');
    }
    for (const [a, b] of [
      ['KH', '7H'],
      ['QH', '8H'],
      ['JH', '9H'],
      ['TH', '6D'],
    ])
      s = applyAction(applyAction(s, { type: 'play', seat: 0, card: a }).state, { type: 'play', seat: 1, card: b }).state;
    for (const level of ['beginner', 'intermediate', 'expert', 'master'] as Difficulty[]) {
      for (let i = 0; i < 5; i++) expect(decide(viewFor(s, 0), level, newBotMemory(), mulberry(i)).action).toEqual({ type: 'play', seat: 0, card: 'AC' });
    }
  });

  it('follows suit when it can (no accidental Ogban at Master)', () => {
    for (let i = 0; i < 20; i++) {
      let s = createMatch({ target: 5, seed: 500 + i }).state;
      while (s.phase === 'exchange') s = applyAction(s, { type: 'keep', seat: s.exchange.ready[0] ? 1 : 0 }).state;
      const leader = s.turn;
      s = applyAction(s, { type: 'play', seat: leader, card: s.hands[leader][0] }).state;
      const follower = s.turn;
      const d = decide(viewFor(s, follower), 'master', newBotMemory(), mulberry(i));
      const led = s.trick.cards[leader]!;
      if (s.hands[follower].some((c) => suit(c) === suit(led)) && d.action?.type === 'play') expect(suit(d.action.card)).toBe(suit(led));
    }
  });
});
