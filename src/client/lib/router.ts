import { useSyncExternalStore } from 'react';

/** Minimal history router: one level of paths plus query parameters. */
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
if (typeof window !== 'undefined') window.addEventListener('popstate', notify);

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (to === location.pathname + location.search) return;
  if (opts.replace) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  notify();
  window.scrollTo(0, 0);
}

export function back(fallback = '/') {
  if (history.length > 1 && document.referrer.startsWith(location.origin)) history.back();
  else navigate(fallback, { replace: true });
}

let snapshot = '';
function getSnapshot() {
  const s = location.pathname + location.search;
  if (s !== snapshot) snapshot = s;
  return snapshot;
}

export function useLocation(): { path: string; query: URLSearchParams; segments: string[] } {
  const href = useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, getSnapshot);
  const url = new URL(href, 'http://x');
  return { path: url.pathname, query: url.searchParams, segments: url.pathname.split('/').filter(Boolean) };
}
