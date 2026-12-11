import { useCallback, useEffect, useRef, useState } from 'react';
import type { RoomView } from '../../shared/protocol';
import { Table, type ActionInput } from '../components/Table';
import { BackButton, Sheet, Spinner, Toast, useToast, Wordmark } from '../components/ui';
import { api } from '../lib/api';
import { setPrefs, usePrefs } from '../lib/prefs';
import { navigate } from '../lib/router';
import { useSession } from '../lib/session';
import { emit, getSocket } from '../lib/socket';
import { play } from '../lib/sound';
import { Lobby } from './room/Lobby';
import { TeamOverview, TeamStrip } from './room/TeamOverview';
import { TournamentView } from './room/TournamentView';

interface RoomInfo {
  code: string;
  kind: string;
  status: string;
  host: string | null;
  players: number;
  capacity: number;
  member: boolean;
}

export function Room({ code }: { code: string }) {
  const session = useSession();
  const prefs = usePrefs();
  const [info, setInfo] = useState<RoomInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<RoomView | null>(null);
  const [connected, setConnected] = useState(true);
  const [joining, setJoining] = useState(false);
  const toast = useToast();

  const loadInfo = useCallback(async () => {
    try {
      setInfo(await api<RoomInfo>(`/rooms/${code}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [code]);

  useEffect(() => {
    if (session.loading) return;
    void loadInfo();
  }, [session.loading, session.me?.id, loadInfo]);

  // Views can arrive out of order from different server instances: keep the newest.
  const applyView = useCallback((v: RoomView) => setView((prev) => (prev && prev.code === v.code && prev.rev > v.rev ? prev : v)), []);
  const resync = useCallback(() => emit<RoomView>('room:watch', { code }).then(applyView), [code, applyView]);

  const member = info?.member;
  useEffect(() => {
    if (!member) return;
    const s = getSocket();
    const watch = () => resync().catch((e) => setError(e.message));
    const onState = (v: RoomView) => v.code === code && applyView(v);
    const onConnect = () => {
      setConnected(true);
      void watch();
    };
    const onDisconnect = () => setConnected(false);
    s.on('room:state', onState);
    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    if (s.connected) void watch();
    // Check in regularly: it keeps this player shown as online and catches any update that was missed.
    const beat = setInterval(() => {
      if (s.connected) void resync().catch(() => undefined);
    }, 20_000);
    return () => {
      clearInterval(beat);
      s.off('room:state', onState);
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
      if (s.connected) void emit('room:unwatch', { code }).catch(() => undefined);
    };
  }, [member, code, applyView, resync]);

  // Dealing permission can change when a grace period ends; re-check then.
  const table = view?.myTable;
  const retryMs = table && !table.canDeal && (table.view.phase === 'roundEnd' || table.view.phase === 'deal') ? table.dealRetryMs : null;
  useEffect(() => {
    if (retryMs === null) return;
    const id = setTimeout(() => void resync().catch(() => undefined), Math.max(0, retryMs) + 300);
    return () => clearTimeout(id);
  }, [retryMs, table?.view.seq, resync]);

  // Remember the room so Home can offer to return to it.
  useEffect(() => {
    if (!view) return;
    if (view.status === 'finished' || view.status === 'closed') {
      if (localStorage.getItem('spa.lastRoom') === code) localStorage.removeItem('spa.lastRoom');
    } else localStorage.setItem('spa.lastRoom', code);
  }, [view, code]);

  const join = async () => {
    const name = prefs.name.trim();
    if (!name) return toast.show('Enter your name');
    setJoining(true);
    try {
      await session.ensure(name);
      await api(`/rooms/${code}/join`, { body: { name } });
      await loadInfo();
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setJoining(false);
    }
  };

  const send = useCallback(
    async (event: string, payload: Record<string, unknown> = {}) => {
      try {
        return await emit(event, { code, ...payload });
      } catch (e) {
        toast.show((e as Error).message);
        play('error');
        throw e;
      }
    },
    [code, toast],
  );

  if (error)
    return (
      <Centered>
        <p className="font-display text-2xl">{error}</p>
        <button className="btn btn-primary mt-6" onClick={() => navigate('/')}>
          Home
        </button>
      </Centered>
    );
  if (!info || session.loading)
    return (
      <Centered>
        <Spinner />
      </Centered>
    );
  if (!info.member)
    return (
      <div className="mx-auto flex min-h-[100dvh] max-w-md flex-col px-6 safe-top safe-bottom">
        <BackButton onClick={() => navigate('/')} label="Home" />
        <div className="flex flex-1 flex-col justify-center">
          <Wordmark size="lg" />
          <p className="mt-6 text-mist">{info.host ? `${info.host} invited you to play.` : 'You have been invited to play.'}</p>
          <p className="mt-1 text-sm text-mist">
            Room <span className="font-mono tracking-widest text-cream">{info.code}</span> · {info.players}/{info.capacity} players
          </p>
          {info.status !== 'lobby' ? (
            <p className="mt-6 text-gold">This game has already started.</p>
          ) : (
            <>
              <label className="mt-8 block">
                <span className="label">Your name</span>
                <input
                  className="field mt-1.5"
                  maxLength={24}
                  value={prefs.name}
                  onChange={(e) => setPrefs({ name: e.target.value })}
                  onKeyDown={(e) => e.key === 'Enter' && join()}
                  autoFocus
                />
              </label>
              <button className="btn btn-primary mt-4 w-full" onClick={join} disabled={joining}>
                {joining ? <Spinner /> : 'Join game'}
              </button>
            </>
          )}
        </div>
        <Toast message={toast.message} onDone={toast.clear} />
      </div>
    );
  if (!view)
    return (
      <Centered>
        <Spinner />
        {!connected && <p className="mt-3 text-sm text-mist">Connecting…</p>}
      </Centered>
    );

  return (
    <>
      {!connected && (
        <div className="fixed inset-x-0 top-0 z-[70] bg-gold py-1 text-center text-xs font-medium text-felt" role="status">
          Reconnecting…
        </div>
      )}
      <RoomBody view={view} send={send} />
      <Toast message={toast.message} onDone={toast.clear} />
    </>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto flex min-h-[100dvh] max-w-md flex-col items-center justify-center px-6 text-center">{children}</div>;
}

type Send = (event: string, payload?: Record<string, unknown>) => Promise<unknown>;

function RoomBody({ view, send }: { view: RoomView; send: Send }) {
  const [overview, setOverview] = useState(false);
  const [menu, setMenu] = useState(false);
  if (view.status === 'lobby') return <Lobby view={view} send={send} />;

  const t = view.myTable;
  const myTableDone = !t || t.view.phase === 'matchEnd';
  // In team matches and tournaments, a finished table hands over to the overview (standings or bracket).
  if (view.kind !== 'match' && myTableDone) {
    return view.kind === 'team' ? <TeamOverview view={view} send={send} full /> : <TournamentView view={view} send={send} />;
  }
  if (!t)
    return (
      <Centered>
        <p className="text-mist">Waiting for the game…</p>
      </Centered>
    );
  return (
    <>
      <OnlineTable
        view={view}
        send={send}
        onMenu={() => setMenu(true)}
        top={
          view.kind === 'team' ? (
            <TeamStrip view={view} onOpen={() => setOverview(true)} />
          ) : view.kind === 'tournament' ? (
            <button className="mx-auto block text-[11px] text-gold" onClick={() => setOverview(true)}>
              {view.settings.name} · bracket
            </button>
          ) : null
        }
      />
      <Sheet open={overview} onClose={() => setOverview(false)} label="Overview">
        <div className="max-h-[75dvh] overflow-y-auto">
          {view.kind === 'team' ? <TeamOverview view={view} send={send} /> : <TournamentView view={view} send={send} embedded />}
        </div>
      </Sheet>
      <Sheet open={menu} onClose={() => setMenu(false)} label="Menu">
        <h2 className="font-display text-2xl">Match menu</h2>
        <p className="mt-1 text-sm text-mist">
          Room <span className="font-mono tracking-widest">{view.code}</span>. You can leave and come back: your seat is kept.
        </p>
        <div className="mt-5 grid gap-2">
          <button className="btn btn-primary" onClick={() => setMenu(false)}>
            Back to the table
          </button>
          <button className="btn" onClick={() => navigate('/')}>
            Home · keep my seat
          </button>
          {t.view.phase !== 'matchEnd' && (
            <button
              className="btn btn-quiet"
              onClick={() => {
                setMenu(false);
                void send('game:act', { tableId: t.id, actionId: crypto.randomUUID(), action: { type: 'resign' } }).catch(() => undefined);
              }}
            >
              Resign match
            </button>
          )}
        </div>
      </Sheet>
    </>
  );
}

function OnlineTable({ view, send, onMenu, top }: { view: RoomView; send: Send; onMenu: () => void; top: React.ReactNode }) {
  const t = view.myTable!;
  const pending = useRef(false);
  const onAction = useCallback(
    async (a: ActionInput) => {
      if (pending.current && a.type === 'play') return;
      pending.current = true;
      try {
        await send('game:act', { tableId: t.id, actionId: crypto.randomUUID(), action: a });
      } catch {
        /* toast shown by send */
      } finally {
        pending.current = false;
      }
    },
    [send, t.id],
  );
  const onReady = t.canReady ? () => void send('game:act', { tableId: t.id, actionId: crypto.randomUUID(), action: { type: 'ready' } }).catch(() => undefined) : undefined;

  const rematchLabel = t.rematch.me ? `Waiting for ${t.names[1]}…` : t.rematch.opponent ? `${t.names[1]} wants a rematch · Accept` : 'Rematch';
  return (
    <Table
      view={t.view}
      names={t.names}
      events={t.events}
      onAction={onAction}
      opponentAway={!t.opponentOnline}
      canDeal={t.canDeal}
      dealWaitingText={t.dealWaitingText ?? undefined}
      onReady={onReady}
      onMenu={onMenu}
      onRematch={t.canRematch && !t.rematch.me ? () => void send('game:rematch', { tableId: t.id }).catch(() => undefined) : undefined}
      rematchLabel={rematchLabel}
      onHome={() => navigate('/')}
      top={top}
      matchEndExtra={t.canRematch && t.rematch.me ? <p className="mt-4 text-sm text-mist">{rematchLabel}</p> : undefined}
    />
  );
}
