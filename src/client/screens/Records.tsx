import { useCallback, useEffect, useMemo, useState } from 'react';
import { BackButton, Segmented, Sheet, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { back, navigate } from '../lib/router';
import { useSession } from '../lib/session';
import { flushResults, LEVEL_LABEL } from '../solo/store';

interface MatchRow {
  id: string;
  mode: string;
  difficulty: string | null;
  target: number;
  rounds: number;
  endedAt: string;
  durationMs: number;
  forfeit: boolean;
  myScore: number;
  won: boolean;
  myDries: number;
  oppName: string;
  oppUserId: string | null;
  oppIsBot: boolean;
  oppScore: number;
}
interface Summary {
  played: number;
  won: number;
  lost: number;
  winRate: number;
  streak: { kind: 'W' | 'L' | null; length: number };
  bestWinStreak: number;
  driesWon: number;
  driesDeclared: number;
  ogbanCommitted: number;
  ogbanCaught: number;
  ogbanConceded: number;
}
interface Opponent {
  key: string;
  userId: string | null;
  name: string;
  isBot: boolean;
  difficulty: string | null;
  played: number;
  won: number;
}
interface TeamRec {
  id: string;
  myTeam: 'A' | 'B';
  names: { A: string; B: string };
  winner: string;
  tables: { A: number; B: number };
  points: { A: number; B: number };
  completedAt: string;
  members: { name: string; team: string }[];
}
interface TourRec {
  id: string;
  name: string;
  champion: string;
  finish: string;
  entryName: string;
  size: number;
  completedAt: string;
}
interface H2H {
  played: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  opponentName: string | null;
  leader: 'you' | 'them' | 'level';
}

const MODES = [
  { value: '', label: 'All' },
  { value: 'friend', label: 'Friends' },
  { value: 'computer', label: 'Computer' },
  { value: 'team', label: 'Team' },
  { value: 'tournament', label: 'Cup' },
];
const FINISH: Record<string, string> = { champion: 'Champion', final: 'Runner-up', semi: 'Semi-final', quarter: 'Quarter-final', 'round-of-16': 'Round of 16' };

export function Records() {
  const { me, loading } = useSession();
  const [mode, setMode] = useState('');
  const [opponent, setOpponent] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [team, setTeam] = useState('');
  const [tournament, setTournament] = useState('');
  const [data, setData] = useState<{ matches: MatchRow[]; summary: Summary } | null>(null);
  const [options, setOptions] = useState<{ opponents: Opponent[]; teams: TeamRec[]; tournaments: TourRec[] } | null>(null);
  const [h2h, setH2h] = useState<{ opp: Opponent; data: H2H } | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const query = useMemo(() => {
    const q = new URLSearchParams();
    if (mode) q.set('mode', mode);
    if (opponent) q.set('opponent', opponent);
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    if (team) q.set('team', team);
    if (tournament) q.set('tournament', tournament);
    return q.toString();
  }, [mode, opponent, from, to, team, tournament]);

  const load = useCallback(async () => {
    if (!me) return;
    setBusy(true);
    try {
      await flushResults();
      const [d, o] = await Promise.all([api<{ matches: MatchRow[]; summary: Summary }>(`/records?${query}&limit=100`), options ? Promise.resolve(options) : api<typeof options>('/records/options')]);
      setData(d);
      setOptions(o);
    } finally {
      setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const openH2H = async (o: Opponent) => {
    if (!o.userId) return;
    setH2h({ opp: o, data: await api<H2H>(`/records/h2h/${o.userId}`) });
  };
  const activeFilters = [opponent, from, to, team, tournament].filter(Boolean).length;

  if (loading)
    return (
      <div className="grid min-h-[100dvh] place-items-center">
        <Spinner />
      </div>
    );
  if (!me)
    return (
      <div className="mx-auto min-h-[100dvh] max-w-md px-6 safe-top">
        <BackButton onClick={() => back('/')} />
        <h1 className="mt-4 font-display text-3xl">My records</h1>
        <p className="mt-3 text-mist">Your records start with your first finished match. Play the computer or a friend to begin.</p>
        <button className="btn btn-primary mt-6" onClick={() => navigate('/')}>
          Play
        </button>
      </div>
    );

  const s = data?.summary;
  return (
    <div className="mx-auto min-h-[100dvh] max-w-md px-6 pb-12 safe-top">
      <BackButton onClick={() => back('/')} />
      <div className="mt-4 flex items-baseline justify-between">
        <h1 className="font-display text-3xl">My records</h1>
        <span className="text-sm text-mist">{me.displayName}</span>
      </div>

      {s && (
        <div className="mt-6 grid grid-cols-3 gap-2 text-center">
          <Stat label="Played" value={s.played} />
          <Stat label="Won" value={s.won} />
          <Stat label="Win rate" value={`${Math.round(s.winRate * 100)}%`} />
          <Stat label="Streak" value={s.streak.kind ? `${s.streak.length}${s.streak.kind}` : '–'} />
          <Stat label="Best run" value={s.bestWinStreak} />
          <Stat label="Dries won" value={s.driesWon} />
          <Stat label="Ogban caught" value={s.ogbanCaught} />
          <Stat label="Ogban against" value={s.ogbanConceded} />
          <Stat label="Lost" value={s.lost} />
        </div>
      )}
      {me.isGuest && (
        <p className="mt-4 rounded-2xl border border-gold/30 px-4 py-3 text-sm text-mist">
          You are playing as a guest.{' '}
          <button className="text-gold underline" onClick={() => navigate('/settings')}>
            Save your account
          </button>{' '}
          to keep these records on any device.
        </p>
      )}

      <div className="mt-8">
        <Segmented label="Game mode" value={mode} onChange={setMode} options={MODES} />
        <div className="mt-3 flex items-center justify-between">
          <button className="btn btn-sm" onClick={() => setFiltersOpen(true)}>
            Filters{activeFilters ? ` · ${activeFilters}` : ''}
          </button>
          <div className="flex gap-1">
            <a className="btn btn-quiet btn-sm" href={`/api/records/export?format=csv&${query}`}>
              CSV
            </a>
            <a className="btn btn-quiet btn-sm" href={`/api/records/export?format=json&${query}`}>
              JSON
            </a>
          </div>
        </div>
      </div>

      {options && options.opponents.some((o) => !o.isBot) && !opponent && (
        <section className="mt-6">
          <h2 className="label">Friends</h2>
          <div className="-mx-6 mt-2 flex gap-2 overflow-x-auto px-6 pb-1">
            {options.opponents
              .filter((o) => !o.isBot)
              .map((o) => (
                <button key={o.key} className="surface flex-none rounded-2xl px-4 py-2 text-left" onClick={() => void openH2H(o)}>
                  <p className="text-sm">{o.name}</p>
                  <p className="text-xs text-mist tabular">
                    {o.won}–{o.played - o.won}
                  </p>
                </button>
              ))}
          </div>
        </section>
      )}

      <section className="mt-6">
        <h2 className="label">Matches {busy && <Spinner className="ml-1 h-3 w-3" />}</h2>
        {data && !data.matches.length && <p className="mt-3 text-sm text-mist">No matches yet{activeFilters || mode ? ' for these filters' : ''}.</p>}
        <ul className="mt-2">
          {data?.matches.map((m) => (
            <li key={m.id} className="flex items-center justify-between border-b border-white/8 py-3">
              <div className="min-w-0">
                <p className="truncate">
                  <span className={m.won ? 'text-gold' : 'text-mist'}>{m.won ? 'Won' : 'Lost'}</span> vs {m.oppName}
                  {m.oppIsBot && m.difficulty ? <span className="text-mist"> · {LEVEL_LABEL[m.difficulty as keyof typeof LEVEL_LABEL]}</span> : ''}
                </p>
                <p className="text-xs text-mist">
                  {new Date(m.endedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} · {m.rounds} rounds ·{' '}
                  {Math.max(1, Math.round(m.durationMs / 60000))} min{m.forfeit ? ' · forfeit' : ''}
                  {m.myDries ? ` · ${m.myDries} dry` : ''}
                </p>
              </div>
              <span className="ml-3 text-lg font-semibold tabular">
                {m.myScore}–{m.oppScore}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {options && options.teams.length > 0 && !mode && (
        <section className="mt-8">
          <h2 className="label">Team matches</h2>
          <ul className="mt-2">
            {options.teams.slice(0, 10).map((t) => {
              const won = t.winner === t.myTeam;
              return (
                <li key={t.id} className="border-b border-white/8 py-3">
                  <p>
                    <span className={won ? 'text-gold' : 'text-mist'}>{t.winner === 'draw' ? 'Draw' : won ? 'Won' : 'Lost'}</span> · {t.names.A} {t.tables.A}–
                    {t.tables.B} {t.names.B}
                  </p>
                  <p className="text-xs text-mist">
                    {t.members.map((m) => m.name).join(', ')} · {new Date(t.completedAt).toLocaleDateString()}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {options && options.tournaments.length > 0 && !mode && (
        <section className="mt-8">
          <h2 className="label">Tournaments</h2>
          <ul className="mt-2">
            {options.tournaments.slice(0, 10).map((t) => (
              <li key={t.id} className="border-b border-white/8 py-3">
                <p>
                  <span className={t.finish === 'champion' ? 'text-gold' : ''}>{FINISH[t.finish] ?? t.finish}</span> · {t.name}
                </p>
                <p className="text-xs text-mist">
                  Champion {t.champion} · {t.size} places · {new Date(t.completedAt).toLocaleDateString()}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Sheet open={filtersOpen} onClose={() => setFiltersOpen(false)} label="Filters">
        <h2 className="text-xl font-medium">Filters</h2>
        <div className="mt-4 space-y-4">
          <label className="block">
            <span className="label">Opponent</span>
            <select className="field mt-1.5" value={opponent} onChange={(e) => setOpponent(e.target.value)}>
              <option value="">Anyone</option>
              {options?.opponents.map((o) => (
                <option key={o.key} value={o.key ?? ''}>
                  {o.isBot ? `Computer · ${LEVEL_LABEL[o.difficulty as keyof typeof LEVEL_LABEL] ?? o.difficulty}` : o.name} ({o.played})
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="label">From</span>
              <input type="date" className="field mt-1.5" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="block">
              <span className="label">To</span>
              <input type="date" className="field mt-1.5" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
          {options && options.teams.length > 0 && (
            <label className="block">
              <span className="label">Team match</span>
              <select className="field mt-1.5" value={team} onChange={(e) => setTeam(e.target.value)}>
                <option value="">Any</option>
                {options.teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.names.A} v {t.names.B} · {new Date(t.completedAt).toLocaleDateString()}
                  </option>
                ))}
              </select>
            </label>
          )}
          {options && options.tournaments.length > 0 && (
            <label className="block">
              <span className="label">Tournament</span>
              <select className="field mt-1.5" value={tournament} onChange={(e) => setTournament(e.target.value)}>
                <option value="">Any</option>
                {options.tournaments.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="mt-6 flex gap-2">
          <button
            className="btn btn-quiet flex-1"
            onClick={() => {
              setOpponent('');
              setFrom('');
              setTo('');
              setTeam('');
              setTournament('');
            }}
          >
            Clear
          </button>
          <button className="btn btn-primary flex-1" onClick={() => setFiltersOpen(false)}>
            Show results
          </button>
        </div>
      </Sheet>

      <Sheet open={!!h2h} onClose={() => setH2h(null)} label="Head to head">
        {h2h && (
          <div className="text-center">
            <p className="label">Head to head</p>
            <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-4">
              <div>
                <p className="text-sm text-mist">{me.displayName}</p>
                <p className={`text-5xl font-semibold tabular ${h2h.data.leader === 'you' ? 'text-gold' : ''}`}>{h2h.data.wins}</p>
              </div>
              <span className="text-mist">–</span>
              <div>
                <p className="text-sm text-mist">{h2h.opp.name}</p>
                <p className={`text-5xl font-semibold tabular ${h2h.data.leader === 'them' ? 'text-gold' : ''}`}>{h2h.data.losses}</p>
              </div>
            </div>
            <p className="mt-4 text-sm text-mist">
              {h2h.data.leader === 'level'
                ? 'All square'
                : h2h.data.leader === 'you'
                  ? `You lead after ${h2h.data.played} matches`
                  : `${h2h.opp.name} leads after ${h2h.data.played} matches`}{' '}
              · points {h2h.data.pointsFor}–{h2h.data.pointsAgainst}
            </p>
            <button
              className="btn mt-5"
              onClick={() => {
                setOpponent(h2h.opp.key);
                setH2h(null);
              }}
            >
              Show these matches
            </button>
          </div>
        )}
      </Sheet>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="surface rounded-2xl px-2 py-3">
      <p className="text-2xl font-semibold tabular">{value}</p>
      <p className="mt-0.5 text-[11px] text-mist">{label}</p>
    </div>
  );
}
