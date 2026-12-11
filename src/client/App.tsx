import { motion, MotionConfig } from 'motion/react';
import { useEffect } from 'react';
import { usePrefs } from './lib/prefs';
import { navigate, useLocation } from './lib/router';
import { Collection } from './screens/Collection';
import { Home } from './screens/Home';
import { Records } from './screens/Records';
import { Room } from './screens/Room';
import { Settings } from './screens/Settings';
import { SoloGame } from './screens/SoloGame';

export function App() {
  const prefs = usePrefs();
  const { segments } = useLocation();
  const motionMode = prefs.motion === 'reduced' ? 'always' : prefs.motion === 'full' ? 'never' : 'user';

  useEffect(() => {
    // Invitation links: /join/CODE
    if (segments[0] === 'join' && segments[1]) navigate(`/?join=${encodeURIComponent(segments[1])}`, { replace: true });
  }, [segments]);

  let screen;
  switch (segments[0]) {
    case undefined:
    case 'join':
      screen = <Home key={location.search} />;
      break;
    case 'play':
      screen = <SoloGame />;
      break;
    case 'r':
      screen = <Room key={segments[1]} code={(segments[1] ?? '').toUpperCase()} />;
      break;
    case 'records':
      screen = <Records />;
      break;
    case 'settings':
      screen = <Settings />;
      break;
    case 'collection':
      screen = <Collection />;
      break;
    default:
      screen = <NotFound />;
  }
  // A quick fade between screens. Opacity only, so fixed overlays inside keep their position.
  return (
    <MotionConfig reducedMotion={motionMode}>
      <motion.div key={segments[0] ?? 'home'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.22, ease: 'easeOut' }}>
        {screen}
      </motion.div>
    </MotionConfig>
  );
}

function NotFound() {
  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="font-display text-2xl">This page isn’t on the table.</p>
      <button className="btn btn-primary" onClick={() => navigate('/')}>
        Home
      </button>
    </div>
  );
}
