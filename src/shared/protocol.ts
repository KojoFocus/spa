/** Types shared by the client and the server for the real-time protocol. */
export type { MemberView, MyTableView, RoomKind, RoomSettings, RoomStatus, RoomView, TableSummary, TourEntry } from '../server/rooms/types';
export type { Bracket, BracketMatch } from '../server/rooms/bracket';
export type { TeamStandings, TeamSide, TeamFormat } from '../server/rooms/teams';

/**
 * Socket events
 *  client → server (all acknowledged with { ok, data | error }):
 *    room:watch { code }                         subscribe; returns RoomView
 *    room:unwatch { code }
 *    room:start { code }                         host
 *    room:leave { code }                         lobby only
 *    room:kick { code, userId }                  host, lobby only
 *    room:team { code, userId?, team }           team rooms
 *    room:entry { code, entry }                  team tournaments
 *    game:act { code, tableId, actionId, action } idempotent by actionId
 *    game:rematch { code, tableId }
 *    tour:walkover { code, matchId, winner }     host
 *    table:award { code, tableId, winnerSeat }   host; the loser must be offline
 *  server → client:
 *    room:state RoomView                         personalised and redacted
 */
export const PROTOCOL_VERSION = 1;
