import { motion } from 'motion/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { DIFFICULTIES, type Difficulty } from '../../ai/bot';
import { replay } from '../../engine';
import { CardView } from '../components/CardView';
import { Segmented, Sheet, Spinner, TargetPicker, Toast, useToast, Wordmark } from '../components/ui';
import { api } from '../lib/api';
import { setPrefs, usePrefs } from '../lib/prefs';
import { navigate } from '../lib/router';
import { useSession } from '../lib/session';
import { LEVEL_LABEL, loadSolo, newSoloSave, saveSolo } from '../solo/store';

type SheetKind = 'computer' | 'friends' | 'join' | 'team' | 'tournament' | null;

const LEVEL_HINT: Record<Difficulty, string> = {
  beginner: 'Plays simply and forgets cards.',
  intermediate: 'Remembers the round and plans ahead.',
  expert: 'Tracks every card until the shuffle.',
  master: 'Calculates the odds of every line.',
};

export function Home() {
  const prefs = usePrefs();
  const [sheet, setSheet] = useState<SheetKind>(null);
  const solo = useMemo(() => loadSolo(), []);
  const soloScore = useMemo(() => {
    if (!solo || solo.finishedAt) return null;
    try {
      const s = replay({ target: solo.target, seed: solo.seed }, solo.actions);
      return s.phase === 'matchEnd' ? null : s.scores;
    } catch {
      return null;
    }
  }, [solo]);
  const lastRoom = typeof localStorage !== 'undefined' ? localStorage.getItem('spa.lastRoom') : null;
  const { query } = { query: new URLSearchParams(location.search) };
  useEffect(() => {
    if (query.get('join')) setSheet('join');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-md flex-col px-6 safe-top safe-bottom">
      <header className="flex items-center justify-between pt-3">
        <Wordmark />
        <button className="btn btn-quiet btn-sm -mr-3" onClick={() => navigate('/settings')} aria-label="Settings">
          Settings
        </button>
      </header>

      <section className="flex flex-1 flex-col justify-center py-8">
        <HeroArt />
        <p className="mt-8 text-[11px] tracking-[0.22em] text-[#c5b18a]">THE GHANAIAN CARD GAME</p>
        <h1 className="mt-2 font-display text-[clamp(34px,9vw,46px)] leading-[1.04] font-medium tracking-tight">
          Make your
          <br />
          last card count.
        </h1>
      </section>

      <nav className="grid gap-2.5 pb-2" aria-label="Play">
        {soloScore && solo && (
          <HomeButton tone="gold" onClick={() => navigate('/play/computer')} hint={`${soloScore[0]} – ${soloScore[1]} vs ${solo.names[1]}`}>
            Resume match
          </HomeButton>
        )}
        {lastRoom && !soloScore && (
          <HomeButton tone="gold" onClick={() => navigate(`/r/${lastRoom}`)} hint={`Room ${lastRoom}`}>
            Return to your game
          </HomeButton>
        )}
        <HomeButton tone="primary" onClick={() => setSheet('friends')}>
          Play with friends
        </HomeButton>
        <HomeButton onClick={() => setSheet('computer')}>Play computer</HomeButton>
        <div className="grid grid-cols-2 gap-2.5">
          <Tile onClick={() => setSheet('join')} title="Join a game" />
          <Tile onClick={() => setSheet('team')} title="Team match" />
          <Tile onClick={() => setSheet('tournament')} title="Tournaments" />
          <Tile onClick={() => navigate('/records')} title="My records" />
        </div>
        <button className="btn btn-quiet btn-sm mt-1 justify-self-center" onClick={() => navigate('/collection')}>
          Card collection
        </button>
      </nav>

      <ComputerSheet open={sheet === 'computer'} onClose={() => setSheet(null)} hasActive={!!soloScore} />
      <CreateRoomSheet kind="match" open={sheet === 'friends'} onClose={() => setSheet(null)} />
      <CreateRoomSheet kind="team" open={sheet === 'team'} onClose={() => setSheet(null)} />
      <CreateRoomSheet kind="tournament" open={sheet === 'tournament'} onClose={() => setSheet(null)} />
      <JoinSheet open={sheet === 'join'} onClose={() => setSheet(null)} initialCode={query.get('join') ?? ''} />
      <span className="sr-only">{prefs.name}</span>
    </div>
  );
}

function HomeButton({ children, onClick, tone, hint }: { children: ReactNode; onClick: () => void; tone?: 'primary' | 'gold'; hint?: string }) {
  const cls =
    tone === 'primary'
      ? 'bg-cream text-felt border-cream font-semibold'
      : tone === 'gold'
        ? 'border-gold/60 text-gold'
        : 'border-white/20 text-cream';
  return (
    <button className={`flex min-h-[54px] w-full items-center justify-between rounded-2xl border px-5 text-left transition active:scale-[0.98] ${cls}`} onClick={onClick}>
      <span>{children}</span>
      <span className="flex items-center gap-2 text-sm opacity-80">
        {hint && <span className="tabular">{hint}</span>}
        <span aria-hidden>→</span>
      </span>
    </button>
  );
}

function Tile({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <button className="surface min-h-[52px] rounded-2xl px-4 text-left text-[15px] text-cream/90 transition active:scale-[0.98]" onClick={onClick}>
      {title}
    </button>
  );
}

function HeroArt() {
  return (
    <div className="relative mx-auto h-[150px] w-[190px]" aria-hidden>
      <motion.div className="absolute top-3 left-4" initial={{ rotate: -4, y: 6, opacity: 0 }} animate={{ rotate: -14, y: 0, opacity: 1 }} transition={{ duration: 0.7 }}>
        <CardView card="7H" faceDown size="large" />
      </motion.div>
      <motion.div className="absolute top-0 left-[74px]" initial={{ rotate: 0, y: 10, opacity: 0 }} animate={{ rotate: 11, y: 0, opacity: 1 }} transition={{ duration: 0.7, delay: 0.08 }}>
        <CardView card="6S" size="large" />
      </motion.div>
    </div>
  );
}

function NameField() {
  const prefs = usePrefs();
  return (
    <label className="block">
      <span className="label">Your name</span>
      <input
        className="field mt-1.5"
        maxLength={24}
        autoComplete="nickname"
        value={prefs.name}
        placeholder="Name shown to other players"
        onChange={(e) => setPrefs({ name: e.target.value })}
      />
    </label>
  );
}

function ComputerSheet({ open, onClose, hasActive }: { open: boolean; onClose: () => void; hasActive: boolean }) {
  const prefs = usePrefs();
  const start = () => {
    const s = newSoloSave(prefs.target, prefs.difficulty, prefs.name);
    saveSolo(s);
    navigate('/play/computer');
  };
  return (
    <Sheet open={open} onClose={onClose} label="Play computer">
      <h2 className="font-display text-2xl">Play computer</h2>
      <div className="mt-5 space-y-5">
        <div>
          <span className="label">Opponent</span>
          <div className="mt-1.5">
            <Segmented
              label="Difficulty"
              value={prefs.difficulty}
              onChange={(d) => setPrefs({ difficulty: d })}
              options={DIFFICULTIES.map((d) => ({ value: d, label: LEVEL_LABEL[d] }))}
            />
          </div>
          <p className="mt-2 text-xs text-mist">{LEVEL_HINT[prefs.difficulty]}</p>
        </div>
        <div>
          <span className="label">Winning score</span>
          <div className="mt-1.5">
            <TargetPicker value={prefs.target} onChange={(t) => setPrefs({ target: t })} />
          </div>
        </div>
      </div>
      <button className="btn btn-primary mt-6 w-full" onClick={start}>
        {hasActive ? 'Start new match' : 'Start match'}
      </button>
      {hasActive && <p className="mt-2 text-center text-xs text-mist">This replaces your unfinished match.</p>}
    </Sheet>
  );
}

const ROOM_TITLES = { match: 'Play with friends', team: 'Team match', tournament: 'Tournament' };

function CreateRoomSheet({ kind, open, onClose }: { kind: 'match' | 'team' | 'tournament'; open: boolean; onClose: () => void }) {
  const prefs = usePrefs();
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const [entrants, setEntrants] = useState<'individual' | 'team'>('individual');
  const [capacity, setCapacity] = useState(4);
  const [seeding, setSeeding] = useState<'random' | 'registration' | 'record'>('random');
  const create = async () => {
    if (!prefs.name.trim()) {
      toast.show('Enter your name first');
      return;
    }
    setBusy(true);
    try {
      await session.ensure(prefs.name.trim());
      const body =
        kind === 'match'
          ? { kind, target: prefs.target }
          : kind === 'team'
            ? { kind, target: prefs.target, teamSize: prefs.teamSize, format: prefs.teamFormat }
            : { kind, target: prefs.target, entrants, teamSize: prefs.teamSize, format: prefs.teamFormat, capacity, seeding };
      const r = await api<{ code: string }>('/rooms', { body });
      navigate(`/r/${r.code}`);
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} label={ROOM_TITLES[kind]}>
      <h2 className="font-display text-2xl">{ROOM_TITLES[kind]}</h2>
      <div className="mt-5 space-y-5">
        <NameField />
        {kind === 'tournament' && (
          <div>
            <span className="label">Entrants</span>
            <div className="mt-1.5">
              <Segmented
                label="Entrants"
                value={entrants}
                onChange={setEntrants}
                options={[
                  { value: 'individual', label: 'Players' },
                  { value: 'team', label: 'Teams' },
                ]}
              />
            </div>
            <div className="mt-3">
              <Segmented
                label="Bracket size"
                value={capacity}
                onChange={setCapacity}
                options={[2, 4, 8, 16].map((n) => ({ value: n, label: `${n}` }))}
              />
            </div>
            <p className="mt-2 text-xs text-mist">
              Up to {capacity} {entrants === 'team' ? 'teams' : 'players'}. Byes fill empty places.
            </p>
          </div>
        )}
        {(kind === 'team' || (kind === 'tournament' && entrants === 'team')) && (
          <div>
            <span className="label">Team size</span>
            <div className="mt-1.5">
              <Segmented
                label="Team size"
                value={prefs.teamSize}
                onChange={(n) => setPrefs({ teamSize: n })}
                options={[2, 3, 4].map((n) => ({ value: n as 2 | 3 | 4, label: `${n} v ${n}` }))}
              />
            </div>
            <div className="mt-3">
              <Segmented
                label="Team result"
                value={prefs.teamFormat}
                onChange={(f) => setPrefs({ teamFormat: f })}
                options={[
                  { value: 'wins', label: 'Most wins' },
                  { value: 'points', label: 'Most points' },
                ]}
              />
            </div>
          </div>
        )}
        {kind === 'tournament' && (
          <div>
            <span className="label">Seeding</span>
            <div className="mt-1.5">
              <Segmented
                label="Seeding"
                value={seeding}
                onChange={setSeeding}
                options={[
                  { value: 'random', label: 'Random' },
                  { value: 'registration', label: 'Join order' },
                  { value: 'record', label: 'Records' },
                ]}
              />
            </div>
          </div>
        )}
        <div>
          <span className="label">Winning score</span>
          <div className="mt-1.5">
            <TargetPicker value={prefs.target} onChange={(t) => setPrefs({ target: t })} />
          </div>
        </div>
      </div>
      <button className="btn btn-primary mt-6 w-full" onClick={create} disabled={busy}>
        {busy ? <Spinner /> : kind === 'tournament' ? 'Create tournament' : 'Create room'}
      </button>
      <Toast message={toast.message} onDone={toast.clear} />
    </Sheet>
  );
}

function JoinSheet({ open, onClose, initialCode }: { open: boolean; onClose: () => void; initialCode: string }) {
  const prefs = usePrefs();
  const session = useSession();
  const [code, setCode] = useState(initialCode.toUpperCase());
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => setCode(initialCode.toUpperCase()), [initialCode]);
  const join = async () => {
    const c = code.trim().toUpperCase();
    if (!prefs.name.trim()) return toast.show('Enter your name first');
    if (c.length < 4) return toast.show('Enter the room code');
    setBusy(true);
    try {
      await session.ensure(prefs.name.trim());
      await api(`/rooms/${encodeURIComponent(c)}/join`, { body: { name: prefs.name.trim() } });
      navigate(`/r/${c}`);
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} label="Join a game">
      <h2 className="font-display text-2xl">Join a game</h2>
      <div className="mt-5 space-y-5">
        <label className="block">
          <span className="label">Room code</span>
          <input
            className="field mt-1.5 text-center text-2xl tracking-[0.4em] uppercase tabular"
            value={code}
            maxLength={8}
            autoCapitalize="characters"
            autoComplete="off"
            onChange={(e) => setCode(e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase())}
            onKeyDown={(e) => e.key === 'Enter' && join()}
            autoFocus
          />
        </label>
        <NameField />
      </div>
      <button className="btn btn-primary mt-6 w-full" onClick={join} disabled={busy}>
        {busy ? <Spinner /> : 'Join'}
      </button>
      <Toast message={toast.message} onDone={toast.clear} />
    </Sheet>
  );
}
