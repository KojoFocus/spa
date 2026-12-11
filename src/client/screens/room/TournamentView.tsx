import { useState } from 'react';
import { roundName } from '../../../server/rooms/bracket';
import type { BracketMatch, RoomView } from '../../../shared/protocol';
import { Sheet } from '../../components/ui';
import { navigate } from '../../lib/router';

type Send = (event: string, payload?: Record<string, unknown>) => Promise<unknown>;

export function TournamentView({ view, send, embedded }: { view: RoomView; send: Send; embedded?: boolean }) {
  const tour = view.tour!;
  const b = tour.bracket;
  const isHost = view.hostId === view.me;
  const [decide, setDecide] = useState<BracketMatch | null>(null);
  const name = (key: string | null) => (key ? (tour.entries.find((e) => e.key === key)?.name ?? '—') : '');
  const seed = (key: string | null) => tour.entries.find((e) => e.key === key)?.seed;
  const champion = tour.champion ? name(tour.champion) : null;
  const iWon = !!tour.champion && tour.champion === tour.myEntry;
  const myLive = b.matches.find((m) => m.status === 'playing' && (m.a === tour.myEntry || m.b === tour.myEntry));
  const eliminated = !!tour.myEntry && b.matches.some((m) => m.status === 'done' && !m.bye && (m.a === tour.myEntry || m.b === tour.myEntry) && m.winner !== tour.myEntry);

  const content = (
    <>
      {champion ? (
        <div className="text-center">
          <p className="label">Champion</p>
          <h1 className={`mt-2 font-display text-4xl ${iWon ? 'gold-text' : 'text-gold'}`}>{champion}</h1>
          {iWon && <p className="mt-2 text-sm text-mist">You won the tournament.</p>}
        </div>
      ) : (
        <div className="text-center">
          <p className="label">{view.settings.name}</p>
          <p className="mt-2 text-sm text-mist">
            {myLive ? 'Your match is live.' : eliminated ? 'You are out. Follow the bracket live.' : tour.myEntry ? 'Waiting for your next opponent…' : 'Following live.'}
          </p>
        </div>
      )}
      <div className="-mx-6 mt-6 overflow-x-auto px-6 pb-2">
        <div className="flex gap-4" style={{ minWidth: b.rounds * 180 }}>
          {Array.from({ length: b.rounds }, (_, i) => i + 1).map((round) => (
            <div key={round} className="flex w-44 flex-none flex-col justify-around gap-3">
              <p className="label text-center">{roundName(round, b.rounds)}</p>
              {b.matches
                .filter((m) => m.round === round)
                .map((m) => (
                  <MatchCard
                    key={m.id}
                    m={m}
                    name={name}
                    seed={seed}
                    mine={m.a === tour.myEntry || m.b === tour.myEntry}
                    teams={tour.teams[m.id]}
                    onDecide={isHost && (m.status === 'playing' || m.status === 'ready') && !champion ? () => setDecide(m) : undefined}
                  />
                ))}
            </div>
          ))}
        </div>
      </div>
    </>
  );
  if (embedded) return content;
  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-md flex-col px-6 py-8 safe-top safe-bottom">
      {content}
      <button className="btn btn-quiet mt-auto" onClick={() => navigate('/')}>
        Home
      </button>
      <Sheet open={!!decide} onClose={() => setDecide(null)} label="Decide match">
        <h2 className="text-xl font-medium">Award this match</h2>
        <p className="mt-1 text-sm text-mist">Use this when a player or team is absent. Unfinished games of this match are not recorded.</p>
        <div className="mt-5 grid gap-2">
          {decide &&
            [decide.a, decide.b].map((k) => (
              <button
                key={k}
                className="btn"
                onClick={() => {
                  void send('tour:walkover', { matchId: decide.id, winner: k }).catch(() => undefined);
                  setDecide(null);
                }}
              >
                {name(k)} advances
              </button>
            ))}
        </div>
      </Sheet>
    </div>
  );
}

function MatchCard({
  m,
  name,
  seed,
  mine,
  teams,
  onDecide,
}: {
  m: BracketMatch;
  name: (k: string | null) => string;
  seed: (k: string | null) => number | undefined;
  mine: boolean;
  teams?: { standings: { A: { tables: number }; B: { tables: number } } };
  onDecide?: () => void;
}) {
  const row = (key: string | null, score: number | undefined) => (
    <div className={`flex items-center justify-between gap-2 py-1 ${m.winner && m.winner === key ? 'text-gold' : m.winner ? 'text-mist' : ''}`}>
      <span className="truncate text-sm">
        {key ? (
          <>
            <span className="mr-1 text-[10px] text-mist tabular">{seed(key)}</span>
            {name(key)}
          </>
        ) : m.bye ? (
          <span className="text-mist/60">bye</span>
        ) : (
          <span className="text-mist/50">—</span>
        )}
      </span>
      {score !== undefined && <span className="text-sm tabular">{score}</span>}
    </div>
  );
  const live = teams ? [teams.standings.A.tables, teams.standings.B.tables] : null;
  const scores = m.score ?? (m.status === 'playing' ? live : null);
  return (
    <div className={`surface rounded-xl px-3 py-1.5 ${mine ? 'ring-1 ring-gold/50' : ''}`}>
      {row(m.a, scores?.[0])}
      <div className="h-px bg-white/8" />
      {row(m.b, scores?.[1])}
      <div className="flex items-center justify-between pt-0.5 pb-0.5 text-[10px] text-mist">
        <span>{m.status === 'playing' ? 'Live' : m.status === 'done' ? (m.walkover ? 'Walkover' : m.bye ? 'Bye' : 'Final') : 'Next'}</span>
        {onDecide && (
          <button className="text-gold" onClick={onDecide}>
            Decide
          </button>
        )}
      </div>
    </div>
  );
}
