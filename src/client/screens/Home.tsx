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
import { LEVEL_LABEL, loadSolo, newSoloSave, saveSolo, soloOptions } from '../solo/store';

type SheetKind = 'computer' | 'friends' | 'join' | null;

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
      const s = replay(soloOptions(solo), solo.actions);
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
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col px-6 safe-top safe-bottom wide:max-w-6xl wide:px-10">
      <header className="flex items-center justify-between pt-3 short:pt-1">
        <Wordmark />
        <div className="-mr-3 flex items-center">
          <button className="btn btn-quiet btn-sm" onClick={() => navigate('/records')}>
            Records
          </button>
          <button className="btn btn-quiet btn-sm" onClick={() => navigate('/settings')}>
            Settings
          </button>
        </div>
      </header>

      <main className="flex flex-1 flex-col wide:grid wide:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] wide:items-center wide:gap-16 wide:py-8 short:py-3">
        <section className="flex flex-1 flex-col justify-center py-[clamp(12px,3dvh,32px)] wide:py-0">
          <HeroArt />
          <p className="mt-[clamp(16px,3.5dvh,32px)] text-[11px] tracking-[0.22em] text-[#c5b18a] short:mt-4">THE GHANAIAN CARD GAME</p>
          <h1 className="mt-2 font-display text-[clamp(34px,9vw,46px)] leading-[1.04] font-medium tracking-tight wide:text-[clamp(34px,min(5.2vw,9dvh),72px)]">
            Make your
            <br />
            last card count.
          </h1>
        </section>

        <nav className="grid gap-3 pb-2 wide:w-full wide:max-w-sm wide:justify-self-end wide:pb-0 short:gap-2" aria-label="Play">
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
        <button className="btn btn-quiet btn-sm justify-self-center" onClick={() => setSheet('join')}>
          Join with a code
        </button>
      </nav>
      </main>

      <ComputerSheet open={sheet === 'computer'} onClose={() => setSheet(null)} hasActive={!!soloScore} />
      <CreateRoomSheet open={sheet === 'friends'} onClose={() => setSheet(null)} />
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
    <button
      className={`group flex min-h-[58px] w-full items-center justify-between rounded-2xl border px-5 text-left text-[16px] transition duration-200 hover:-translate-y-px hover:shadow-[0_10px_24px_-12px_rgb(0_0_0/0.6)] active:scale-[0.98] short:min-h-[46px] ${cls}`}
      onClick={onClick}
    >
      <span>{children}</span>
      <span className="flex items-center gap-2 text-sm opacity-80">
        {hint && <span className="tabular">{hint}</span>}
        <span aria-hidden className="transition-transform duration-200 group-hover:translate-x-0.5">
          →
        </span>
      </span>
    </button>
  );
}

/** Two cards: sized from the screen, so they never run into the headline. */
function HeroArt() {
  return (
    <div className="hero-art mx-auto wide:mx-0" aria-hidden>
      <motion.div className="hero-back" initial={{ rotate: -4, y: 6, opacity: 0 }} animate={{ rotate: -14, y: 0, opacity: 1 }} transition={{ duration: 0.7 }}>
        <CardView card="7H" faceDown size="large" />
      </motion.div>
      <motion.div className="hero-front" initial={{ rotate: 0, y: 10, opacity: 0 }} animate={{ rotate: 11, y: 0, opacity: 1 }} transition={{ duration: 0.7, delay: 0.08 }}>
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

type RoomKind = 'match' | 'team' | 'tournament';

/** Play with friends: a one-on-one match, a team match or a knockout tournament. */
function CreateRoomSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const prefs = usePrefs();
  const [kind, setKind] = useState<RoomKind>('match');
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
    <Sheet open={open} onClose={onClose} label="Play with friends">
      <h2 className="font-display text-2xl">Play with friends</h2>
      <div className="mt-5 space-y-5">
        <NameField />
        <div>
          <span className="label">Format</span>
          <div className="mt-1.5">
            <Segmented
              label="Format"
              value={kind}
              onChange={setKind}
              options={[
                { value: 'match', label: '1 v 1' },
                { value: 'team', label: 'Teams' },
                { value: 'tournament', label: 'Tournament' },
              ]}
            />
          </div>
        </div>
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
