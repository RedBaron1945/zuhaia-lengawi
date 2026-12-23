import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerSW } from 'virtual:pwa-register';
import { installGlobalErrorHandlers } from './services/errorLogger';

// Install global error & unhandled promise rejection listeners for Tech Support diagnostics
installGlobalErrorHandlers();

// Auto-reload once if a lazy-loaded chunk from an older deployment is missing
window.addEventListener('vite:preloadError', (event) => {
  try {
    const lastReload = Number(sessionStorage.getItem('chunk_reload_at') || 0);
    if (lastReload && Date.now() - lastReload < 30_000) return;
    sessionStorage.setItem('chunk_reload_at', String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

// Register PWA service worker with auto-update
registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(<App />);
