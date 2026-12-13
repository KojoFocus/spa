import type { BotMemory, Difficulty } from '../../ai/bot';
import { newBotMemory } from '../../ai/bot';
import { CURRENT_RULESET, replayUnder, rulesSteps, type MatchState, type RulesMarks } from '../../engine';
import type { Action } from '../../engine/types';
import { api } from '../lib/api';
import { ensureSession } from '../lib/session';

/** Saves keep the rules they were played under (`RulesMarks`), so a rule change never alters earlier scores. */
export interface SoloSave extends RulesMarks {
  v: 2;
  id: string;
  seed: number;
  target: number;
  difficulty: Difficulty;
  actions: Action[];
  memory: BotMemory;
  names: [string, string];
  startedAt: number;
  finishedAt?: number;
  /** `dealer`: the match opened with the first dealer shuffling and dealing. Older saves were dealt at once. */
  opening?: 'dealer';
}

/**
 * Rebuilds a match from its log, under the rules each part was played with. The server's replay check does the same.
 * `actions` defaults to the whole log.
 */
export function replaySolo(s: SoloSave, actions: readonly Action[] = s.actions): MatchState {
  return replayUnder({ target: s.target, seed: s.seed, opening: s.opening ?? 'dealt' }, actions, rulesSteps(s)).state;
}

const CURRENT = 'spa.solo.current';
const PENDING = 'spa.solo.pending';

export const BOT_NAMES: Record<Difficulty, string> = {
  beginner: 'Ama',
  intermediate: 'Kofi',
  expert: 'Yaa',
  master: 'Nana',
};
export const LEVEL_LABEL: Record<Difficulty, string> = {
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  expert: 'Expert',
  master: 'Master',
};

export function newSoloSave(target: number, difficulty: Difficulty, myName: string): SoloSave {
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  return {
    v: 2,
    id: crypto.randomUUID(),
    seed,
    target,
    difficulty,
    actions: [],
    memory: newBotMemory(),
    names: [myName || 'You', BOT_NAMES[difficulty]],
    startedAt: Date.now(),
    opening: 'dealer',
    ruleset: CURRENT_RULESET,
  };
}

export function loadSolo(): SoloSave | null {
  try {
    const raw = localStorage.getItem(CURRENT);
    if (!raw) return null;
    const s = JSON.parse(raw) as SoloSave;
    if (s.v !== 2) return null;
    // A match begun under older rules moves to the current ones from its next action: its scores so far stand.
    if (s.ruleset !== CURRENT_RULESET) {
      try {
        replaySolo(s);
        s.rulesLog = [...rulesSteps(s), { from: s.actions.length, ruleset: CURRENT_RULESET }];
        s.ruleset = CURRENT_RULESET;
        delete s.rulesFrom;
      } catch {
        /* an unreadable log: leave it as it is */
      }
    }
    return s;
  } catch {
    return null;
  }
}

export function saveSolo(s: SoloSave | null) {
  try {
    if (s) localStorage.setItem(CURRENT, JSON.stringify(s));
    else localStorage.removeItem(CURRENT);
  } catch {
    /* storage full or unavailable */
  }
}

/** Queues a finished solo match for upload; the server verifies it by replaying the action log. */
export function queueResult(s: SoloSave) {
  try {
    const list = JSON.parse(localStorage.getItem(PENDING) || '[]') as SoloSave[];
    if (!list.some((x) => x.id === s.id)) list.push(s);
    localStorage.setItem(PENDING, JSON.stringify(list.slice(-50)));
  } catch {
    /* ignore */
  }
  void flushResults();
}

let flushing = false;
export async function flushResults() {
  if (flushing) return;
  flushing = true;
  try {
    const list = JSON.parse(localStorage.getItem(PENDING) || '[]') as SoloSave[];
    if (!list.length) return;
    // Solo results belong to a (guest) account so they follow the player across devices once saved.
    await ensureSession();
    const left: SoloSave[] = [];
    for (const s of list) {
      try {
        await api('/solo/results', {
          body: {
            id: s.id,
            seed: s.seed,
            target: s.target,
            opening: s.opening,
            ruleset: s.ruleset,
            rulesFrom: s.rulesFrom,
            rulesLog: s.rulesLog,
            difficulty: s.difficulty,
            actions: s.actions,
            opponentName: s.names[1],
            startedAt: s.startedAt,
            finishedAt: s.finishedAt ?? Date.now(),
          },
        });
      } catch (e) {
        const status = (e as { status?: number }).status ?? 0;
        // Keep it for later unless the server rejected it as invalid.
        if (status === 0 || status >= 500 || status === 401 || status === 429) left.push(s);
      }
    }
    localStorage.setItem(PENDING, JSON.stringify(left));
  } catch {
    /* ignore */
  } finally {
    flushing = false;
  }
}
