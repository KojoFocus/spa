import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BotDecision, BotMemory } from '../../ai/bot';
import { applyAction, dealerOf, needsShuffle, nextDealer, replay, RuleError, viewFor, type Action, type GameEvent, type MatchState } from '../../engine';
import { Table, type ActionInput } from '../components/Table';
import { Sheet, Toast, useToast } from '../components/ui';
import { usePrefs } from '../lib/prefs';
import { navigate } from '../lib/router';
import { play } from '../lib/sound';
import { LEVEL_LABEL, loadSolo, newSoloSave, queueResult, saveSolo, soloOptions, type SoloSave } from '../solo/store';

const HUMAN = 0 as const;
const BOT = 1 as const;

function botDelay(decision: BotDecision, state: MatchState, lastEvents: GameEvent[]): number {
  const a = decision.action;
  if (!a) return 0;
  const trickJustEnded = lastEvents.some((e) => e.type === 'trickWon');
  switch (a.type) {
    case 'play':
      return (trickJustEnded ? 1250 : 650) + Math.random() * 450 + (state.trick.cards.some(Boolean) ? 0 : 250);
    case 'dry':
      return trickJustEnded ? 1150 : 450;
    case 'ogban':
      return 900;
    case 'keep':
    case 'exchange':
    case 'requestBlind':
      return 900 + Math.random() * 400;
    case 'pickBlind':
      return 1100;
    default:
      return 600;
  }
}

export function SoloGame() {
  const [save, setSave] = useState<SoloSave | null>(() => loadSolo());
  useEffect(() => {
    if (!save) navigate('/', { replace: true });
  }, [save]);
  if (!save) return null;
  return <SoloMatch key={save.id} initial={save} onReplace={setSave} />;
}

function SoloMatch({ initial, onReplace }: { initial: SoloSave; onReplace: (s: SoloSave) => void }) {
  const prefs = usePrefs();
  const opts = useMemo(() => soloOptions(initial), [initial]);
  const saveRef = useRef<SoloSave>(initial);
  const [state, setState] = useState<MatchState>(() => {
    try {
      return replay(opts, initial.actions);
    } catch {
      return replay(opts, []);
    }
  });
  const [events, setEvents] = useState<{ seq: number; list: GameEvent[] }>({ seq: 0, list: [] });
  const [paused, setPaused] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [thinking, setThinking] = useState(false);
  // True while the table shows a shuffle, a deal or a dry: the computer waits for it, as a person would.
  const [busy, setBusy] = useState(false);
  // Before the player leads a trick, the computer may still declare a dry (it only does with three cards or fewer).
  // The player's lead waits until it has decided, so a dry is always on the table before the trick begins.
  const dryKey = `${state.round}:${state.tricks.length}`;
  const [dryChecked, setDryChecked] = useState<string | null>(null);
  const mayDry =
    state.phase === 'play' &&
    state.turn === HUMAN &&
    state.trick.cards.every((c) => c === null) &&
    !state.dry[BOT] &&
    state.hands[BOT].length > 0 &&
    state.hands[BOT].length <= 3;
  const holdForDry = mayDry && dryChecked !== dryKey;
  const toast = useToast();
  const workerRef = useRef<Worker | null>(null);
  const reqId = useRef(0);

  const commit = useCallback((next: MatchState, action: Action, evs: GameEvent[], memory?: BotMemory) => {
    const s = saveRef.current;
    const updated: SoloSave = { ...s, actions: [...s.actions, action], memory: memory ?? s.memory };
    if (next.phase === 'matchEnd' && !updated.finishedAt) {
      updated.finishedAt = Date.now();
      queueResult(updated);
    }
    saveRef.current = updated;
    saveSolo(updated);
    setState(next);
    setEvents({ seq: next.seq, list: evs });
  }, []);

  const onAction = useCallback(
    (a: ActionInput) => {
      try {
        const action = { ...a, seat: HUMAN } as Action;
        const r = applyAction(state, action);
        commit(r.state, action, r.events);
      } catch (e) {
        if (e instanceof RuleError) {
          toast.show(e.message);
          play('error');
        } else throw e;
      }
    },
    [state, commit, toast],
  );

  // Bot worker lifecycle.
  useEffect(() => {
    const w = new Worker(new URL('../solo/bot.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = w;
    return () => w.terminate();
  }, []);

  // Ask the bot whether it wants to act after every change.
  useEffect(() => {
    const w = workerRef.current;
    if (!w || paused || selecting || busy || state.phase === 'matchEnd') return;
    const id = ++reqId.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = performance.now();
    const view = viewFor(state, BOT);
    const onMessage = (e: MessageEvent<{ id: number; decision: BotDecision; memory: BotMemory }>) => {
      if (e.data.id !== id) return;
      const { decision, memory } = e.data;
      if (!decision.action) {
        setThinking(false);
        setDryChecked(`${state.round}:${state.tricks.length}`);
        saveRef.current = { ...saveRef.current, memory };
        return;
      }
      const wait = Math.max(0, botDelay(decision, state, events.list) - (performance.now() - started));
      timer = setTimeout(() => {
        if (reqId.current !== id) return;
        setThinking(false);
        try {
          const r = applyAction(state, decision.action!);
          commit(r.state, decision.action!, r.events, memory);
        } catch (err) {
          if (!(err instanceof RuleError)) throw err;
        }
      }, wait);
    };
    w.addEventListener('message', onMessage);
    setThinking(state.phase === 'play' && (state.turn === BOT || holdForDry));
    w.postMessage({ id, view, level: saveRef.current.difficulty, memory: saveRef.current.memory });
    return () => {
      w.removeEventListener('message', onMessage);
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, paused, selecting, busy, commit, events.list]);

  // When the computer is the first dealer, it shuffles and deals round 1.
  useEffect(() => {
    if (state.phase !== 'deal' || dealerOf(state) !== BOT || paused) return;
    const id = setTimeout(() => {
      const action: Action = { type: 'next', seat: BOT, shuffle: true };
      const r = applyAction(state, action);
      commit(r.state, action, r.events);
    }, 1100);
    return () => clearTimeout(id);
  }, [state, paused, commit]);

  const view = useMemo(() => viewFor(state, HUMAN), [state]);
  const names: [string, string] = [prefs.name || 'You', initial.names[1]];
  // The round winner deals. When the computer won, the player closes their review and the computer deals,
  // shuffling only when the stock is too low.
  const result = state.phase === 'roundEnd' ? state.lastResult : null;
  const botDeals = !!result && !result.decided && nextDealer(result) === BOT;
  const botDealsFirst = state.phase === 'deal' && dealerOf(state) === BOT;
  const botDeal = () => {
    const action: Action = { type: 'next', seat: BOT, shuffle: needsShuffle(state) };
    const r = applyAction(state, action);
    commit(r.state, action, r.events);
  };

  const rematch = () => {
    const s = newSoloSave(initial.target, initial.difficulty, prefs.name);
    saveSolo(s);
    onReplace(s);
  };
  const home = () => {
    if (state.phase === 'matchEnd') saveSolo(null);
    navigate('/');
  };
  const resign = () => {
    setPaused(false);
    onAction({ type: 'resign' });
  };

  return (
    <>
      <Table
        view={view}
        names={names}
        events={events}
        onAction={onAction}
        opponentThinking={thinking}
        canDeal={!botDeals && !botDealsFirst}
        onReady={botDeals ? botDeal : undefined}
        readyLabel="Next round"
        onSelecting={setSelecting}
        onBusy={setBusy}
        hold={holdForDry}
        onMenu={() => setPaused(true)}
        onRematch={rematch}
        onHome={home}
        top={
          <p className="text-center text-[11px] text-mist/70">
            {LEVEL_LABEL[initial.difficulty]} · {initial.names[1]}
          </p>
        }
      />
      <Sheet open={paused} onClose={() => setPaused(false)} label="Match paused">
        <h2 className="font-display text-2xl">Paused</h2>
        <p className="mt-1 text-sm text-mist">
          {names[0]} {state.scores[0]} – {state.scores[1]} {names[1]} · first to {state.target}
        </p>
        <div className="mt-5 grid gap-2">
          <button className="btn btn-primary" onClick={() => setPaused(false)}>
            Resume
          </button>
          <button className="btn" onClick={() => navigate('/')}>
            Home · keep this match
          </button>
          {state.phase !== 'matchEnd' && (
            <button className="btn btn-quiet" onClick={resign}>
              Resign match
            </button>
          )}
        </div>
      </Sheet>
      <Toast message={toast.message} onDone={toast.clear} />
    </>
  );
}
