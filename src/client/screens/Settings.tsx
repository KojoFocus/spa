import { useState, type ReactNode } from 'react';
import { RulesSheet } from '../components/Rules';
import { BackButton, Segmented, Spinner, Toast, useToast } from '../components/ui';
import { api } from '../lib/api';
import { setPrefs, usePrefs } from '../lib/prefs';
import { back, navigate } from '../lib/router';
import { setMe, useSession, type Me } from '../lib/session';

export function Settings() {
  const prefs = usePrefs();
  const [rules, setRules] = useState(false);
  return (
    <div className="mx-auto min-h-[100dvh] max-w-md px-6 pb-10 safe-top">
      <BackButton onClick={() => back('/')} />
      <h1 className="mt-4 font-display text-3xl">Settings</h1>

      <Section title="Player">
        <label className="block">
          <span className="label">Display name</span>
          <input className="field mt-1.5" maxLength={24} value={prefs.name} onChange={(e) => setPrefs({ name: e.target.value })} />
        </label>
      </Section>

      <Account />

      <Section title="Sound and motion">
        <Toggle label="Card sounds" checked={prefs.sound} onChange={(v) => setPrefs({ sound: v })} />
        <Toggle label="Victory fanfare" checked={prefs.victorySound} onChange={(v) => setPrefs({ victorySound: v })} disabled={!prefs.sound} />
        <div className="mt-3">
          <span className="label">Animation</span>
          <div className="mt-1.5">
            <Segmented
              label="Animation"
              value={prefs.motion}
              onChange={(m) => setPrefs({ motion: m })}
              options={[
                { value: 'system', label: 'System' },
                { value: 'full', label: 'Full' },
                { value: 'reduced', label: 'Reduced' },
              ]}
            />
          </div>
        </div>
      </Section>

      <Section title="Game">
        <div className="grid gap-2">
          <button className="btn w-full" onClick={() => setRules(true)}>
            How to play
          </button>
          <button className="btn w-full" onClick={() => navigate('/collection')}>
            Card collection
          </button>
        </div>
      </Section>
      <RulesSheet open={rules} onClose={() => setRules(false)} />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="label mb-3">{title}</h2>
      {children}
    </section>
  );
}

function Toggle({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`flex min-h-12 items-center justify-between border-b border-white/8 ${disabled ? 'opacity-40' : ''}`}>
      <span>{label}</span>
      <input type="checkbox" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="relative h-7 w-12 rounded-full bg-white/15 transition peer-checked:bg-gold peer-focus-visible:outline-2 peer-focus-visible:outline-gold after:absolute after:top-1 after:left-1 after:h-5 after:w-5 after:rounded-full after:bg-cream after:transition peer-checked:after:translate-x-5" />
    </label>
  );
}

function Account() {
  const { me, loading } = useSession();
  const [mode, setMode] = useState<'none' | 'register' | 'login' | 'link'>('none');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [linkCode, setLinkCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const prefs = usePrefs();

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.show((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const register = () =>
    run(async () => {
      if (!me) await api('/auth/guest', { body: { name: prefs.name || 'Player', preferences: prefs } });
      const r = await api<{ user: Me }>('/auth/register', { body: { username, password } });
      await setMe(r.user);
      setMode('none');
      toast.show('Account saved');
    });
  const login = () =>
    run(async () => {
      const r = await api<{ user: Me }>('/auth/login', { body: { username, password } });
      await setMe(r.user);
      setMode('none');
      toast.show(`Welcome back, ${r.user.displayName}`);
    });
  const submitLink = () =>
    run(async () => {
      const r = await api<{ user: Me }>('/auth/link', { body: { code } });
      await setMe(r.user);
      setMode('none');
      toast.show(`Signed in as ${r.user.displayName}`);
    });
  const makeLink = () =>
    run(async () => {
      const r = await api<{ code: string }>('/auth/link-code', { body: {} });
      setLinkCode(r.code);
    });
  const logout = () =>
    run(async () => {
      await api('/auth/logout', { body: {} });
      await setMe(null);
    });

  return (
    <Section title="Account">
      {loading ? (
        <Spinner />
      ) : (
        <div className="surface rounded-2xl p-4">
          <p className="text-sm">
            {me ? (me.isGuest ? 'Playing as a guest.' : `Signed in as ${me.username}.`) : 'Not signed in. Records start when you play online or finish a match.'}
          </p>
          {me?.isGuest && <p className="mt-1 text-xs text-mist">Save your account to keep your records and use them on other devices.</p>}
          {mode === 'none' && (
            <div className="mt-3 flex flex-wrap gap-2">
              {(!me || me.isGuest) && (
                <button className="btn btn-primary btn-sm" onClick={() => setMode('register')}>
                  Save account
                </button>
              )}
              {(!me || me.isGuest) && (
                <button className="btn btn-sm" onClick={() => setMode('login')}>
                  Sign in
                </button>
              )}
              {me && !me.isGuest && (
                <button className="btn btn-sm" onClick={makeLink} disabled={busy}>
                  Add a device
                </button>
              )}
              <button className="btn btn-sm" onClick={() => setMode('link')}>
                Use a device code
              </button>
              {me && !me.isGuest && (
                <button className="btn btn-quiet btn-sm" onClick={logout}>
                  Sign out
                </button>
              )}
            </div>
          )}
          {linkCode && (
            <p className="mt-3 text-sm">
              On your other device, open Settings → Use a device code and enter{' '}
              <strong className="font-mono text-lg tracking-widest text-gold">{linkCode}</strong>. It works once, for 10 minutes.
            </p>
          )}
          {(mode === 'register' || mode === 'login') && (
            <form
              className="mt-3 space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                void (mode === 'register' ? register() : login());
              }}
            >
              <input className="field" placeholder="Username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
              <input
                className="field"
                placeholder="Password (8+ characters)"
                type="password"
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <div className="flex gap-2">
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => setMode('none')}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                  {mode === 'register' ? 'Save account' : 'Sign in'}
                </button>
              </div>
              {mode === 'login' && me?.isGuest && <p className="text-xs text-mist">Your guest records will be merged into this account.</p>}
            </form>
          )}
          {mode === 'link' && (
            <form
              className="mt-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void submitLink();
              }}
            >
              <input
                className="field tracking-widest uppercase"
                placeholder="Device code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
              <button className="btn btn-primary btn-sm" disabled={busy}>
                Sign in
              </button>
            </form>
          )}
        </div>
      )}
      <Toast message={toast.message} onDone={toast.clear} />
    </Section>
  );
}
