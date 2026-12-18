import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { flushSave, init } from './store/store';
import './styles.css';

void init(`${import.meta.env.BASE_URL}rules.json`);

// שמירה מיידית כשעוזבים את הדף, כדי שה-debounce לא יאבד שינוי אחרון
window.addEventListener('pagehide', () => void flushSave());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') void flushSave();
});

if (import.meta.env.PROD) registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
