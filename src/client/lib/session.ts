import { useSyncExternalStore } from 'react';
import { api } from './api';
import { getPrefs, onPrefsChange, setPrefs, type Prefs } from './prefs';

export interface Me {
  id: string;
  displayName: string;
  username: string | null;
  isGuest: boolean;
  preferences: Partial<Prefs>;
  createdAt: string;
}

let me: Me | null | undefined = undefined;
let loading: Promise<Me | null> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function set(next: Me | null) {
  me = next;
  if (next?.preferences && Object.keys(next.preferences).length) {
    const { name: _ignored, ...rest } = next.preferences;
    void _ignored;
    setPrefs({ ...rest, name: next.displayName || getPrefs().name }, { sync: false });
  } else if (next?.displayName && !getPrefs().name) setPrefs({ name: next.displayName }, { sync: false });
  emit();
}

export function refreshMe(): Promise<Me | null> {
  loading = api<{ user: Me | null }>('/me')
    .then((r) => {
      set(r.user);
      return r.user;
    })
    .catch(() => {
      set(null);
      return null;
    });
  return loading;
}

/** Creates a guest account on first use (server-side, cookie-based), or updates the display name. */
export async function ensureSession(name?: string): Promise<Me> {
  if (me === undefined) await (loading ?? refreshMe());
  if (!me) {
    const r = await api<{ user: Me }>('/auth/guest', { body: { name: name || getPrefs().name || 'Player', preferences: getPrefs() } });
    set(r.user);
    return r.user;
  }
  if (name && name !== me.displayName) {
    const r = await api<{ user: Me }>('/me', { method: 'PATCH', body: { displayName: name } });
    set(r.user);
  }
  return me!;
}

export async function setMe(user: Me | null) {
  set(user);
}

let syncTimer: ReturnType<typeof setTimeout> | undefined;
onPrefsChange((p) => {
  if (!me) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    void api('/me', { method: 'PATCH', body: { preferences: p, displayName: p.name || undefined } }).catch(() => undefined);
  }, 800);
});

export function useSession() {
  const current = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      if (me === undefined && !loading) void refreshMe();
      return () => listeners.delete(l);
    },
    () => me,
  );
  return { me: current, loading: current === undefined, ensure: ensureSession, refresh: refreshMe };
}
