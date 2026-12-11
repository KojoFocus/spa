import { CardView } from '../components/CardView';
import { BackButton } from '../components/ui';
import { setPrefs, THEME_LABEL, THEMES, usePrefs } from '../lib/prefs';
import { back } from '../lib/router';
import { play } from '../lib/sound';

export function Collection() {
  const prefs = usePrefs();
  return (
    <div className="mx-auto min-h-[100dvh] max-w-md px-6 safe-top safe-bottom">
      <BackButton onClick={() => back('/')} />
      <h1 className="mt-4 font-display text-3xl">Card collection</h1>
      <p className="mt-1 text-sm text-mist">Choose the back of your cards. Faces stay classic for readability.</p>
      <div className="mt-8 grid grid-cols-3 gap-x-4 gap-y-6">
        {THEMES.map((t) => (
          <button
            key={t}
            className={`flex flex-col items-center gap-2 rounded-2xl p-2 transition ${prefs.theme === t ? 'bg-white/8 ring-1 ring-gold' : ''}`}
            aria-pressed={prefs.theme === t}
            onClick={() => {
              setPrefs({ theme: t });
              play('select');
            }}
          >
            <span className="relative block" style={{ ['--card-w' as string]: '70px' }}>
              <span className={`card face-down block`}>
                <span className={`card-back back-${t}`} />
              </span>
            </span>
            <span className={`text-sm ${prefs.theme === t ? 'text-gold' : 'text-mist'}`}>{THEME_LABEL[t]}</span>
          </button>
        ))}
      </div>
      <div className="mt-10 flex items-end justify-center gap-2">
        <CardView card="AH" />
        <CardView card="6S" />
        <CardView card={null} />
      </div>
      <p className="mt-6 text-center text-xs text-mist">Original Ghanaian artwork is on the way.</p>
    </div>
  );
}
