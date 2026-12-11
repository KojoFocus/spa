import { describe, expect, it } from 'vitest';
import { champion, finish, finishFor, generateBracket, nextPow2, roundName, seedEntrants, seedPositions, type BracketEntry } from '../../src/server/rooms/bracket';
import { pairTables, teamStandings } from '../../src/server/rooms/teams';

const entries = (n: number): BracketEntry[] => Array.from({ length: n }, (_, i) => ({ key: `e${i + 1}`, name: `E${i + 1}`, seed: i + 1 }));

describe('bracket generation', () => {
  it('supports 2, 4, 8 and 16 entrants with the right number of rounds', () => {
    for (const [n, rounds] of [
      [2, 1],
      [4, 2],
      [8, 3],
      [16, 4],
    ] as const) {
      const b = generateBracket(entries(n));
      expect(b.size).toBe(n);
      expect(b.rounds).toBe(rounds);
      expect(b.matches.filter((m) => m.round === 1)).toHaveLength(n / 2);
      expect(b.matches.filter((m) => m.round === 1).every((m) => m.status === 'ready')).toBe(true);
    }
  });

  it('uses standard seeding so the top two seeds can only meet in the final', () => {
    expect(seedPositions(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    const b = generateBracket(entries(8));
    const r1 = b.matches.filter((m) => m.round === 1);
    expect([r1[0].a, r1[0].b]).toEqual(['e1', 'e8']);
    expect(r1.slice(0, 2).flatMap((m) => [m.a, m.b])).toContain('e1');
    expect(r1.slice(2).flatMap((m) => [m.a, m.b])).toContain('e2');
  });

  it('gives byes to top seeds and advances them automatically', () => {
    const b = generateBracket(entries(5));
    expect(b.size).toBe(8);
    const byes = b.matches.filter((m) => m.bye);
    expect(byes).toHaveLength(3);
    for (const m of byes) expect(['e1', 'e2', 'e3']).toContain(m.winner);
    const r2 = b.matches.filter((m) => m.round === 2);
    // e1's quarter-final opponent slot is filled by the bye; e4 v e5 is the only real first-round match.
    const ready = b.matches.filter((m) => m.status === 'ready');
    expect(ready.map((m) => [m.a, m.b].sort().join())).toContain('e4,e5');
    expect(r2.some((m) => m.status === 'ready' && [m.a, m.b].includes('e2') && [m.a, m.b].includes('e3'))).toBe(true);
  });

  it('advances winners through semi-finals and the final to a champion', () => {
    const b = generateBracket(entries(4));
    const [s1, s2] = b.matches.filter((m) => m.round === 1);
    expect(finish(b, s1.id, s1.a!, [20, 12])).toEqual([]);
    const ready = finish(b, s2.id, s2.b!, [9, 20]);
    expect(ready).toHaveLength(1);
    const final = ready[0];
    expect(final.status).toBe('ready');
    expect([final.a, final.b]).toEqual([s1.a, s2.b]);
    finish(b, final.id, final.b!, [15, 20]);
    expect(champion(b)).toBe(s2.b);
    expect(finishFor(b, s2.b!)).toBe('champion');
    expect(finishFor(b, s1.a!)).toBe('final');
    expect(finishFor(b, s1.b!)).toBe('semi');
    expect(roundName(1, 2)).toBe('Semi-finals');
    expect(roundName(2, 2)).toBe('Final');
    expect(roundName(1, 4)).toBe('Round of 16');
  });

  it('ignores a repeated finish (no double advancement) and rejects outsiders', () => {
    const b = generateBracket(entries(4));
    const m = b.matches[0];
    finish(b, m.id, m.a!, null);
    expect(finish(b, m.id, m.b!, null)).toEqual([]);
    expect(m.winner).toBe(m.a);
    expect(() => finish(b, b.matches[1].id, 'e99', null)).toThrow();
  });

  it('seeds by registration, record or at random', () => {
    const list = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
    expect(seedEntrants(list, 'registration', Math.random).map((e) => e.key)).toEqual(['a', 'b', 'c']);
    expect(seedEntrants(list, 'record', Math.random, new Map([['c', 0.9], ['a', 0.5], ['b', 0.1]])).map((e) => e.key)).toEqual(['c', 'a', 'b']);
    expect(seedEntrants(list, 'random', () => 0.99).map((e) => e.seed)).toEqual([1, 2, 3]);
    expect(nextPow2(9)).toBe(16);
  });
});

describe('team standings', () => {
  const t = (a: number, b: number, finished = true) => ({ scores: [a, b] as [number, number], finished, winner: finished ? (a > b ? 'A' : 'B') : null }) as const;

  it('decides by tables won, then points, in the wins format', () => {
    const s = teamStandings([t(20, 10), t(5, 20), t(20, 19)], 'wins');
    expect(s.A.tables).toBe(2);
    expect(s.B.tables).toBe(1);
    expect(s.winner).toBe('A');
    const tie = teamStandings([t(20, 10), t(18, 20)], 'wins');
    expect(tie.winner).toBe('A'); // 38 v 30 points
  });

  it('decides by points, then tables, in the points format', () => {
    const s = teamStandings([t(20, 0), t(2, 20), t(3, 20)], 'points');
    expect(s.A.points).toBe(25);
    expect(s.B.points).toBe(40);
    expect(s.winner).toBe('B');
  });

  it('declares a draw when everything is level', () => {
    expect(teamStandings([t(20, 10), t(10, 20)], 'wins').winner).toBe('draw');
  });

  it('is undecided until every table finishes and counts each table once', () => {
    const s = teamStandings([t(20, 10), t(3, 4, false)], 'wins');
    expect(s.decided).toBe(false);
    expect(s.winner).toBeNull();
    expect(s.finished).toBe(1);
    expect(s.A.tables + s.B.tables).toBe(1);
  });

  it('pairs team members in order', () => {
    expect(pairTables(['a1', 'a2', 'a3'], ['b1', 'b2', 'b3'])).toEqual([
      ['a1', 'b1'],
      ['a2', 'b2'],
      ['a3', 'b3'],
    ]);
    expect(() => pairTables(['a'], ['b', 'c'])).toThrow();
  });
});
