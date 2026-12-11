import { useState } from 'react';
import type { MemberView, RoomView } from '../../../shared/protocol';
import { BackButton, Spinner } from '../../components/ui';
import { navigate } from '../../lib/router';

type Send = (event: string, payload?: Record<string, unknown>) => Promise<unknown>;

const KIND_TITLE = { match: 'Private match', team: 'Team match', tournament: 'Tournament' };

export function inviteUrl(code: string) {
  return `${location.origin}/join/${code}`;
}

export function InviteBar({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const url = inviteUrl(code);
  const text = `Play SPA with me. Join with code ${code}: ${url}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      prompt('Copy this invitation link', url);
    }
  };
  return (
    <div className="surface rounded-3xl p-5 text-center">
      <p className="label">Room code</p>
      <p className="mt-1 font-mono text-4xl tracking-[0.3em] text-cream" aria-label={`Room code ${code.split('').join(' ')}`}>
        {code}
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button className="btn btn-sm" onClick={copy}>
          {copied ? 'Copied' : 'Copy link'}
        </button>
        <a className="btn btn-sm" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer noopener">
          WhatsApp
        </a>
      </div>
      {typeof navigator !== 'undefined' && 'share' in navigator && (
        <button className="btn btn-quiet btn-sm mt-1" onClick={() => navigator.share({ title: 'Play SPA', text, url }).catch(() => undefined)}>
          More ways to share
        </button>
      )}
    </div>
  );
}

function Person({ m, me, host, action }: { m: MemberView; me: string; host: boolean; action?: React.ReactNode }) {
  return (
    <li className="flex min-h-12 items-center justify-between border-b border-white/8 last:border-0">
      <span className="flex items-center gap-2">
        <span className={`h-2 w-2 rounded-full ${m.online ? 'bg-emerald-400' : 'bg-white/20'}`} aria-label={m.online ? 'online' : 'offline'} />
        <span>
          {m.name}
          {m.userId === me && <span className="text-mist"> · you</span>}
          {host && <span className="text-gold"> · host</span>}
        </span>
      </span>
      {action}
    </li>
  );
}

export function Lobby({ view, send }: { view: RoomView; send: Send }) {
  const [busy, setBusy] = useState(false);
  const isHost = view.hostId === view.me;
  const s = view.settings;
  const start = async () => {
    setBusy(true);
    try {
      await send('room:start');
    } catch {
      /* toast */
    } finally {
      setBusy(false);
    }
  };
  const leave = async () => {
    await send('room:leave').catch(() => undefined);
    localStorage.removeItem('spa.lastRoom');
    navigate('/');
  };
  const kick = (userId: string) =>
    isHost && userId !== view.me ? (
      <button className="btn btn-quiet btn-sm" onClick={() => void send('room:kick', { userId }).catch(() => undefined)} aria-label="Remove player">
        Remove
      </button>
    ) : null;

  const subtitle =
    view.kind === 'match'
      ? `First to ${s.target}`
      : view.kind === 'team'
        ? `${s.teamSize} v ${s.teamSize} · first to ${s.target} · ${s.format === 'wins' ? 'most tables won' : 'most points'}`
        : `${s.entrants === 'team' ? `Teams of ${s.teamSize}` : 'Players'} · up to ${s.capacity} · first to ${s.target}`;

  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-md flex-col px-6 pb-6 safe-top wide:max-w-5xl wide:px-10">
      <BackButton onClick={() => navigate('/')} label="Home" />
      <div className="flex flex-1 flex-col wide:grid wide:grid-cols-2 wide:content-center wide:gap-x-14 wide:pb-4">
        <div>
          <h1 className="mt-3 font-display text-3xl wide:mt-0 wide:text-4xl">{view.kind === 'tournament' ? s.name : KIND_TITLE[view.kind]}</h1>
          <p className="mt-1 text-sm text-mist">{subtitle}</p>
          <div className="mt-6 short:mt-4">
            <InviteBar code={view.code} />
          </div>
        </div>

        <div className="flex flex-1 flex-col">
          <section className="mt-6 flex-1 wide:mt-0 wide:flex-none">
            <div className="flex items-baseline justify-between">
              <h2 className="label">Players</h2>
              <span className="text-xs text-mist tabular">
                {view.members.length}/{view.capacity}
              </span>
            </div>
            {view.kind === 'team' ? (
              <div className="mt-2 grid grid-cols-2 gap-3">
                {(['A', 'B'] as const).map((side) => (
                  <div key={side} className="surface rounded-2xl px-3 py-2">
                    <p className="label py-1">Team {side}</p>
                    <ul>
                      {view.members
                        .filter((m) => m.team === side)
                        .map((m) => (
                          <Person
                            key={m.userId}
                            m={m}
                            me={view.me}
                            host={m.isHost}
                            action={
                              (m.userId === view.me || isHost) && (
                                <button
                                  className="btn btn-quiet btn-sm px-2"
                                  aria-label={`Move ${m.name} to Team ${side === 'A' ? 'B' : 'A'}`}
                                  onClick={() => void send('room:team', { userId: m.userId, team: side === 'A' ? 'B' : 'A' }).catch(() => undefined)}
                                >
                                  ⇄
                                </button>
                              )
                            }
                          />
                        ))}
                    </ul>
                    {Array.from({ length: Math.max(0, s.teamSize - view.members.filter((m) => m.team === side).length) }, (_, i) => (
                      <p key={i} className="flex min-h-12 items-center text-sm text-mist/60">
                        Open seat
                      </p>
                    ))}
                  </div>
                ))}
              </div>
            ) : view.kind === 'tournament' && s.entrants === 'team' ? (
              <TeamEntries view={view} send={send} kick={kick} />
            ) : (
              <ul className="mt-2">
                {view.members.map((m) => (
                  <Person key={m.userId} m={m} me={view.me} host={m.isHost} action={kick(m.userId)} />
                ))}
                {view.kind === 'match' && view.members.length < 2 && <li className="flex min-h-12 items-center text-sm text-mist/60">Waiting for your opponent…</li>}
              </ul>
            )}
          </section>

          <div className="mt-6 grid gap-2">
            {isHost ? (
              <button className="btn btn-primary w-full" disabled={!view.canStart || busy} onClick={start}>
                {busy ? <Spinner /> : view.kind === 'tournament' ? 'Start tournament' : 'Start match'}
              </button>
            ) : (
              <p className="text-center text-sm text-mist">Waiting for the host to start…</p>
            )}
            {view.startHint && isHost && <p className="text-center text-xs text-mist">{view.startHint}</p>}
            <button className="btn btn-quiet" onClick={leave}>
              Leave
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function TeamEntries({ view, send, kick }: { view: RoomView; send: Send; kick: (id: string) => React.ReactNode }) {
  const [name, setName] = useState('');
  const entries = new Map<string, MemberView[]>();
  for (const m of view.members) if (m.entry) entries.set(m.entry, [...(entries.get(m.entry) ?? []), m]);
  const size = view.settings.teamSize;
  const mine = view.members.find((m) => m.userId === view.me)?.entry;
  return (
    <div className="mt-2 space-y-3">
      {[...entries.entries()].map(([entry, ms]) => (
        <div key={entry} className="surface rounded-2xl px-4 py-2">
          <div className="flex items-center justify-between py-1">
            <p className="font-medium">{entry}</p>
            <span className="text-xs text-mist tabular">
              {ms.length}/{size}
            </span>
          </div>
          <ul>
            {ms.map((m) => (
              <Person key={m.userId} m={m} me={view.me} host={m.isHost} action={kick(m.userId)} />
            ))}
          </ul>
          {entry !== mine && ms.length < size && (
            <button className="btn btn-sm mt-1 mb-1" onClick={() => void send('room:entry', { entry }).catch(() => undefined)}>
              Join this team
            </button>
          )}
        </div>
      ))}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void send('room:entry', { entry: name.trim() }).then(() => setName(''), () => undefined);
        }}
      >
        <input className="field" placeholder="New team name" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-sm" type="submit">
          Create
        </button>
      </form>
    </div>
  );
}
