import { useSyncExternalStore } from 'react';
import type { Difficulty } from '../../ai/bot';

export const THEMES = ['classic', 'kente', 'adinkra', 'woven', 'minimal'] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_LABEL: Record<Theme, string> = {
  classic: 'Classic',
  kente: 'Kente',
  adinkra: 'Adinkra',
  woven: 'Woven',
  minimal: 'Minimal',
};

export interface Prefs {
  name: string;
  theme: Theme;
  sound: boolean;
  victorySound: boolean;
  motion: 'system' | 'reduced' | 'full';
  difficulty: Difficulty;
  target: number;
  teamSize: 2 | 3 | 4;
  teamFormat: 'wins' | 'points';
}

const KEY = 'spa.prefs.v2';
const DEFAULTS: Prefs = {
  name: '',
  theme: 'classic',
  sound: true,
  victorySound: true,
  motion: 'system',
  difficulty: 'intermediate',
  target: 20,
  teamSize: 2,
  teamFormat: 'wins',
};

function load(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    const legacyTheme = localStorage.getItem('spaTheme');
    const p = { ...DEFAULTS, ...(raw ? JSON.parse(raw) : {}) } as Prefs;
    if (!raw && legacyTheme && (THEMES as readonly string[]).includes(legacyTheme)) p.theme = legacyTheme as Theme;
    if (!(THEMES as readonly string[]).includes(p.theme)) p.theme = 'classic';
    return p;
  } catch {
    return { ...DEFAULTS };
  }
}

let current = load();
const listeners = new Set<() => void>();
type SyncFn = (p: Prefs) => void;
let syncer: SyncFn | null = null;

export function getPrefs(): Prefs {
  return current;
}

export function setPrefs(patch: Partial<Prefs>, opts: { sync?: boolean } = {}) {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* storage unavailable */
  }
  applyDocumentPrefs();
  listeners.forEach((l) => l());
  if (opts.sync !== false) syncer?.(current);
}

/** Registers a callback that saves preferences to the player's account. */
export function onPrefsChange(fn: SyncFn) {
  syncer = fn;
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

export function reducedMotion(): boolean {
  if (current.motion === 'reduced') return true;
  if (current.motion === 'full') return false;
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function applyDocumentPrefs() {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.reducedMotion = String(reducedMotion());
  document.documentElement.dataset.theme = current.theme;
}
