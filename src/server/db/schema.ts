import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    username: text('username'),
    passwordHash: text('password_hash'),
    displayName: text('display_name').notNull(),
    isGuest: boolean('is_guest').notNull().default(true),
    preferences: jsonb('preferences').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: ts('created_at').notNull().defaultNow(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_username_lower').on(sql`lower(${t.username})`)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(), // sha256 of the cookie token
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: ts('created_at').notNull().defaultNow(),
    expiresAt: ts('expires_at').notNull(),
    userAgent: text('user_agent'),
  },
  (t) => [index('sessions_user').on(t.userId)],
);

export const linkCodes = pgTable('link_codes', {
  codeHash: text('code_hash').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
});

/** Live rooms. `snapshot` holds secret server state (engine states, decks) and is never sent to clients. */
export const rooms = pgTable(
  'rooms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull(),
    hostId: uuid('host_id').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('rooms_code').on(t.code), index('rooms_status').on(t.status)],
);

/**
 * Who is watching a room, per socket. Server instances share it, so presence is correct whichever instance a
 * player's connection reaches. Rows are refreshed by the client's periodic watch and count as online while fresh.
 */
export const roomPresence = pgTable(
  'room_presence',
  {
    socketId: text('socket_id').notNull(),
    code: text('code').notNull(),
    userId: uuid('user_id').notNull(),
    seenAt: ts('seen_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.socketId, t.code] }), index('room_presence_code').on(t.code), index('room_presence_seen').on(t.seenAt)],
);

export const matches = pgTable(
  'matches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Idempotency key: the same result is never stored twice. */
    sourceKey: text('source_key').notNull(),
    mode: text('mode').notNull(), // computer | friend | team | tournament
    difficulty: text('difficulty'),
    target: integer('target').notNull(),
    rounds: integer('rounds').notNull(),
    startedAt: ts('started_at').notNull(),
    endedAt: ts('ended_at').notNull(),
    durationMs: integer('duration_ms').notNull(),
    forfeit: boolean('forfeit').notNull().default(false),
    winnerSeat: integer('winner_seat').notNull(),
    roomCode: text('room_code'),
    teamMatchId: uuid('team_match_id'),
    tournamentId: uuid('tournament_id'),
    tournamentRound: integer('tournament_round'),
    verified: boolean('verified').notNull().default(true),
  },
  (t) => [uniqueIndex('matches_source').on(t.sourceKey), index('matches_ended').on(t.endedAt), index('matches_tournament').on(t.tournamentId)],
);

export const matchPlayers = pgTable(
  'match_players',
  {
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    seat: integer('seat').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    displayName: text('display_name').notNull(),
    isBot: boolean('is_bot').notNull().default(false),
    team: text('team'),
    score: integer('score').notNull(),
    won: boolean('won').notNull(),
    roundsWon: integer('rounds_won').notNull().default(0),
    driesDeclared: integer('dries_declared').notNull().default(0),
    driesWon: integer('dries_won').notNull().default(0),
    ogbanCommitted: integer('ogban_committed').notNull().default(0),
    ogbanCaught: integer('ogban_caught').notNull().default(0),
    ogbanConceded: integer('ogban_conceded').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.matchId, t.seat] }), index('match_players_user').on(t.userId)],
);

/** Structured game events for later analysis. Full detail: stored server-side only. */
export const matchEvents = pgTable(
  'match_events',
  {
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    type: text('type').notNull(),
    payload: jsonb('payload').notNull(),
  },
  (t) => [primaryKey({ columns: [t.matchId, t.seq] })],
);

export const teamMatches = pgTable(
  'team_matches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceKey: text('source_key').notNull(),
    roomCode: text('room_code'),
    tournamentId: uuid('tournament_id'),
    tournamentRound: integer('tournament_round'),
    teamSize: integer('team_size').notNull(),
    format: text('format').notNull(),
    teamAName: text('team_a_name').notNull(),
    teamBName: text('team_b_name').notNull(),
    winner: text('winner').notNull(), // A | B | draw
    tablesA: integer('tables_a').notNull(),
    tablesB: integer('tables_b').notNull(),
    pointsA: integer('points_a').notNull(),
    pointsB: integer('points_b').notNull(),
    completedAt: ts('completed_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('team_matches_source').on(t.sourceKey)],
);

export const teamMatchMembers = pgTable(
  'team_match_members',
  {
    teamMatchId: uuid('team_match_id')
      .notNull()
      .references(() => teamMatches.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    displayName: text('display_name').notNull(),
    team: text('team').notNull(),
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.teamMatchId, t.team, t.position] }), index('team_match_members_user').on(t.userId)],
);

export const tournaments = pgTable(
  'tournaments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceKey: text('source_key').notNull(),
    roomCode: text('room_code').notNull(),
    name: text('name').notNull(),
    entrants: text('entrants').notNull(), // individual | team
    teamSize: integer('team_size'),
    size: integer('size').notNull(),
    target: integer('target').notNull(),
    championName: text('champion_name').notNull(),
    bracket: jsonb('bracket').notNull(),
    startedAt: ts('started_at').notNull(),
    completedAt: ts('completed_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('tournaments_source').on(t.sourceKey)],
);

export const tournamentEntries = pgTable(
  'tournament_entries',
  {
    tournamentId: uuid('tournament_id')
      .notNull()
      .references(() => tournaments.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    displayName: text('display_name').notNull(),
    entryName: text('entry_name').notNull(),
    seed: integer('seed').notNull(),
    /** champion | final | semi | quarter | round-of-16 */
    finish: text('finish').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tournamentId, t.entryName, t.displayName] }), index('tournament_entries_user').on(t.userId)],
);
