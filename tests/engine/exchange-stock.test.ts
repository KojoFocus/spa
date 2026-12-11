import { describe, expect, it } from 'vitest';
import { applyAction, exchangeReason, nextDealer, viewFor, type CardId, type MatchState, type Seat } from '../../src/engine';
import { assertConservation, nextRound, run, setup } from '../helpers';

const lowHand: CardId[] = ['6S', '7H', '8C', '9D', '9S'];
const sameSuit: CardId[] = ['6H', '8H', 'TH', 'QH', 'AH'];
const normal: CardId[] = ['AC', 'KD', 'QS', 'JC', 'TD'];

describe('exchange eligibility', () => {
  it('detects No Ten and Same Suit (same suit takes precedence)', () => {
    expect(exchangeReason(lowHand)).toBe('noTen');
    expect(exchangeReason(sameSuit)).toBe('sameSuit');
    expect(exchangeReason(['6H', '7H', '8H', '9H', '6S'])).toBe('noTen');
    expect(exchangeReason(['6H', '7H', '8H', '9H', 'TH'])).toBe('sameSuit');
    expect(exchangeReason(normal)).toBeNull();
  });

  it('enters the exchange phase only for qualifying hands', () => {
    const s = setup({ hands: [lowHand, normal], starter: 0, autoKeep: false });
    expect(s.phase).toBe('exchange');
    expect(s.exchange.ready).toEqual([false, true]);
    const v = viewFor(s, 0);
    expect(v.exchange.reason).toBe('noTen');
    expect(v.exchange.selector).toBe('self');
    expect(viewFor(s, 1).exchange.reason).toBeNull();
  });
});

describe('No Ten exchange', () => {
  it('replaces the two chosen cards with the top two stock cards', () => {
    const s = setup({ hands: [lowHand, normal], starter: 0, autoKeep: false, stockHead: ['KH', 'QH'] });
    const r = applyAction(s, { type: 'exchange', seat: 0, cards: ['6S', '7H'] });
    expect(r.state.hands[0].sort()).toEqual(['8C', '9D', '9S', 'KH', 'QH'].sort());
    expect(r.state.stock).toHaveLength(s.stock.length - 2);
    expect(r.state.discard.map((d) => d.card)).toEqual(['6S', '7H']);
    // The hand no longer qualifies, so play begins.
    expect(r.state.phase).toBe('play');
    assertConservation(r.state);
    // The opponent learns only that an exchange happened.
    const ev = r.events.find((e) => e.type === 'exchanged')!;
    expect(ev).toMatchObject({ removed: ['6S', '7H'], added: ['KH', 'QH'] });
  });

  it('may be repeated while the hand still qualifies, and the player may keep', () => {
    let s = setup({ hands: [lowHand, normal], starter: 0, autoKeep: false, stockHead: ['8H', '6D', 'KH', 'QH'] });
    s = applyAction(s, { type: 'exchange', seat: 0, cards: ['6S', '7H'] }).state;
    expect(s.phase).toBe('exchange');
    expect(exchangeReason(s.hands[0])).toBe('noTen');
    s = applyAction(s, { type: 'exchange', seat: 0, cards: ['8H', '6D'] }).state;
    expect(s.phase).toBe('play');
    expect(s.exchange.counts[0]).toBe(2);
    const k = setup({ hands: [lowHand, normal], starter: 0, autoKeep: false });
    expect(applyAction(k, { type: 'keep', seat: 0 }).state.phase).toBe('play');
  });

  it('requires two distinct cards from the hand', () => {
    const s = setup({ hands: [lowHand, normal], starter: 0, autoKeep: false });
    expect(() => applyAction(s, { type: 'exchange', seat: 0, cards: ['6S'] })).toThrow(/exactly two/i);
    expect(() => applyAction(s, { type: 'exchange', seat: 0, cards: ['6S', '6S'] })).toThrow(/exactly two/i);
    expect(() => applyAction(s, { type: 'exchange', seat: 0, cards: ['6S', 'AC'] })).toThrow(/exactly two/i);
    expect(() => applyAction(s, { type: 'exchange', seat: 1, cards: ['AC', 'KD'] })).toThrow();
  });

  it('lets the player who did not deal pick, and supports the other selection rules', () => {
    // Seat 1 dealt (seat 0 leads), so seat 0 picks its own two cards.
    expect(viewFor(setup({ hands: [lowHand, normal], starter: 0, autoKeep: false }), 0).exchange.selector).toBe('self');
    // Seat 0 dealt, so seat 1 picks two of seat 0's cards, unseen.
    const dealt = setup({ hands: [lowHand, normal], starter: 1, autoKeep: false });
    expect(viewFor(dealt, 0).exchange.selector).toBe('opponent');
    expect(() => applyAction(dealt, { type: 'exchange', seat: 0, cards: ['6S', '7H'] })).toThrow(/opponent chooses/i);
    const r = run(dealt, [
      { type: 'requestBlind', seat: 0 },
      { type: 'pickBlind', seat: 1, positions: [0, 1] },
    ]);
    expect(r.events).toContainEqual(expect.objectContaining({ type: 'exchanged', seat: 0, chooser: 1, reason: 'noTen' }));
    assertConservation(r.state);
    // Alternatives: the requester always picks, or the opponent always picks.
    expect(viewFor(setup({ hands: [lowHand, normal], starter: 1, autoKeep: false, rules: { noTenSelector: 'self' } }), 0).exchange.selector).toBe('self');
    const opp = setup({ hands: [lowHand, normal], starter: 0, autoKeep: false, rules: { noTenSelector: 'opponent' } });
    expect(viewFor(opp, 0).exchange.selector).toBe('opponent');
    expect(() => applyAction(opp, { type: 'exchange', seat: 0, cards: ['6S', '7H'] })).toThrow(/opponent chooses/i);
  });

  it('is unavailable when fewer than two cards remain in the stock', () => {
    const s = setup({ hands: [lowHand, normal], starter: 0, autoKeep: false });
    const drained: MatchState = { ...structuredClone(s), stock: s.stock.slice(0, 1) };
    expect(() => applyAction(drained, { type: 'exchange', seat: 0, cards: ['6S', '7H'] })).toThrow(/stock/i);
  });
});

describe('Same Suit (blind) exchange', () => {
  it('lets the opponent choose two cards without seeing them', () => {
    let s = setup({ hands: [sameSuit, normal], starter: 1, autoKeep: false, stockHead: ['6C', '7D'] });
    expect(viewFor(s, 0).exchange).toMatchObject({ reason: 'sameSuit', selector: 'opponent' });
    expect(() => applyAction(s, { type: 'exchange', seat: 0, cards: ['6H', '8H'] })).toThrow(/opponent chooses/i);
    s = applyAction(s, { type: 'requestBlind', seat: 0 }).state;
    const chooserView = viewFor(s, 1);
    expect(chooserView.exchange.chooseFor).toEqual({ count: 5, reason: 'sameSuit' });
    // The chooser never receives the requester's cards.
    for (const c of sameSuit) expect(JSON.stringify(chooserView)).not.toContain(c);
    expect(viewFor(s, 0).exchange.awaitingOpponent).toBe(true);
    const r = applyAction(s, { type: 'pickBlind', seat: 1, positions: [0, 3] });
    expect(r.state.hands[0]).toHaveLength(5);
    expect(r.state.hands[0]).toEqual(expect.arrayContaining(['6C', '7D']));
    expect(r.state.phase).toBe('play');
    const ev = r.events.find((e) => e.type === 'exchanged');
    expect(ev).toMatchObject({ seat: 0, chooser: 1, reason: 'sameSuit' });
    assertConservation(r.state);
  });

  it('rejects picks from the wrong player or invalid positions', () => {
    let s = setup({ hands: [sameSuit, normal], starter: 1, autoKeep: false });
    s = applyAction(s, { type: 'requestBlind', seat: 0 }).state;
    expect(() => applyAction(s, { type: 'pickBlind', seat: 0, positions: [0, 1] })).toThrow(/no exchange/i);
    expect(() => applyAction(s, { type: 'pickBlind', seat: 1, positions: [0, 0] })).toThrow(/exactly two/i);
    expect(() => applyAction(s, { type: 'pickBlind', seat: 1, positions: [0, 9] })).toThrow(/exactly two/i);
  });
});

describe('stock, exhaustion and reshuffling', () => {
  function playRoundQuickly(s: MatchState): MatchState {
    if (s.phase === 'exchange') for (const seat of [0, 1] as Seat[]) if (!s.exchange.ready[seat]) s = applyAction(s, { type: 'keep', seat }).state;
    while (s.phase === 'play') s = applyAction(s, { type: 'play', seat: s.turn, card: s.hands[s.turn][0] }).state;
    return s;
  }

  it('never reappears an exchanged or played card before a shuffle', () => {
    let s = setup({ hands: [lowHand, normal], starter: 0, autoKeep: false });
    s = applyAction(s, { type: 'exchange', seat: 0, cards: ['6S', '7H'] }).state;
    const seen = new Set<CardId>(['6S', '7H']);
    for (let i = 0; i < 2; i++) {
      s = playRoundQuickly(s);
      for (const t of s.tricks) t.cards.forEach((c) => seen.add(c));
      s = nextRound(s);
      for (const c of s.hands.flat()) expect(seen.has(c)).toBe(false);
      assertConservation(s);
    }
  });

  it('requires a shuffle when fewer than 10 cards remain, and never shuffles silently', () => {
    let s = setup({ hands: [normal, ['6C', '7C', '8D', 'KH', 'QC']], starter: 0 });
    let rounds = 1;
    while (true) {
      s = playRoundQuickly(s);
      if (s.stock.length < 10) break;
      s = nextRound(s);
      rounds++;
    }
    expect(rounds).toBe(3); // 35 cards: 3 rounds of 10, 5 left.
    expect(viewFor(s, 0).needsShuffle).toBe(true);
    expect(() => applyAction(s, { type: 'next', seat: nextDealer(s.lastResult!) })).toThrow(/shuffle/i);
    const shuffled = nextRound(s, true);
    expect(shuffled.shuffles).toBe(2);
    expect(shuffled.discard).toEqual([]);
    expect(shuffled.stock.length + shuffled.hands.flat().length).toBe(35);
  });

  it('allows a voluntary shuffle between rounds that clears the played-card area', () => {
    let s = setup({ hands: [normal, ['6C', '7C', '8D', 'KH', 'QC']], starter: 0 });
    s = playRoundQuickly(s);
    s = nextRound(s);
    s = playRoundQuickly(s);
    expect(viewFor(s, 0).earlierPlayed).toHaveLength(10);
    const r = applyAction(s, { type: 'shuffle', seat: nextDealer(s.lastResult!) });
    expect(r.state.discard).toEqual([]);
    expect(r.state.stock).toHaveLength(35);
    expect(viewFor(r.state, 0).earlierPlayed).toHaveLength(0);
    expect(() => applyAction(setup({ hands: [normal, lowHand], starter: 0 }), { type: 'shuffle', seat: 0 })).toThrow(/finish the round/i);
  });

  it('shows earlier rounds as played cards (face down in the UI) until the shuffle', () => {
    let s = setup({ hands: [normal, ['6C', '7C', '8D', 'KH', 'QC']], starter: 0 });
    s = playRoundQuickly(s);
    s = nextRound(s);
    const v = viewFor(s, 0);
    expect(v.earlierPlayed.sort()).toEqual([...normal, '6C', '7C', '8D', 'KH', 'QC'].sort());
    expect(v.tricks).toEqual([]);
  });
});
