import { eq, inArray, sql } from 'drizzle-orm';
import { randomInt, randomUUID } from 'node:crypto';
import {
  applyAction,
  createMatch,
  nextDealer,
  normaliseTarget,
  other,
  parseAction,
  redactEvent,
  RuleError,
  viewFor,
  type GameEvent,
  type Seat,
} from '../../engine';
import type { DB } from '../db/client';
import { matchPlayers, rooms } from '../db/schema';
import { recordMatch, recordTeamMatch, recordTournament, type MatchMode } from '../records';
import { champion, finish, finishFor, findMatch, generateBracket, seedEntrants } from './bracket';
import { pairTables, teamStandings, type TeamSide } from './teams';
import type { Member, MemberView, Room, RoomKind, RoomSettings, RoomView, TableRt, TeamState, TourEntry } from './types';

export class RoomError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
const MAX_ACTION_IDS = 300;

export interface ManagerOptions {
  db: DB;
  dealGraceMs: number;
  now?: () => number;
  log?: (msg: string, err?: unknown) => void;
}

export interface CreateRoomInput {
  kind: RoomKind;
  target?: unknown;
  teamSize?: unknown;
  format?: unknown;
  entrants?: unknown;
  capacity?: unknown;
  seeding?: unknown;
  name?: unknown;
}

export class RoomManager {
  private rooms = new Map<string, Room>();
  private loading = new Map<string, Promise<Room | null>>();
  private presence = new Map<string, Map<string, number>>();
  private dirty = new Set<string>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private flushing: Promise<void> | null = null;
  /** Called after any change. The socket layer broadcasts personalised views. */
  onChange: (room: Room) => void = () => undefined;
  private now: () => number;
  private log: (msg: string, err?: unknown) => void;

  constructor(private opts: ManagerOptions) {
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? ((m, e) => console.error(m, e));
  }

  // ---------------------------------------------------------------- lifecycle

  async create(host: { id: string; name: string }, input: CreateRoomInput): Promise<Room> {
    const kind: RoomKind = input.kind === 'team' || input.kind === 'tournament' ? input.kind : 'match';
    const teamSize = [2, 3, 4].includes(Number(input.teamSize)) ? Number(input.teamSize) : 2;
    const capacity = [2, 4, 8, 16].includes(Number(input.capacity)) ? Number(input.capacity) : 4;
    const settings: RoomSettings = {
      target: normaliseTarget(input.target, 20),
      teamSize,
      format: input.format === 'points' ? 'points' : 'wins',
      entrants: input.entrants === 'team' ? 'team' : 'individual',
      capacity,
      seeding: input.seeding === 'registration' || input.seeding === 'record' ? input.seeding : 'random',
      name: typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 40) : `${host.name}'s tournament`,
    };
    for (let attempt = 0; attempt < 20; attempt++) {
      const code = newCode();
      if (this.rooms.has(code)) continue;
      const exists = await this.opts.db.select({ id: rooms.id }).from(rooms).where(eq(rooms.code, code)).limit(1);
      if (exists.length) continue;
      const t = this.now();
      const room: Room = {
        v: 1,
        id: randomUUID(),
        code,
        kind,
        status: 'lobby',
        hostId: host.id,
        settings,
        members: [],
        tables: [],
        team: null,
        tour: null,
        createdAt: t,
        updatedAt: t,
      };
      this.addMember(room, host.id, host.name);
      this.rooms.set(code, room);
      await this.persist(room);
      return room;
    }
    throw new RoomError('noCode', 'Could not create a room. Please try again.', 503);
  }

  async get(code: string): Promise<Room | null> {
    const c = code.toUpperCase();
    if (!/^[A-Z0-9]{4,8}$/.test(c)) return null;
    const mem = this.rooms.get(c);
    if (mem) return mem;
    let p = this.loading.get(c);
    if (!p) {
      p = (async () => {
        const rows = await this.opts.db.select().from(rooms).where(eq(rooms.code, c)).limit(1);
        if (!rows.length || rows[0].status === 'closed') return null;
        const room = rows[0].snapshot as Room;
        if (room.v !== 1) return null;
        this.rooms.set(c, room);
        return room;
      })().finally(() => this.loading.delete(c));
      this.loading.set(c, p);
    }
    return p;
  }

  async require(code: string): Promise<Room> {
    const r = await this.get(code);
    if (!r) throw new RoomError('roomNotFound', 'No game found with that code.', 404);
    return r;
  }

  capacity(room: Room): number {
    if (room.kind === 'match') return 2;
    if (room.kind === 'team') return room.settings.teamSize * 2;
    return room.settings.entrants === 'team' ? room.settings.capacity * room.settings.teamSize : room.settings.capacity;
  }

  isMember(room: Room, userId: string) {
    return room.members.some((m) => m.userId === userId);
  }

  join(room: Room, user: { id: string; name: string }): Room {
    const existing = room.members.find((m) => m.userId === user.id);
    if (existing) {
      if (existing.name !== user.name) {
        existing.name = user.name;
        for (const t of room.tables) t.names = t.seats.map((id) => this.nameOf(room, id)) as [string, string];
        this.touch(room);
      }
      return room;
    }
    if (room.status !== 'lobby') throw new RoomError('started', 'This game has already started.', 409);
    if (room.members.length >= this.capacity(room)) throw new RoomError('full', 'This game is full.', 409);
    this.addMember(room, user.id, user.name);
    this.touch(room);
    return room;
  }

  private addMember(room: Room, userId: string, name: string) {
    const m: Member = { userId, name, team: null, entry: null, joinedAt: this.now() };
    if (room.kind === 'team') {
      const a = room.members.filter((x) => x.team === 'A').length;
      const b = room.members.filter((x) => x.team === 'B').length;
      m.team = a <= b && a < room.settings.teamSize ? 'A' : b < room.settings.teamSize ? 'B' : 'A';
    }
    if (room.kind === 'tournament' && room.settings.entrants === 'team') {
      const counts = this.entryCounts(room);
      const open = [...counts.entries()].find(([, n]) => n < room.settings.teamSize);
      m.entry = open ? open[0] : this.freshEntryName(room, name);
    }
    room.members.push(m);
  }

  private entryCounts(room: Room): Map<string, number> {
    const counts = new Map<string, number>();
    for (const x of room.members) if (x.entry) counts.set(x.entry, (counts.get(x.entry) ?? 0) + 1);
    return counts;
  }

  private freshEntryName(room: Room, name: string): string {
    const used = new Set(room.members.map((m) => m.entry));
    let candidate = `Team ${name}`.slice(0, 30);
    let i = 2;
    while (used.has(candidate)) candidate = `Team ${name} ${i++}`.slice(0, 30);
    return candidate;
  }

  leave(room: Room, userId: string) {
    if (room.status !== 'lobby') return;
    room.members = room.members.filter((m) => m.userId !== userId);
    if (!room.members.length) room.status = 'closed';
    else if (room.hostId === userId) room.hostId = room.members[0].userId;
    this.touch(room);
  }

  kick(room: Room, actorId: string, targetId: string) {
    this.requireHost(room, actorId);
    if (room.status !== 'lobby') throw new RoomError('started', 'Players can only be removed before the start.');
    if (targetId === actorId) throw new RoomError('self', 'You cannot remove yourself.');
    room.members = room.members.filter((m) => m.userId !== targetId);
    this.touch(room);
  }

  setTeam(room: Room, actorId: string, targetId: string, team: TeamSide) {
    if (room.kind !== 'team') throw new RoomError('notTeam', 'Not a team match.');
    if (room.status !== 'lobby') throw new RoomError('started', 'Teams are fixed once the match starts.');
    if (actorId !== targetId) this.requireHost(room, actorId);
    if (team !== 'A' && team !== 'B') throw new RoomError('badTeam', 'Choose Team A or Team B.');
    const m = room.members.find((x) => x.userId === targetId);
    if (!m) throw new RoomError('notMember', 'Player not found.');
    if (m.team !== team && room.members.filter((x) => x.team === team).length >= room.settings.teamSize)
      throw new RoomError('teamFull', 'That team is full.');
    m.team = team;
    this.touch(room);
  }

  setEntry(room: Room, userId: string, entry: unknown) {
    if (room.kind !== 'tournament' || room.settings.entrants !== 'team') throw new RoomError('notTeam', 'Not a team tournament.');
    if (room.status !== 'lobby') throw new RoomError('started', 'Teams are fixed once the tournament starts.');
    const name = typeof entry === 'string' ? entry.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 30) : '';
    if (!name) throw new RoomError('badEntry', 'Enter a team name.');
    const m = room.members.find((x) => x.userId === userId);
    if (!m) throw new RoomError('notMember', 'Join first.');
    const count = room.members.filter((x) => x.entry === name && x.userId !== userId).length;
    if (count >= room.settings.teamSize) throw new RoomError('teamFull', 'That team is full.');
    const entries = new Set(room.members.filter((x) => x.userId !== userId).map((x) => x.entry));
    if (!entries.has(name) && entries.size >= room.settings.capacity) throw new RoomError('bracketFull', 'The bracket has no room for another team.');
    m.entry = name;
    this.touch(room);
  }

  private requireHost(room: Room, userId: string) {
    if (room.hostId !== userId) throw new RoomError('notHost', 'Only the host can do that.', 403);
  }

  // ---------------------------------------------------------------- start

  startProblem(room: Room): string | null {
    const s = room.settings;
    if (room.status !== 'lobby') return 'Already started';
    if (room.kind === 'match') return room.members.length === 2 ? null : 'Waiting for your opponent';
    if (room.kind === 'team') {
      const a = room.members.filter((m) => m.team === 'A').length;
      const b = room.members.filter((m) => m.team === 'B').length;
      return a === s.teamSize && b === s.teamSize ? null : `Each team needs ${s.teamSize} players`;
    }
    if (s.entrants === 'individual') return room.members.length >= 2 ? null : 'At least two players are needed';
    const counts = this.entryCounts(room);
    if (counts.size < 2) return 'At least two teams are needed';
    for (const [name, n] of counts) if (n !== s.teamSize) return `${name} needs ${s.teamSize} players`;
    return null;
  }

  async start(room: Room, actorId: string) {
    this.requireHost(room, actorId);
    const problem = this.startProblem(room);
    if (problem) throw new RoomError('notReady', problem);
    if (room.kind === 'match') {
      const [a, b] = room.members;
      room.tables = [this.newTable(room, [a.userId, b.userId], 'Table 1', null, null)];
    } else if (room.kind === 'team') {
      const A = room.members.filter((m) => m.team === 'A').map((m) => m.userId);
      const B = room.members.filter((m) => m.team === 'B').map((m) => m.userId);
      const team = this.newTeam(room, A, B, { A: `Team ${this.nameOf(room, A[0])}`, B: `Team ${this.nameOf(room, B[0])}` }, null);
      room.team = team;
    } else {
      await this.startTournament(room);
    }
    room.status = 'playing';
    this.touch(room);
  }

  private newTable(room: Room, seats: [string, string], label: string, bracketMatch: string | null, teamId: string | null): TableRt {
    const seed = randomInt(0, 2 ** 32 - 1);
    const { state, events } = createMatch({ target: room.settings.target, seed });
    const t: TableRt = {
      id: randomUUID(),
      label,
      seats,
      names: seats.map((id) => this.nameOf(room, id)) as [string, string],
      state,
      events,
      actionIds: [],
      startedAt: this.now(),
      roundEndedAt: null,
      recorded: false,
      rematch: [],
      bracketMatch,
      teamId,
      lastBatch: { seq: state.seq, events },
    };
    room.tables.push(t);
    return t;
  }

  private newTeam(room: Room, A: string[], B: string[], names: { A: string; B: string }, bracketMatch: string | null): TeamState {
    const team: TeamState = { id: randomUUID(), names, members: { A, B }, tableIds: [], result: null, recorded: false, bracketMatch };
    pairTables(A, B).forEach(([a, b], i) => {
      const t = this.newTable(room, [a, b], `Table ${i + 1}`, bracketMatch, team.id);
      team.tableIds.push(t.id);
    });
    return team;
  }

  private async startTournament(room: Room) {
    const s = room.settings;
    let entries: { key: string; name: string; userIds: string[] }[];
    if (s.entrants === 'individual') entries = room.members.map((m) => ({ key: m.userId, name: m.name, userIds: [m.userId] }));
    else {
      const map = new Map<string, string[]>();
      for (const m of room.members) if (m.entry) map.set(m.entry, [...(map.get(m.entry) ?? []), m.userId]);
      entries = [...map.entries()].map(([name, userIds]) => ({ key: name, name, userIds }));
    }
    if (entries.length > s.capacity) throw new RoomError('tooMany', `This bracket holds ${s.capacity}.`);
    let ratings = new Map<string, number>();
    if (s.seeding === 'record') ratings = await this.ratings(entries);
    const seeded: TourEntry[] = seedEntrants(entries, s.seeding, () => randomInt(0, 1_000_000) / 1_000_000, ratings);
    const bracket = generateBracket(seeded);
    room.tour = { id: randomUUID(), startedAt: this.now(), bracket, entries: seeded, teams: {}, champion: null, recorded: false };
    for (const m of bracket.matches) if (m.status === 'ready') this.spawnBracketMatch(room, m.id);
    this.checkChampion(room);
  }

  private async ratings(entries: { key: string; userIds: string[] }[]): Promise<Map<string, number>> {
    const ids = entries.flatMap((e) => e.userIds);
    const rows = await this.opts.db
      .select({
        userId: matchPlayers.userId,
        played: sql<number>`count(*)::int`,
        won: sql<number>`sum(case when ${matchPlayers.won} then 1 else 0 end)::int`,
      })
      .from(matchPlayers)
      .where(inArray(matchPlayers.userId, ids))
      .groupBy(matchPlayers.userId);
    const rate = new Map(rows.map((r) => [r.userId!, (r.won + 1) / (r.played + 2)]));
    return new Map(entries.map((e) => [e.key, e.userIds.reduce((a, id) => a + (rate.get(id) ?? 0.5), 0) / e.userIds.length]));
  }

  private spawnBracketMatch(room: Room, matchId: string) {
    const tour = room.tour!;
    const m = findMatch(tour.bracket, matchId)!;
    const a = tour.entries.find((e) => e.key === m.a)!;
    const b = tour.entries.find((e) => e.key === m.b)!;
    m.status = 'playing';
    if (room.settings.entrants === 'individual') this.newTable(room, [a.userIds[0], b.userIds[0]], m.id, m.id, null);
    else tour.teams[m.id] = this.newTeam(room, a.userIds, b.userIds, { A: a.name, B: b.name }, m.id);
  }

  // ---------------------------------------------------------------- play

  act(room: Room, userId: string, input: { tableId?: unknown; actionId?: unknown; action?: unknown }) {
    const table = this.tableFor(room, userId, input.tableId);
    const seat = table.seats.indexOf(userId) as Seat;
    const actionId = typeof input.actionId === 'string' && input.actionId.length <= 64 ? input.actionId : null;
    if (!actionId) throw new RoomError('badAction', 'Invalid action.');
    if (table.actionIds.includes(actionId)) return; // duplicate delivery: already applied
    const s = table.state;
    if ((input.action as { type?: unknown } | null)?.type === 'ready') {
      if (!this.dealPermission(table, seat).canReady) throw new RoomError('notNow', 'There is nothing to confirm.');
      table.readyAt = this.now();
      table.actionIds.push(actionId);
      this.touch(room);
      return;
    }
    let action;
    try {
      action = parseAction(input.action, seat);
    } catch (e) {
      throw new RoomError('badAction', (e as Error).message);
    }
    if ((action.type === 'next' || action.type === 'shuffle') && s.phase === 'roundEnd' && s.lastResult) {
      const p = this.dealPermission(table, seat);
      if (!p.allowed) throw new RoomError('notDealer', p.waiting ?? `${table.names[nextDealer(s.lastResult)]} deals the next round.`);
      // Dealing for an idle winner: the engine records it as the winner's deal.
      if (p.onBehalf) action = { ...action, seat: nextDealer(s.lastResult) };
    }
    let result;
    try {
      result = applyAction(s, action);
    } catch (e) {
      if (e instanceof RuleError) throw new RoomError(e.code, e.message);
      throw e;
    }
    table.state = result.state;
    table.events.push(...result.events);
    table.lastBatch = { seq: result.state.seq, events: result.events };
    table.actionIds.push(actionId);
    if (table.actionIds.length > MAX_ACTION_IDS) table.actionIds.splice(0, table.actionIds.length - MAX_ACTION_IDS);
    if (result.state.phase === 'roundEnd' && (s.phase !== 'roundEnd' || result.events.some((e) => e.type === 'roundEnded'))) {
      table.roundEndedAt = this.now();
      table.readyAt = null;
    }
    if (result.state.phase === 'matchEnd' && s.phase !== 'matchEnd') this.tableFinished(room, table);
    this.touch(room);
  }

  /**
   * Who may close a round review. The round winner shuffles and deals, once the loser has reviewed the round (they may
   * still claim Ogban) or the grace period has passed. A loser who has reviewed may deal for an idle winner after the
   * grace period. Either player may finish a deciding round: the loser at once, the winner after the grace period.
   */
  private dealPermission(t: TableRt, seat: Seat): { allowed: boolean; onBehalf: boolean; canReady: boolean; waiting: string | null; retryMs: number | null } {
    const s = t.state;
    const r = s.lastResult;
    if (s.phase !== 'roundEnd' || !r) return { allowed: true, onBehalf: false, canReady: false, waiting: null, retryMs: null };
    const grace = this.opts.dealGraceMs;
    const now = this.now();
    const sinceEnd = now - (t.roundEndedAt ?? 0);
    const dealer = nextDealer(r);
    const loser = other(dealer);
    if (r.decided) {
      const allowed = seat === loser || sinceEnd >= grace;
      return { allowed, onBehalf: false, canReady: false, waiting: allowed ? null : `${t.names[loser]} is reviewing…`, retryMs: allowed ? null : grace - sinceEnd };
    }
    const readyAt = t.readyAt ?? null;
    if (seat === dealer) {
      // An Ogban result cannot be claimed again, so there is nothing for the loser to review.
      const reviewing = r.kind === 'tricks' && readyAt === null && sinceEnd < grace;
      return {
        allowed: !reviewing,
        onBehalf: false,
        canReady: false,
        waiting: reviewing ? `${t.names[loser]} is reviewing…` : null,
        retryMs: reviewing ? grace - sinceEnd : null,
      };
    }
    const canReady = r.kind === 'tricks' && readyAt === null;
    const idleFrom = r.kind === 'tricks' ? readyAt : (t.roundEndedAt ?? 0);
    const allowed = idleFrom !== null && now - idleFrom >= grace;
    return {
      allowed,
      onBehalf: allowed,
      canReady,
      waiting: allowed || canReady ? null : `${t.names[dealer]} deals next…`,
      retryMs: allowed || idleFrom === null ? null : grace - (now - idleFrom),
    };
  }

  private tableFor(room: Room, userId: string, tableId: unknown): TableRt {
    const t = room.tables.find((x) => x.id === tableId && x.seats.includes(userId));
    if (!t) throw new RoomError('notAtTable', 'You are not playing at this table.', 403);
    return t;
  }

  /** Current table for a user: the newest one they sit at. */
  myTable(room: Room, userId: string): TableRt | null {
    for (let i = room.tables.length - 1; i >= 0; i--) if (room.tables[i].seats.includes(userId)) return room.tables[i];
    return null;
  }

  private tableFinished(room: Room, table: TableRt) {
    if (room.kind === 'match') {
      room.status = 'finished';
      return;
    }
    if (table.teamId) {
      const team = room.team?.id === table.teamId ? room.team : Object.values(room.tour?.teams ?? {}).find((t) => t.id === table.teamId);
      if (!team) return;
      const standings = this.standings(room, team);
      if (!standings.decided) return;
      team.result = standings;
      if (room.kind === 'team') {
        room.status = 'finished';
        return;
      }
      // Team tournament: a drawn tie goes to the higher seed.
      const m = findMatch(room.tour!.bracket, team.bracketMatch!)!;
      let side: TeamSide;
      if (standings.winner === 'A' || standings.winner === 'B') side = standings.winner;
      else side = this.seedOf(room, m.a!) <= this.seedOf(room, m.b!) ? 'A' : 'B';
      this.advance(room, m.id, side === 'A' ? m.a! : m.b!, [standings.A.tables, standings.B.tables]);
      return;
    }
    if (room.kind === 'tournament' && table.bracketMatch) {
      const winnerUser = table.seats[table.state.winner!];
      const tour = room.tour!;
      const entry = tour.entries.find((e) => e.userIds.includes(winnerUser))!;
      this.advance(room, table.bracketMatch, entry.key, [table.state.scores[0], table.state.scores[1]]);
    }
  }

  private seedOf(room: Room, key: string) {
    return room.tour!.entries.find((e) => e.key === key)?.seed ?? 99;
  }

  private advance(room: Room, matchId: string, winnerKey: string, score: [number, number] | null, walkover = false) {
    const tour = room.tour!;
    const ready = finish(tour.bracket, matchId, winnerKey, score, walkover);
    for (const m of ready) this.spawnBracketMatch(room, m.id);
    this.checkChampion(room);
  }

  private checkChampion(room: Room) {
    const tour = room.tour!;
    const c = champion(tour.bracket);
    if (c && !tour.champion) {
      tour.champion = c;
      room.status = 'finished';
    }
  }

  standings(room: Room, team: TeamState) {
    const tables = team.tableIds.map((id) => room.tables.find((t) => t.id === id)!).filter(Boolean);
    return teamStandings(
      tables.map((t) => ({
        scores: [t.state.scores[0], t.state.scores[1]],
        finished: t.state.phase === 'matchEnd',
        winner: t.state.winner === null ? null : t.state.winner === 0 ? 'A' : 'B',
      })),
      room.settings.format,
    );
  }

  rematch(room: Room, userId: string, tableId: unknown) {
    if (room.kind !== 'match') throw new RoomError('noRematch', 'Rematches are for private matches.');
    const t = this.tableFor(room, userId, tableId);
    if (t.state.phase !== 'matchEnd') throw new RoomError('notOver', 'The match is still going.');
    if (room.tables[room.tables.length - 1] !== t) throw new RoomError('stale', 'A rematch has already started.');
    if (!t.rematch.includes(userId)) t.rematch.push(userId);
    if (t.seats.every((id) => t.rematch.includes(id))) {
      // Alternate seats so the first starter's odds stay even across rematches.
      this.newTable(room, [t.seats[1], t.seats[0]], `Table ${room.tables.length + 1}`, null, null);
      room.status = 'playing';
    }
    this.touch(room);
  }

  /** Host decides a stalled bracket match (absent or disconnected entrant). */
  walkover(room: Room, actorId: string, matchId: unknown, winnerKey: unknown) {
    this.requireHost(room, actorId);
    const tour = room.tour;
    if (!tour || room.status !== 'playing') throw new RoomError('noTournament', 'No tournament in progress.');
    const m = typeof matchId === 'string' ? findMatch(tour.bracket, matchId) : undefined;
    if (!m || (m.status !== 'playing' && m.status !== 'ready')) throw new RoomError('badMatch', 'That match cannot be decided now.');
    if (winnerKey !== m.a && winnerKey !== m.b) throw new RoomError('badWinner', 'Choose one of the two entrants.');
    // Unfinished tables of that match are abandoned without a result.
    room.tables = room.tables.filter((t) => t.bracketMatch !== m.id || t.state.phase === 'matchEnd');
    delete tour.teams[m.id];
    this.advance(room, m.id, winnerKey as string, null, true);
    this.touch(room);
  }

  /** Host awards a team or tournament table when a player has left (they must be offline). */
  award(room: Room, actorId: string, tableId: unknown, winnerSeat: unknown) {
    this.requireHost(room, actorId);
    if (room.kind === 'match') throw new RoomError('noAward', 'Not available for private matches.');
    const t = room.tables.find((x) => x.id === tableId);
    if (!t || t.state.phase === 'matchEnd') throw new RoomError('badTable', 'That table cannot be awarded.');
    if (winnerSeat !== 0 && winnerSeat !== 1) throw new RoomError('badWinner', 'Choose the winner.');
    const loser = (1 - winnerSeat) as Seat;
    if (this.online(room.code, t.seats[loser])) throw new RoomError('stillHere', `${t.names[loser]} is still connected.`);
    const r = applyAction(t.state, { type: 'resign', seat: loser });
    t.state = r.state;
    t.events.push(...r.events);
    t.lastBatch = { seq: r.state.seq, events: r.events };
    this.tableFinished(room, t);
    this.touch(room);
  }

  // ---------------------------------------------------------------- presence

  setPresence(code: string, userId: string, delta: number) {
    let m = this.presence.get(code);
    if (!m) this.presence.set(code, (m = new Map()));
    const n = Math.max(0, (m.get(userId) ?? 0) + delta);
    if (n) m.set(userId, n);
    else m.delete(userId);
    const room = this.rooms.get(code);
    if (room) this.onChange(room);
  }

  online(code: string, userId: string) {
    return (this.presence.get(code)?.get(userId) ?? 0) > 0;
  }

  private nameOf(room: Room, userId: string) {
    return room.members.find((m) => m.userId === userId)?.name ?? 'Player';
  }

  // ---------------------------------------------------------------- views

  view(room: Room, userId: string): RoomView {
    const members: MemberView[] = room.members.map((m) => ({
      userId: m.userId,
      name: m.name,
      team: m.team,
      entry: m.entry,
      online: this.online(room.code, m.userId),
      isHost: m.userId === room.hostId,
    }));
    const t = this.myTable(room, userId);
    let myTable: RoomView['myTable'] = null;
    if (t) {
      const seat = t.seats.indexOf(userId) as Seat;
      const opp = (1 - seat) as Seat;
      const s = t.state;
      const deal = this.dealPermission(t, seat);
      const isLatest = room.tables[room.tables.length - 1] === t;
      myTable = {
        id: t.id,
        seat,
        names: [t.names[seat], t.names[opp]],
        opponentId: t.seats[opp],
        opponentOnline: this.online(room.code, t.seats[opp]),
        view: viewFor(s, seat),
        events: { seq: t.lastBatch.seq, list: t.lastBatch.events.map((e) => redactEvent(e, seat)).filter((e): e is GameEvent => !!e) },
        canDeal: deal.allowed,
        canReady: deal.canReady,
        dealWaitingText: deal.waiting,
        dealRetryMs: deal.retryMs,
        rematch: { me: t.rematch.includes(userId), opponent: t.rematch.includes(t.seats[opp]) },
        canRematch: room.kind === 'match' && isLatest && s.phase === 'matchEnd',
      };
    }
    const tables = room.tables.map((x) => ({
      id: x.id,
      label: x.label,
      names: x.names,
      seats: x.seats,
      scores: x.state.scores.slice(),
      target: x.state.target,
      phase: x.state.phase,
      round: x.state.round,
      winner: x.state.winner,
      bracketMatch: x.bracketMatch,
    }));
    const me = room.members.find((m) => m.userId === userId);
    const problem = room.status === 'lobby' ? this.startProblem(room) : null;
    return {
      code: room.code,
      kind: room.kind,
      status: room.status,
      me: userId,
      hostId: room.hostId,
      settings: room.settings,
      members,
      tables,
      myTable,
      team: room.team
        ? {
            names: room.team.names,
            members: room.team.members,
            standings: this.standings(room, room.team),
            mySide: room.team.members.A.includes(userId) ? 'A' : room.team.members.B.includes(userId) ? 'B' : null,
          }
        : null,
      tour: room.tour
        ? {
            bracket: room.tour.bracket,
            entries: room.tour.entries,
            champion: room.tour.champion,
            myEntry: room.tour.entries.find((e) => e.userIds.includes(userId))?.key ?? me?.entry ?? null,
            teams: Object.fromEntries(Object.entries(room.tour.teams).map(([k, tm]) => [k, { names: tm.names, standings: this.standings(room, tm) }])),
          }
        : null,
      capacity: this.capacity(room),
      canStart: room.hostId === userId && !problem,
      startHint: problem,
    };
  }

  // ---------------------------------------------------------------- persistence and records

  touch(room: Room) {
    room.updatedAt = this.now();
    this.dirty.add(room.code);
    if (!this.flushTimer) this.flushTimer = setTimeout(() => void this.flush(), 250);
    this.onChange(room);
  }

  async flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.flushing) await this.flushing;
    this.flushing = (async () => {
      const codes = [...this.dirty];
      this.dirty.clear();
      for (const code of codes) {
        const room = this.rooms.get(code);
        if (!room) continue;
        try {
          await this.persist(room);
          await this.recordResults(room);
        } catch (e) {
          this.dirty.add(code);
          this.log(`Failed to persist room ${code}`, e);
        }
      }
    })();
    await this.flushing;
    this.flushing = null;
    if (this.dirty.size && !this.flushTimer) this.flushTimer = setTimeout(() => void this.flush(), 5000);
  }

  private async persist(room: Room) {
    const snapshot = structuredClone(room) as unknown as Record<string, unknown>;
    await this.opts.db
      .insert(rooms)
      .values({ id: room.id, code: room.code, kind: room.kind, status: room.status, hostId: room.hostId, snapshot, updatedAt: new Date(room.updatedAt) })
      .onConflictDoUpdate({ target: rooms.code, set: { status: room.status, hostId: room.hostId, snapshot, updatedAt: new Date(room.updatedAt) } });
  }

  private async recordResults(room: Room) {
    const db = this.opts.db;
    const mode: MatchMode = room.kind === 'match' ? 'friend' : room.kind === 'team' ? 'team' : 'tournament';
    let changed = false;
    for (const t of room.tables) {
      if (t.recorded || t.state.phase !== 'matchEnd') continue;
      const bm = t.bracketMatch && room.tour ? findMatch(room.tour.bracket, t.bracketMatch) : null;
      const teamOf = (id: string): TeamSide | null => {
        const team = t.teamId ? (room.team?.id === t.teamId ? room.team : room.tour?.teams[t.bracketMatch ?? '']) : null;
        return team ? (team.members.A.includes(id) ? 'A' : 'B') : null;
      };
      await recordMatch(db, {
        sourceKey: `room:${room.id}:table:${t.id}`,
        mode,
        state: t.state,
        players: [0, 1].map((i) => ({ userId: t.seats[i], name: t.names[i], isBot: false, team: teamOf(t.seats[i]) })) as never,
        startedAt: new Date(t.startedAt),
        endedAt: new Date(this.now()),
        roomCode: room.code,
        teamMatchId: t.teamId,
        tournamentId: room.tour?.id ?? null,
        tournamentRound: bm?.round ?? null,
        events: t.events,
      });
      t.recorded = true;
      changed = true;
    }
    const teams = [room.team, ...Object.values(room.tour?.teams ?? {})].filter((x): x is TeamState => !!x);
    for (const team of teams) {
      if (team.recorded || !team.result) continue;
      const bm = team.bracketMatch && room.tour ? findMatch(room.tour.bracket, team.bracketMatch) : null;
      await recordTeamMatch(db, {
        id: team.id,
        sourceKey: `team:${team.id}`,
        roomCode: room.code,
        tournamentId: room.tour?.id ?? null,
        tournamentRound: bm?.round ?? null,
        teamSize: team.members.A.length,
        format: room.settings.format,
        names: team.names,
        winner: team.result.winner ?? 'draw',
        tables: { A: team.result.A.tables, B: team.result.B.tables },
        points: { A: team.result.A.points, B: team.result.B.points },
        members: (['A', 'B'] as const).flatMap((side) =>
          team.members[side].map((id, position) => ({ userId: id, name: this.nameOf(room, id), team: side, position })),
        ),
      });
      team.recorded = true;
      changed = true;
    }
    const tour = room.tour;
    if (tour && tour.champion && !tour.recorded) {
      const championEntry = tour.entries.find((e) => e.key === tour.champion)!;
      await recordTournament(db, {
        id: tour.id,
        sourceKey: `tour:${tour.id}`,
        roomCode: room.code,
        name: room.settings.name,
        entrants: room.settings.entrants,
        teamSize: room.settings.entrants === 'team' ? room.settings.teamSize : null,
        size: tour.bracket.size,
        target: room.settings.target,
        championName: championEntry.name,
        bracket: tour.bracket,
        startedAt: new Date(tour.startedAt),
        entries: tour.entries.flatMap((e) =>
          e.userIds.map((id) => ({ userId: id, displayName: this.nameOf(room, id), entryName: e.name, seed: e.seed, finish: finishFor(tour.bracket, e.key) })),
        ),
      });
      tour.recorded = true;
      changed = true;
    }
    if (changed) await this.persist(room);
  }

  /** Drops idle rooms from memory (they stay in the database and reload on demand). */
  sweep(maxIdleMs = 6 * 3600_000) {
    const t = this.now();
    for (const [code, room] of this.rooms) {
      const anyone = [...(this.presence.get(code)?.values() ?? [])].some((n) => n > 0);
      if (!anyone && !this.dirty.has(code) && t - room.updatedAt > maxIdleMs) this.rooms.delete(code);
    }
  }

  async close() {
    await this.flush();
  }
}
