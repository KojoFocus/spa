import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyDocumentPrefs } from './lib/prefs';
import { flushResults } from './solo/store';
import './styles.css';

applyDocumentPrefs();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
void flushResults();
window.addEventListener('online', () => void flushResults());
