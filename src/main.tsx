import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { registerSW } from 'virtual:pwa-register';
import { installGlobalErrorHandlers } from './services/errorLogger';

// Install global error & unhandled promise rejection listeners for Tech Support diagnostics
installGlobalErrorHandlers();

// Register PWA service worker with auto-update
registerSW({ immediate: true });

createRoot(document.getElementById('root')!).render(<App />);
