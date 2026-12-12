import '@fontsource/ibm-plex-sans-arabic/arabic-400.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-500.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css';
import '@fontsource/ibm-plex-sans-arabic/arabic-700.css';
import '@fontsource/ibm-plex-sans-arabic/latin-400.css';
import '@fontsource/ibm-plex-sans-arabic/latin-500.css';
import '@fontsource/ibm-plex-sans-arabic/latin-600.css';
import '@fontsource/ibm-plex-sans-arabic/latin-700.css';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import './index.css';
import { initServiceWorkerAndRecovery } from './lib/swUpdate';

declare global {
  interface Window {
    __AGENDA_BOOTED__?: boolean;
    __AGENDA_SHOW_BOOT_RECOVERY__?: (reason?: string) => void;
  }
}

initServiceWorkerAndRecovery();

try {
  const rootEl = document.getElementById('root');
  if (!rootEl) {
    throw new Error('Root element #root not found');
  }

  createRoot(rootEl).render(
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  );

  window.__AGENDA_BOOTED__ = true;

  // Clean one-time recovery query param if present
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('__r')) {
      url.searchParams.delete('__r');
      window.history.replaceState({}, '', url.toString());
    }
  } catch {
    // ignore history errors
  }
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  window.__AGENDA_SHOW_BOOT_RECOVERY__?.(msg);
}
