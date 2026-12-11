import type { GameEvent, MatchState } from '../../engine/types';
import type { PlayerView } from '../../engine/view';
import type { Bracket } from './bracket';
import type { TeamFormat, TeamSide, TeamStandings } from './teams';

export type RoomKind = 'match' | 'team' | 'tournament';
export type RoomStatus = 'lobby' | 'playing' | 'finished' | 'closed';

export interface RoomSettings {
  target: number;
  teamSize: number;
  format: TeamFormat;
  entrants: 'individual' | 'team';
  capacity: number;
  seeding: 'random' | 'registration' | 'record';
  name: string;
}

export interface Member {
  userId: string;
  name: string;
  team: TeamSide | null;
  /** Tournament team name (team tournaments). */
  entry: string | null;
  joinedAt: number;
}

export interface TableRt {
  id: string;
  label: string;
  seats: [string, string];
  names: [string, string];
  state: MatchState;
  /** Full event log (server only, stored with the match record). */
  events: GameEvent[];
  actionIds: string[];
  startedAt: number;
  roundEndedAt: number | null;
  /** When the round's loser finished reviewing it. Absent in snapshots from before this field existed. */
  readyAt?: number | null;
  recorded: boolean;
  rematch: string[];
  bracketMatch: string | null;
  teamId: string | null;
  lastBatch: { seq: number; events: GameEvent[] };
}

export interface TeamState {
  id: string;
  names: { A: string; B: string };
  /** User ids in table order. */
  members: { A: string[]; B: string[] };
  tableIds: string[];
  result: TeamStandings | null;
  recorded: boolean;
  bracketMatch: string | null;
}

export interface TourEntry {
  key: string;
  name: string;
  userIds: string[];
  seed: number;
}

export interface TourState {
  id: string;
  startedAt: number;
  bracket: Bracket;
  entries: TourEntry[];
  teams: Record<string, TeamState>;
  champion: string | null;
  recorded: boolean;
}

export interface Room {
  v: 1;
  id: string;
  code: string;
  kind: RoomKind;
  status: RoomStatus;
  hostId: string;
  settings: RoomSettings;
  members: Member[];
  tables: TableRt[];
  team: TeamState | null;
  tour: TourState | null;
  createdAt: number;
  updatedAt: number;
  /** Incremented by every committed change. Clients ignore views older than the one they have. */
  rev?: number;
}

// ------------------------------------------------------------------ views sent to clients

export interface MemberView {
  userId: string;
  name: string;
  team: TeamSide | null;
  entry: string | null;
  online: boolean;
  isHost: boolean;
}

export interface TableSummary {
  id: string;
  label: string;
  names: [string, string];
  seats: [string, string];
  scores: number[];
  target: number;
  phase: MatchState['phase'];
  round: number;
  winner: 0 | 1 | null;
  bracketMatch: string | null;
}

export interface MyTableView {
  id: string;
  seat: 0 | 1;
  names: [string, string];
  opponentId: string;
  opponentOnline: boolean;
  view: PlayerView;
  events: { seq: number; list: GameEvent[] };
  /** Whether this player may deal (or finish the match) now. */
  canDeal: boolean;
  /** The round's loser confirms their review, so the winner may deal. */
  canReady: boolean;
  dealWaitingText: string | null;
  /** Milliseconds until `canDeal` may change without a game action; the client re-checks then. */
  dealRetryMs: number | null;
  rematch: { me: boolean; opponent: boolean };
  canRematch: boolean;
}

export interface RoomView {
  code: string;
  rev: number;
  kind: RoomKind;
  status: RoomStatus;
  me: string;
  hostId: string;
  settings: RoomSettings;
  members: MemberView[];
  tables: TableSummary[];
  myTable: MyTableView | null;
  team: { names: { A: string; B: string }; members: { A: string[]; B: string[] }; standings: TeamStandings; mySide: TeamSide | null } | null;
  tour: {
    bracket: Bracket;
    entries: TourEntry[];
    champion: string | null;
    myEntry: string | null;
    teams: Record<string, { names: { A: string; B: string }; standings: TeamStandings }>;
  } | null;
  capacity: number;
  canStart: boolean;
  startHint: string | null;
}
