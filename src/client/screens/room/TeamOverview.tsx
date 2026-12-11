import type { RoomView } from '../../../shared/protocol';
import { navigate } from '../../lib/router';

type Send = (event: string, payload?: Record<string, unknown>) => Promise<unknown>;

/** Compact team score strip shown above the table during a team match. */
export function TeamStrip({ view, onOpen }: { view: RoomView; onOpen: () => void }) {
  const team = view.team;
  if (!team) return null;
  const s = team.standings;
  const metric = view.settings.format === 'wins' ? 'tables' : 'points';
  return (
    <button className="mx-auto -mt-1 flex items-center gap-2 rounded-full px-3 py-0.5 text-[11px] text-mist" onClick={onOpen} aria-label="Team standings">
      <span className={team.mySide === 'A' ? 'text-gold' : ''}>{team.names.A}</span>
      <span className="font-semibold text-cream tabular">
        {s.A[metric]}–{s.B[metric]}
      </span>
      <span className={team.mySide === 'B' ? 'text-gold' : ''}>{team.names.B}</span>
      <span aria-hidden>›</span>
    </button>
  );
}

export function TeamOverview({ view, send, full }: { view: RoomView; send: Send; full?: boolean }) {
  const team = view.team!;
  const s = team.standings;
  const isHost = view.hostId === view.me;
  const finished = s.decided;
  const won = finished && s.winner === team.mySide;
  const online = (id: string) => view.members.find((m) => m.userId === id)?.online ?? false;
  const body = (
    <>
      {finished ? (
        <div className="text-center">
          <p className="label">Team match over</p>
          <h1 className={`mt-2 font-display text-4xl ${won ? 'gold-text' : ''}`}>
            {s.winner === 'draw' ? 'A draw' : `${team.names[s.winner as 'A' | 'B']} wins`}
          </h1>
        </div>
      ) : (
        <p className="label text-center">Team match · live</p>
      )}
      <div className="mt-5 grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-center">
        <TeamScore name={team.names.A} tables={s.A.tables} points={s.A.points} mine={team.mySide === 'A'} />
        <span className="text-mist">vs</span>
        <TeamScore name={team.names.B} tables={s.B.tables} points={s.B.points} mine={team.mySide === 'B'} />
      </div>
      <p className="mt-2 text-center text-xs text-mist">
        {view.settings.format === 'wins' ? 'Most tables won, then points' : 'Most points, then tables won'} · {s.finished}/{s.total} finished
      </p>
      <ul className="mt-5 space-y-2">
        {view.tables.map((t) => {
          const done = t.phase === 'matchEnd';
          return (
            <li key={t.id} className={`surface rounded-2xl px-4 py-3 ${t.seats.includes(view.me) ? 'ring-1 ring-gold/40' : ''}`}>
              <div className="flex items-center justify-between text-sm">
                <span className={done && t.winner === 0 ? 'text-gold' : ''}>
                  {t.names[0]} {!online(t.seats[0]) && !done && <span className="text-xs text-mist">(away)</span>}
                </span>
                <span className="font-semibold tabular">
                  {t.scores[0]} – {t.scores[1]}
                </span>
                <span className={done && t.winner === 1 ? 'text-gold' : ''}>
                  {!online(t.seats[1]) && !done && <span className="text-xs text-mist">(away) </span>}
                  {t.names[1]}
                </span>
              </div>
              <p className="mt-1 text-center text-[11px] text-mist">{done ? 'Final' : `Round ${t.round}`}</p>
              {isHost && !done && (!online(t.seats[0]) || !online(t.seats[1])) && (
                <div className="mt-2 flex justify-center gap-2">
                  {[0, 1].map((seat) =>
                    !online(t.seats[1 - seat]) ? (
                      <button
                        key={seat}
                        className="btn btn-quiet btn-sm"
                        onClick={() => void send('table:award', { tableId: t.id, winnerSeat: seat }).catch(() => undefined)}
                      >
                        Award to {t.names[seat]}
                      </button>
                    ) : null,
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
  if (!full) return body;
  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-md flex-col px-6 py-8 safe-top safe-bottom">
      {body}
      {!finished && <p className="mt-6 text-center text-sm text-mist">Your table is done. Results update live.</p>}
      <button className="btn btn-quiet mt-auto" onClick={() => navigate('/')}>
        Home
      </button>
    </div>
  );
}

function TeamScore({ name, tables, points, mine }: { name: string; tables: number; points: number; mine: boolean }) {
  return (
    <div>
      <p className={`truncate text-sm ${mine ? 'text-gold' : 'text-mist'}`}>{name}</p>
      <p className="text-4xl font-semibold tabular">{tables}</p>
      <p className="text-xs text-mist tabular">{points} pts</p>
    </div>
  );
}
