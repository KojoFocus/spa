import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adoptRules, applyAction, createMatch, nextDealer, rank, RULESETS, viewFor, type Action, type Seat } from '../../src/engine';
import { decide, newBotMemory } from '../../src/ai/bot';
import type { RoomView } from '../../src/shared/protocol';
import { eq } from 'drizzle-orm';
import { rooms } from '../../src/server/db/schema';
import { Player, playOut, testServer } from './harness';

type Server = Awaited<ReturnType<typeof testServer>>;
let srv: Server;

beforeAll(async () => {
  srv = await testServer();
});
afterAll(async () => {
  await srv.close();
  await srv.database.close();
});

async function twoPlayers(target = 3) {
  const a = new Player(srv.base, 'Ama');
  const b = new Player(srv.base, 'Kojo');
  await a.guest();
  await b.guest();
  const created = await a.api<{ code: string }>('/rooms', { kind: 'match', target });
  expect(created.status).toBe(201);
  const code = created.data.code;
  expect((await b.api(`/rooms/${code}/join`, { name: 'Kojo' })).status).toBe(200);
  await a.connect();
  await b.connect();
  return { a, b, code };
}

/** Round 1 waits for the randomly chosen dealer: they shuffle and deal. */
async function firstDeal(code: string, players: Player[]) {
  for (const p of players) {
    const t = (await p.view(code)).myTable!;
    if (t.view.phase === 'deal' && t.canDeal) {
      await p.emit('game:act', { code, tableId: t.id, actionId: crypto.randomUUID(), action: { type: 'next', shuffle: true } });
      return;
    }
  }
  throw new Error('Nobody could deal');
}

/** For every simultaneous pair of views, A must never see B's hidden cards (and vice versa). */
function hiddenCardCheck(views: Map<Player, RoomView>) {
  const list = [...views.entries()];
  for (const [p, v] of list) {
    const json = JSON.stringify(v);
    expect(json).not.toMatch(/"(stock|rng|offenses|passwordHash|token)"/);
    const t = v.myTable;
    if (!t) continue;
    const opp = list.find(([q]) => q.id === t.opponentId);
    if (!opp) continue;
    const ot = opp[1].myTable!;
    // Only compare players sitting at the same table (a finished semi-final and a new final use different decks).
    if (!ot || ot.id !== t.id) continue;
    const exposed = ot.view.myDry?.[0];
    for (const card of ot.view.hand) if (card !== exposed && json.includes(`"${card}"`)) { const i = json.indexOf(`"${card}"`); throw new Error(`${p.name} saw ${card}: …${json.slice(Math.max(0, i - 300), i + 40)}…`); }
  }
}

describe('health and accounts', () => {
  it('reports health', async () => {
    const r = await fetch(srv.base + '/api/health');
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ status: 'ok', database: 'pglite' });
  });

  it('creates guests with an httpOnly session cookie', async () => {
    const p = new Player(srv.base, 'Efua');
    const r = await p.guest();
    expect(r.status).toBe(201);
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(r.headers.get('set-cookie')).toMatch(/SameSite=Lax/i);
    const me = await p.api<{ user: { displayName: string; isGuest: boolean } }>('/me');
    expect(me.data.user).toMatchObject({ displayName: 'Efua', isGuest: true });
    expect(JSON.stringify(me.data)).not.toMatch(/password|token/i);
  });

  it('registers, logs in elsewhere, merges guest records and links devices', async () => {
    const phone = new Player(srv.base, 'Yaw');
    await phone.guest();
    expect((await phone.api('/auth/register', { username: 'yaw_k', password: 'short' })).status).toBe(400);
    expect((await phone.api('/auth/register', { username: 'yaw_k', password: 'correct horse' })).status).toBe(200);
    const laptop = new Player(srv.base, 'Yaw laptop');
    await laptop.guest();
    expect((await laptop.api('/auth/login', { username: 'yaw_k', password: 'wrong password' })).status).toBe(401);
    const ok = await laptop.api<{ user: { id: string; username: string } }>('/auth/login', { username: 'YAW_K', password: 'correct horse' });
    expect(ok.status).toBe(200);
    expect(ok.data.user.id).toBe(phone.id);
    const code = await phone.api<{ code: string }>('/auth/link-code', {});
    const tablet = new Player(srv.base, 'Tablet');
    const linked = await tablet.api<{ user: { id: string } }>('/auth/link', { code: code.data.code });
    expect(linked.data.user.id).toBe(phone.id);
    // Codes work once.
    expect((await new Player(srv.base, 'x').api('/auth/link', { code: code.data.code })).status).toBe(400);
    const dup = new Player(srv.base, 'Other');
    await dup.guest();
    expect((await dup.api('/auth/register', { username: 'Yaw_K', password: 'another pass' })).status).toBe(409);
  });
});

describe('private two-player match', () => {
  it('denies access to non-members and non-hosts', async () => {
    const { a, b, code } = await twoPlayers();
    const stranger = new Player(srv.base, 'Stranger');
    await stranger.guest();
    await stranger.connect();
    await expect(stranger.view(code)).rejects.toThrow(/join/i);
    await expect(b.emit('room:start', { code })).rejects.toThrow(/host/i);
    // Room full.
    expect((await stranger.api(`/rooms/${code}/join`, { name: 'S' })).status).toBe(409);
    for (const p of [a, b, stranger]) p.disconnect();
  });

  it('waits for the random first dealer to shuffle and deal', async () => {
    const { a, b, code } = await twoPlayers(3);
    await a.emit('room:start', { code });
    const views = [(await a.view(code)).myTable!, (await b.view(code)).myTable!];
    for (const t of views) {
      expect(t.view.phase).toBe('deal');
      expect(t.view.round).toBe(0);
      expect(t.view.hand).toEqual([]);
    }
    const dealerIdx = views.findIndex((t) => t.seat !== t.view.starter);
    const [dealer, waiter] = dealerIdx === 0 ? [a, b] : [b, a];
    const dv = views[dealerIdx];
    const wv = views[1 - dealerIdx];
    expect(dv).toMatchObject({ canDeal: true, dealWaitingText: null });
    expect(wv).toMatchObject({ canDeal: false });
    expect(wv.dealWaitingText).toMatch(/shuffles first/);
    expect(wv.dealRetryMs).toBeGreaterThan(0);
    const act = (p: Player, action: Record<string, unknown>) => p.emit('game:act', { code, tableId: dv.id, actionId: crypto.randomUUID(), action });
    await expect(act(waiter, { type: 'next', shuffle: true })).rejects.toThrow(/shuffles first/);
    await expect(act(dealer, { type: 'next' })).rejects.toThrow(/shuffle/i);
    // The dealer may shuffle as often as they like, then deals.
    await act(dealer, { type: 'shuffle' });
    await act(dealer, { type: 'next', shuffle: true });
    const after = (await waiter.view(code)).myTable!;
    expect(after.view.round).toBe(1);
    expect(after.view.hand).toHaveLength(5);
    expect(after.view.shuffles).toBe(2);
    // The player who did not deal leads round 1.
    expect(after.view.starter).toBe(after.seat);
    a.disconnect();
    b.disconnect();
  });

  it('lets the other player deal round 1 for an idle dealer after the grace period', async () => {
    const quick = await testServer({ database: srv.database, dealGraceMs: 50 });
    try {
      const a = new Player(quick.base, 'Abena');
      const b = new Player(quick.base, 'Yaw');
      await a.guest();
      await b.guest();
      const code = (await a.api<{ code: string }>('/rooms', { kind: 'match', target: 3 })).data.code;
      await b.api(`/rooms/${code}/join`, { name: 'Yaw' });
      await a.connect();
      await b.connect();
      await a.emit('room:start', { code });
      await new Promise((r) => setTimeout(r, 80));
      const ta = (await a.view(code)).myTable!;
      const waiter = ta.seat === ta.view.starter ? a : b;
      const wt = (await waiter.view(code)).myTable!;
      expect(wt.canDeal).toBe(true);
      await waiter.emit('game:act', { code, tableId: wt.id, actionId: crypto.randomUUID(), action: { type: 'next', shuffle: true } });
      const after = (await waiter.view(code)).myTable!;
      expect(after.view.round).toBe(1);
      // Recorded as the dealer's own deal: the waiting player still leads.
      expect(after.view.starter).toBe(after.seat);
      a.disconnect();
      b.disconnect();
    } finally {
      await quick.close();
    }
  });

  it('plays a full match in real time with hidden cards, validation, idempotency and a single record', async () => {
    const { a, b, code } = await twoPlayers(3);
    await a.emit('room:start', { code });
    await firstDeal(code, [a, b]);
    const va = await a.view(code);
    const vb = await b.view(code);
    expect(va.status).toBe('playing');
    const ta = va.myTable!;
    // Out-of-turn and seat spoofing are rejected.
    const waiting = ta.view.phase === 'play' ? (ta.view.turn === ta.seat ? b : a) : null;
    if (waiting) {
      const wv = waiting === a ? va : vb;
      await expect(
        waiting.emit('game:act', { code, tableId: wv.myTable!.id, actionId: crypto.randomUUID(), action: { type: 'play', card: wv.myTable!.view.hand[0], seat: 1 - wv.myTable!.seat } }),
      ).rejects.toThrow(/not your turn/i);
    }
    // A card the player does not hold is rejected.
    await expect(a.emit('game:act', { code, tableId: ta.id, actionId: crypto.randomUUID(), action: { type: 'play', card: 'AS' } })).rejects.toThrow();
    // Duplicate delivery of the same action id is applied once.
    const mover = ta.view.phase === 'exchange' ? a : ta.view.turn === ta.seat ? a : b;
    const mv = mover === a ? va : vb;
    const action =
      mv.myTable!.view.phase === 'exchange'
        ? mv.myTable!.view.exchange.reason
          ? { type: 'keep' }
          : null
        : { type: 'play', card: mv.myTable!.view.hand[0] };
    if (action) {
      const id = crypto.randomUUID();
      await mover.emit('game:act', { code, tableId: mv.myTable!.id, actionId: id, action });
      const seq1 = (await mover.view(code)).myTable!.view.seq;
      await mover.emit('game:act', { code, tableId: mv.myTable!.id, actionId: id, action });
      expect((await mover.view(code)).myTable!.view.seq).toBe(seq1);
    }
    await playOut(code, [a, b], { check: hiddenCardCheck });
    const end = await a.view(code);
    expect(end.myTable!.view.phase).toBe('matchEnd');
    expect(end.status).toBe('finished');
    // Raw payloads never carried secrets.
    for (const json of [...a.payloads, ...b.payloads]) expect(json).not.toMatch(/"(stock|seed|rng|offenses)"/);
    const ra = await a.api<{ matches: { won: boolean; mode: string; oppName: string }[]; summary: { played: number } }>('/records');
    const rb = await b.api<{ matches: { won: boolean }[]; summary: { played: number } }>('/records');
    expect(ra.data.summary.played).toBe(1);
    expect(rb.data.summary.played).toBe(1);
    expect(ra.data.matches[0]).toMatchObject({ mode: 'friend', oppName: 'Kojo' });
    expect(ra.data.matches[0].won).toBe(!rb.data.matches[0].won);
    const h2h = await a.api<{ played: number; wins: number; losses: number }>(`/records/h2h/${b.id}`);
    expect(h2h.data.played).toBe(1);
    expect(h2h.data.wins + h2h.data.losses).toBe(1);
    // Rematch needs both players.
    await a.emit('game:rematch', { code, tableId: end.myTable!.id });
    expect((await a.view(code)).myTable!.rematch).toEqual({ me: true, opponent: false });
    await b.emit('game:rematch', { code, tableId: end.myTable!.id });
    const again = await a.view(code);
    expect(again.status).toBe('playing');
    expect(again.myTable!.id).not.toBe(end.myTable!.id);
    a.disconnect();
    b.disconnect();
  }, 120_000);

  it('lets the round winner deal once the loser has reviewed the round', async () => {
    const { a, b, code } = await twoPlayers(50);
    await a.emit('room:start', { code });
    await firstDeal(code, [a, b]);
    // Play until the first round ends.
    for (let i = 0; i < 400; i++) {
      const views = [await a.view(code), await b.view(code)];
      if (views[0].myTable!.view.phase === 'roundEnd') break;
      for (const [p, v] of [
        [a, views[0]],
        [b, views[1]],
      ] as const) {
        const t = v.myTable!;
        const d = decide(t.view, 'beginner', p.memory);
        if (d.action) {
          const { seat: _s, ...rest } = d.action;
          void _s;
          await p.emit('game:act', { code, tableId: t.id, actionId: crypto.randomUUID(), action: rest });
          break;
        }
      }
    }
    const va = await a.view(code);
    expect(va.myTable!.view.phase).toBe('roundEnd');
    const result = va.myTable!.view.lastResult!;
    const [winner, loser] = result.winner === va.myTable!.seat ? [a, b] : [b, a];
    const tableId = va.myTable!.id;
    const act = (p: Player, action: Record<string, unknown>) => p.emit('game:act', { code, tableId, actionId: crypto.randomUUID(), action });
    if (result.kind === 'tricks') {
      // The loser reviews first (they may still claim Ogban); the winner waits.
      let wv = (await winner.view(code)).myTable!;
      let lv = (await loser.view(code)).myTable!;
      expect(wv).toMatchObject({ canDeal: false, canReady: false });
      expect(wv.dealWaitingText).toMatch(/reviewing/);
      expect(wv.dealRetryMs).toBeGreaterThan(0);
      expect(lv).toMatchObject({ canDeal: false, canReady: true });
      await expect(act(winner, { type: 'next' })).rejects.toThrow(/reviewing/);
      await expect(act(loser, { type: 'next' })).rejects.toThrow(/deals the next round/);
      await expect(act(winner, { type: 'ready' })).rejects.toThrow(/nothing to confirm/);
      await act(loser, { type: 'ready' });
      wv = (await winner.view(code)).myTable!;
      lv = (await loser.view(code)).myTable!;
      expect(wv.canDeal).toBe(true);
      expect(lv).toMatchObject({ canDeal: false, canReady: false });
      expect(lv.dealWaitingText).toMatch(/deals next/);
    }
    await act(winner, { type: 'next', shuffle: false });
    const next = (await loser.view(code)).myTable!;
    expect(next.view.round).toBe(2);
    // The loser leads the new round.
    expect(next.view.starter).toBe(next.seat);
    a.disconnect();
    b.disconnect();
  }, 60_000);

  it.each([['dryLowCardsOnly', 'cutSevenPlain'], ['cutSevenPlain']])('moves a match stored before a rule existed to it (%s)', async (...missing) => {
    const { a, b, code } = await twoPlayers(30);
    await a.emit('room:start', { code });
    // Make the stored match look as it did before the rule existed.
    const [row] = await srv.database.db.select({ snapshot: rooms.snapshot }).from(rooms).where(eq(rooms.code, code));
    const snap = row.snapshot as { tables: { state: { rules: Record<string, unknown> } }[] };
    for (const t of snap.tables) for (const rule of missing) delete t.state.rules[rule];
    await srv.database.db.update(rooms).set({ snapshot: snap }).where(eq(rooms.code, code));
    const v = (await a.view(code)).myTable!.view;
    expect(v.rules).toMatchObject({ dryLowCardsOnly: true, cutSevenPlain: true });
    a.disconnect();
    b.disconnect();
  });

  it('survives disconnection and a server restart', async () => {
    const { a, b, code } = await twoPlayers(30);
    await a.emit('room:start', { code });
    // A few moves.
    await playOut(code, [a, b], { maxSteps: 6, check: () => undefined }).catch(() => undefined);
    const before = await a.view(code);
    // Opponent drops: A sees them offline.
    b.disconnect();
    await new Promise((r) => setTimeout(r, 150));
    expect((await a.view(code)).myTable!.opponentOnline).toBe(false);
    await b.connect();
    const rejoined = await b.view(code);
    expect(rejoined.myTable!.view.seq).toBe(before.myTable!.view.seq);
    expect((await a.view(code)).myTable!.opponentOnline).toBe(true);
    // Restart the server on the same database: the room resumes exactly.
    a.disconnect();
    b.disconnect();
    await srv.close();
    srv = await testServer({ database: srv.database });
    a.base = b.base = srv.base;
    await a.connect();
    const resumed = await a.view(code);
    expect(resumed.myTable!.view.seq).toBe(before.myTable!.view.seq);
    expect(resumed.myTable!.view.hand).toEqual(before.myTable!.view.hand);
    a.disconnect();
  }, 60_000);
});

/** Resolves with the next pushed view that satisfies `test` (pushes only, not acknowledgements). */
function pushed(p: Player, test: (v: RoomView) => boolean, ms = 5000): Promise<RoomView> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      p.socket!.off('room:state', on);
      reject(new Error(`${p.name} received no matching update`));
    }, ms);
    const on = (v: RoomView) => {
      if (!test(v)) return;
      clearTimeout(timer);
      p.socket!.off('room:state', on);
      resolve(v);
    };
    p.socket!.on('room:state', on);
  });
}

describe('several server instances', () => {
  it('runs one match across two instances that share the database', async () => {
    const other = await testServer({ database: srv.database });
    try {
      const a = new Player(srv.base, 'Esi');
      const b = new Player(other.base, 'Kofi');
      await a.guest();
      await b.guest();
      const code = (await a.api<{ code: string }>('/rooms', { kind: 'match', target: 3 })).data.code;
      // Joining through the other instance.
      expect((await b.api(`/rooms/${code}/join`, { name: 'Kofi' })).status).toBe(200);
      await a.connect();
      await b.connect();
      await b.view(code);
      // Presence is shared: A (instance 1) sees B (instance 2) online.
      const va = await a.view(code);
      expect(va.members.find((m) => m.userId === b.id)!.online).toBe(true);
      // A change made on instance 1 is pushed to a player on instance 2.
      const started = pushed(b, (v) => v.status === 'playing');
      await a.emit('room:start', { code });
      const vb = await started;
      expect(vb.rev).toBeGreaterThan(va.rev);
      await firstDeal(code, [a, b]);
      // The same action delivered to both instances at once is applied once.
      const a2 = new Player(other.base, 'Esi');
      a2.cookie = a.cookie;
      a2.id = a.id;
      await a2.connect();
      const t = (await a.view(code)).myTable!;
      const action = t.view.phase === 'exchange' ? (t.view.exchange.reason ? { type: 'keep' } : null) : t.view.turn === t.seat ? { type: 'play', card: t.view.hand[0] } : null;
      if (action) {
        const actionId = crypto.randomUUID();
        const msg = { code, tableId: t.id, actionId, action };
        await Promise.all([a.emit('game:act', msg), a2.emit('game:act', msg)]);
        const after = (await a.view(code)).myTable!;
        expect(after.view.seq).toBeGreaterThan(t.view.seq);
        expect(after.view.hand.length).toBe(action.type === 'play' ? t.view.hand.length - 1 : t.view.hand.length);
      }
      a2.disconnect();
      await playOut(code, [a, b], { check: hiddenCardCheck });
      expect((await b.view(code)).status).toBe('finished');
      const ra = await a.api<{ summary: { played: number } }>('/records');
      const rb = await b.api<{ summary: { played: number } }>('/records');
      expect(ra.data.summary.played).toBe(1);
      expect(rb.data.summary.played).toBe(1);
      // Leaving is pushed across instances too.
      const gone = pushed(a, (v) => v.members.find((m) => m.userId === b.id)!.online === false);
      b.disconnect();
      await gone;
      a.disconnect();
    } finally {
      await other.close();
    }
  }, 120_000);

  it('rejects unknown and malformed room codes', async () => {
    const p = new Player(srv.base, 'Abena');
    await p.guest();
    await p.connect();
    await expect(p.emit('game:act', { code: 'ZZZZZZ', tableId: 'x', actionId: 'y', action: { type: 'keep' } })).rejects.toThrow(/no game found/i);
    await expect(p.emit('room:watch', { code: '../etc' })).rejects.toThrow(/no game found/i);
    p.disconnect();
  });
});

describe('solo results', () => {
  /** A bot-vs-bot solo log. `highDry`: played under the older rules, with seat 0 drying a card above seven. */
  function soloLog(seed: number, target: number, opening: 'dealt' | 'dealer' = 'dealt', highDry = false) {
    let s = createMatch({ target, seed, opening, rules: highDry ? RULESETS[1] : undefined }).state;
    const actions: Action[] = [];
    let dried = !highDry;
    if (s.phase === 'deal') {
      const a: Action = { type: 'next', seat: (1 - s.starter) as Seat, shuffle: true };
      s = applyAction(s, a).state;
      actions.push(a);
    }
    const mem = [newBotMemory(), newBotMemory()];
    // With `highDry`, the match moves to the sixes-and-sevens dry (version 2) at the round after the high-card dry, as a
    // save in progress did when the rule arrived: from then on the computer plays under it.
    let switchAt = -1;
    while (s.phase !== 'matchEnd') {
      const high = s.hands[0].find((c) => rank(c) > 7);
      if (!dried && s.phase === 'play' && s.trick.cards.every((c) => c === null) && !s.dry[0] && high) {
        const a: Action = { type: 'dry', seat: 0, cards: [high] };
        s = applyAction(s, a).state;
        actions.push(a);
        dried = true;
        if (highDry) switchAt = 0;
        continue;
      }
      let acted = false;
      for (const seat of [0, 1] as Seat[]) {
        const d = decide(viewFor(s, seat), 'beginner', mem[seat]);
        if (d.action) {
          s = applyAction(s, d.action).state;
          actions.push(d.action);
          acted = true;
          break;
        }
      }
      if (!acted) {
        const a: Action = { type: 'next', seat: nextDealer(s.lastResult!), shuffle: s.stock.length < 10 };
        if (switchAt === 0) {
          switchAt = actions.length;
          s = adoptRules(s, RULESETS[2]);
        }
        s = applyAction(s, a).state;
        actions.push(a);
      }
    }
    return { state: s, actions, switchAt };
  }

  it('verifies the log by replay, stores it once and rejects tampering', async () => {
    const p = new Player(srv.base, 'Solo');
    await p.guest();
    const { state, actions } = soloLog(99, 5);
    const body = { id: crypto.randomUUID(), seed: 99, target: 5, difficulty: 'expert', actions, opponentName: 'Yaa', startedAt: Date.now() - 60_000, finishedAt: Date.now() };
    expect((await p.api('/solo/results', body)).status).toBe(201);
    expect((await p.api('/solo/results', body)).status).toBe(200); // idempotent
    const rec = await p.api<{ matches: { myScore: number; oppScore: number; mode: string; difficulty: string }[]; summary: { played: number } }>('/records?mode=computer');
    expect(rec.data.summary.played).toBe(1);
    expect(rec.data.matches[0]).toMatchObject({ mode: 'computer', difficulty: 'expert', myScore: state.scores[0], oppScore: state.scores[1] });
    // A forged log (cards the player never held) fails verification.
    const forged = { ...body, id: crypto.randomUUID(), actions: actions.map((a) => (a.type === 'play' ? { ...a, card: '6H' } : a)) };
    expect((await p.api('/solo/results', forged)).status).toBe(422);
    // An unfinished log is rejected.
    expect((await p.api('/solo/results', { ...body, id: crypto.randomUUID(), actions: actions.slice(0, 5) })).status).toBe(422);
    // Filters and export.
    expect((await p.api<{ matches: unknown[] }>('/records?mode=friend')).data.matches).toHaveLength(0);
    expect((await p.api<{ matches: unknown[] }>('/records?opponent=bot:expert')).data.matches).toHaveLength(1);
    const csv = await fetch(srv.base + '/api/records/export?format=csv', { headers: { cookie: p.cookie } });
    const text = await csv.text();
    expect(text.split('\n')[0]).toMatch(/^date,mode,difficulty,opponent,result/);
    expect(text).toContain('computer,expert,Yaa');
  });

  it('verifies a match that opened with the dealer shuffling', async () => {
    const p = new Player(srv.base, 'Solo');
    await p.guest();
    const { actions } = soloLog(7, 3, 'dealer');
    const body = { id: crypto.randomUUID(), seed: 7, target: 3, difficulty: 'beginner', opening: 'dealer', actions, opponentName: 'Yaa', startedAt: Date.now() - 60_000, finishedAt: Date.now() };
    // Replayed with the wrong opening, the log does not fit.
    expect((await p.api('/solo/results', { ...body, opening: undefined })).status).toBe(422);
    expect((await p.api('/solo/results', body)).status).toBe(201);
  });

  it('checks dries against the rules the save was played under', async () => {
    const p = new Player(srv.base, 'Solo');
    await p.guest();
    const { actions, switchAt } = soloLog(11, 3, 'dealer', true);
    expect(actions.some((a) => a.type === 'dry' && rank(a.cards[0]) > 7)).toBe(true);
    const body = { id: crypto.randomUUID(), seed: 11, target: 3, difficulty: 'beginner', opening: 'dealer', actions, opponentName: 'Ama', startedAt: Date.now() - 60_000, finishedAt: Date.now() };
    // Under the sixes-and-sevens rule the high-card dry is refused.
    expect((await p.api('/solo/results', { ...body, ruleset: 2 })).status).toBe(422);
    // A save from before the rule (no ruleset) still verifies.
    expect((await p.api('/solo/results', body)).status).toBe(201);
    // Logs played under the current rules verify with the marker.
    const fresh = soloLog(12, 3, 'dealer');
    expect((await p.api('/solo/results', { ...body, id: crypto.randomUUID(), seed: 12, actions: fresh.actions, ruleset: 3 })).status).toBe(201);
    // A match that moved to the sixes-and-sevens rule partway verifies when the high-card dry came before the switch...
    const dryAt = actions.findIndex((a) => a.type === 'dry' && rank(a.cards[0]) > 7);
    const nextRound = actions.findIndex((a, i) => i > dryAt && a.type === 'next');
    expect(nextRound).toBeGreaterThan(dryAt);
    expect(switchAt).toBe(nextRound);
    expect((await p.api('/solo/results', { ...body, id: crypto.randomUUID(), ruleset: 2, rulesFrom: nextRound })).status).toBe(201);
    // ...and not when it came after.
    expect((await p.api('/solo/results', { ...body, id: crypto.randomUUID(), ruleset: 2, rulesFrom: dryAt })).status).toBe(422);
    // The full history says the same, and a history that makes no sense is refused.
    const history = (rulesLog: unknown) => p.api('/solo/results', { ...body, id: crypto.randomUUID(), ruleset: 3, rulesLog });
    expect((await history([{ from: 0, ruleset: 1 }, { from: nextRound, ruleset: 2 }, { from: actions.length, ruleset: 3 }])).status).toBe(201);
    expect((await history([{ from: 0, ruleset: 1 }, { from: dryAt, ruleset: 2 }])).status).toBe(422);
    expect((await history([{ from: 0, ruleset: 2 }, { from: 5, ruleset: 1 }])).status).toBe(422);
    expect((await history([{ from: 3, ruleset: 1 }])).status).toBe(422);
    expect((await history('nonsense')).status).toBe(422);
  });
});

describe('team matches', () => {
  it('runs a 2v2 with parallel tables, live standings and one team record', async () => {
    const ps = ['A1', 'B1', 'A2', 'B2'].map((n) => new Player(srv.base, n));
    for (const p of ps) await p.guest();
    const code = (await ps[0].api<{ code: string }>('/rooms', { kind: 'team', teamSize: 2, target: 3, format: 'wins' })).data.code;
    for (const p of ps.slice(1)) expect((await p.api(`/rooms/${code}/join`, { name: p.name })).status).toBe(200);
    for (const p of ps) await p.connect();
    let v = await ps[0].view(code);
    expect(v.members.map((m) => m.team)).toEqual(['A', 'B', 'A', 'B']);
    // A fifth player cannot join a full team match.
    const extra = new Player(srv.base, 'X');
    await extra.guest();
    expect((await extra.api(`/rooms/${code}/join`, { name: 'X' })).status).toBe(409);
    await ps[0].emit('room:start', { code });
    v = await ps[0].view(code);
    expect(v.tables).toHaveLength(2);
    expect(v.team!.mySide).toBe('A');
    await playOut(code, ps, { check: hiddenCardCheck });
    v = await ps[1].view(code);
    expect(v.status).toBe('finished');
    const st = v.team!.standings;
    expect(st.decided).toBe(true);
    expect(st.A.tables + st.B.tables).toBe(2);
    const opts = await ps[0].api<{ teams: { winner: string; tables: { A: number; B: number } }[] }>('/records/options');
    expect(opts.data.teams).toHaveLength(1);
    expect(opts.data.teams[0].tables.A + opts.data.teams[0].tables.B).toBe(2);
    const rec = await ps[0].api<{ summary: { played: number }; matches: { mode: string }[] }>('/records?mode=team');
    expect(rec.data.summary.played).toBe(1);
    // Flushing again does not double count.
    expect((await ps[0].api<{ teams: unknown[] }>('/records/options')).data.teams).toHaveLength(1);
    for (const p of ps) p.disconnect();
  }, 180_000);
});

describe('tournaments', () => {
  it('runs a knockout with a bye through to a champion and saves the history', async () => {
    const ps = ['P1', 'P2', 'P3'].map((n) => new Player(srv.base, n));
    for (const p of ps) await p.guest();
    const code = (await ps[0].api<{ code: string }>('/rooms', { kind: 'tournament', entrants: 'individual', capacity: 4, target: 3, seeding: 'registration' })).data
      .code;
    for (const p of ps.slice(1)) await p.api(`/rooms/${code}/join`, { name: p.name });
    for (const p of ps) await p.connect();
    await ps[0].emit('room:start', { code });
    let v = await ps[0].view(code);
    expect(v.tour!.bracket.size).toBe(4);
    expect(v.tour!.bracket.matches.filter((m) => m.bye)).toHaveLength(1);
    // Seed 1 (P1) has the bye and waits for the final.
    expect(v.myTable).toBeNull();
    await playOut(code, ps, { check: hiddenCardCheck });
    // The final is created automatically once the semi-final ends.
    await playOut(code, ps, { check: hiddenCardCheck });
    v = await ps[0].view(code);
    expect(v.status).toBe('finished');
    expect(v.tour!.champion).toBeTruthy();
    const champ = ps.find((p) => p.id === v.tour!.champion)!;
    const tours = await champ.api<{ tournaments: { finish: string; champion: string }[] }>('/records/options');
    expect(tours.data.tournaments[0].finish).toBe('champion');
    for (const p of ps) p.disconnect();
  }, 180_000);

  it('runs a team knockout: entries form teams, each tie is a team match', async () => {
    const ps = ['T1', 'T2', 'T3', 'T4'].map((n) => new Player(srv.base, n));
    for (const p of ps) await p.guest();
    const code = (await ps[0].api<{ code: string }>('/rooms', { kind: 'tournament', entrants: 'team', teamSize: 2, capacity: 2, target: 3 })).data.code;
    for (const p of ps.slice(1)) expect((await p.api(`/rooms/${code}/join`, { name: p.name })).status).toBe(200);
    for (const p of ps) await p.connect();
    let v = await ps[0].view(code);
    const entries = new Set(v.members.map((m) => m.entry));
    expect(entries.size).toBe(2);
    // A third team does not fit a two-team bracket.
    await expect(ps[3].emit('room:entry', { code, entry: 'Third team' })).rejects.toThrow(/no room/i);
    await ps[0].emit('room:start', { code });
    v = await ps[0].view(code);
    expect(v.tables).toHaveLength(2);
    await playOut(code, ps, { check: hiddenCardCheck });
    v = await ps[0].view(code);
    expect(v.status).toBe('finished');
    expect(entries.has(v.tour!.champion)).toBe(true);
    const rec = await ps[0].api<{ tournaments: { finish: string }[]; teams: unknown[] }>('/records/options');
    expect(rec.data.tournaments).toHaveLength(1);
    expect(['champion', 'final']).toContain(rec.data.tournaments[0].finish);
    expect(rec.data.teams).toHaveLength(1);
    for (const p of ps) p.disconnect();
  }, 180_000);

  it('lets the host award a walkover for an absent entrant', async () => {
    const ps = ['H', 'Q', 'R', 'S'].map((n) => new Player(srv.base, n));
    for (const p of ps) await p.guest();
    const code = (await ps[0].api<{ code: string }>('/rooms', { kind: 'tournament', capacity: 4, target: 3, seeding: 'registration' })).data.code;
    for (const p of ps.slice(1)) await p.api(`/rooms/${code}/join`, { name: p.name });
    for (const p of ps) await p.connect();
    await ps[0].emit('room:start', { code });
    const v = await ps[0].view(code);
    const m = v.tour!.bracket.matches.find((x) => x.status === 'playing' && x.a !== ps[0].id && x.b !== ps[0].id)!;
    await expect(ps[1].emit('tour:walkover', { code, matchId: m.id, winner: m.a })).rejects.toThrow(/host/i);
    await ps[0].emit('tour:walkover', { code, matchId: m.id, winner: m.a });
    const after = await ps[0].view(code);
    const decided = after.tour!.bracket.matches.find((x) => x.id === m.id)!;
    expect(decided).toMatchObject({ status: 'done', winner: m.a, walkover: true });
    for (const p of ps) p.disconnect();
  }, 60_000);
});
