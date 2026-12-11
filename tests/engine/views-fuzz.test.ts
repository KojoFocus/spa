import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createMatch,
  parseAction,
  redactEvent,
  replay,
  rank,
  RuleError,
  suit,
  viewFor,
  type Action,
  type CardId,
  type MatchState,
  type Seat,
} from '../../src/engine';
import { assertConservation } from '../helpers';

/** Small seeded RNG for the fuzzer (independent of the engine's). */
function mulberry(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Picks a random action that may or may not be legal; illegal ones must throw RuleError without side effects. */
function randomAction(s: MatchState, rnd: () => number): Action {
  const seat = (rnd() < 0.5 ? 0 : 1) as Seat;
  const hand = s.hands[seat];
  const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const r = rnd();
  if (s.phase === 'exchange') {
    if (r < 0.4) return { type: 'keep', seat };
    if (r < 0.6 && hand.length >= 2) return { type: 'exchange', seat, cards: [hand[0], hand[1]] };
    if (r < 0.8) return { type: 'requestBlind', seat };
    return { type: 'pickBlind', seat, positions: [0, 1 + Math.floor(rnd() * 4)] };
  }
  if (s.phase === 'play') {
    if (r < 0.06 && hand.length) {
      // Mostly sixes and sevens (the only cards that may be dried), sometimes any card.
      const low = hand.filter((c) => rank(c) <= 7);
      const from = low.length && rnd() < 0.8 ? low : hand;
      return { type: 'dry', seat, cards: from.slice(0, 1 + Math.floor(rnd() * Math.min(3, from.length))) };
    }
    if (r < 0.08) return { type: 'withdrawDry', seat };
    if (r < 0.1) return { type: 'ogban', seat, penalty: rnd() < 0.5 ? 'add' : 'deduct' };
    const turnHand = s.hands[s.turn];
    const led = s.trick.cards[s.trick.leader];
    const follow = led ? turnHand.filter((c) => suit(c) === suit(led)) : [];
    // Mostly follow suit; sometimes commit an offense.
    const card = follow.length && rnd() < 0.9 ? pick(follow) : pick(turnHand);
    return { type: 'play', seat: s.turn, card };
  }
  if (r < 0.1) return { type: 'ogban', seat, penalty: 'add' };
  if (r < 0.2) return { type: 'shuffle', seat };
  return { type: 'next', seat, shuffle: rnd() < 0.2 };
}

function opponentSecrets(s: MatchState, viewer: Seat): CardId[] {
  const opp = (1 - viewer) as Seat;
  const exposed = s.dry[opp]?.cards[0];
  return s.hands[opp].filter((c) => c !== exposed);
}

describe('engine fuzzing', () => {
  it('plays hundreds of random matches without breaking invariants or leaking hidden cards', () => {
    for (let game = 0; game < 150; game++) {
      const rnd = mulberry(game + 1);
      const opts = { target: 5 + (game % 4) * 5, seed: game * 7919 };
      let s = createMatch(opts).state;
      const log: Action[] = [];
      let steps = 0;
      while (s.phase !== 'matchEnd' && steps < 4000) {
        steps++;
        const a = randomAction(s, rnd);
        const before = JSON.stringify(s);
        try {
          const r = applyAction(s, a);
          s = r.state;
          log.push(a);
          for (const seat of [0, 1] as Seat[]) {
            const v = viewFor(s, seat);
            const json = JSON.stringify(v);
            for (const secret of opponentSecrets(s, seat)) expect(json.includes(`"${secret}"`), `seat ${seat} sees ${secret}`).toBe(false);
            expect(json).not.toContain('"stock"');
            expect(json).not.toContain('"rng"');
            expect(json).not.toContain('"seed"');
            for (const e of r.events) {
              const red = redactEvent(e, seat);
              const ej = JSON.stringify(red);
              for (const secret of opponentSecrets(s, seat)) expect(ej.includes(`"${secret}"`)).toBe(false);
            }
          }
          assertConservation(s);
        } catch (err) {
          if (!(err instanceof RuleError)) throw err;
          expect(JSON.stringify(s)).toBe(before);
        }
      }
      expect(s.phase, `game ${game} did not finish`).toBe('matchEnd');
      expect(s.scores[s.winner!]).toBeGreaterThanOrEqual(s.target);
      // Replaying the log reproduces the match exactly.
      expect(replay(opts, log)).toEqual(s);
    }
  });

  it('round results always reconcile with the score totals', () => {
    for (let game = 0; game < 40; game++) {
      const rnd = mulberry(1000 + game);
      let s = createMatch({ target: 15, seed: game }).state;
      let guard = 0;
      while (s.phase !== 'matchEnd' && guard++ < 4000) {
        try {
          s = applyAction(s, randomAction(s, rnd)).state;
        } catch (e) {
          if (!(e instanceof RuleError)) throw e;
        }
      }
      const totals = [0, 0];
      for (const r of s.results) {
        if (r.voided) continue;
        if (r.kind === 'tricks') totals[r.winner] += r.points;
        else if (r.ogban!.penalty === 'add') totals[r.ogban!.claimant] += r.ogban!.amount;
        else totals[r.ogban!.offender] -= r.ogban!.amount;
      }
      expect(totals).toEqual(s.scores);
    }
  });
});

describe('action parsing', () => {
  it('takes the seat from the caller, never from the payload', () => {
    expect(parseAction({ type: 'play', card: '6H', seat: 0 }, 1)).toEqual({ type: 'play', seat: 1, card: '6H' });
  });
  it('rejects malformed payloads', () => {
    expect(() => parseAction(null, 0)).toThrow(RuleError);
    expect(() => parseAction({ type: 'play', card: 'AS' }, 0)).toThrow(RuleError);
    expect(() => parseAction({ type: 'dry', cards: ['6H', 7] }, 0)).toThrow(RuleError);
    expect(() => parseAction({ type: 'ogban', penalty: 'double' }, 0)).toThrow(RuleError);
    expect(() => parseAction({ type: 'hack' }, 0)).toThrow(RuleError);
    expect(parseAction({ type: 'next', shuffle: 'yes' }, 0)).toEqual({ type: 'next', seat: 0, shuffle: false });
  });
});

describe('ranks', () => {
  it('maps ids to ranks', () => {
    expect(['6H', '7H', '8H', '9H', 'TH', 'JH', 'QH', 'KH', 'AH'].map(rank)).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14]);
  });
});
