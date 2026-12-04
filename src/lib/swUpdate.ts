const PRELOAD_RELOAD_GUARD_KEY = 'agenda-preload-reload-ts';
const UPDATE_EVENT_NAME = 'agenda-sw-update-available';

let activeRegistration: ServiceWorkerRegistration | null = null;
let reloadScheduled = false;

function dispatchUpdateAvailable(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(UPDATE_EVENT_NAME));
}

function triggerSingleSafeReload(): void {
  if (reloadScheduled || typeof window === 'undefined') return;
  reloadScheduled = true;
  window.location.reload();
}

/**
 * Activate a waiting Service Worker (or reload cleanly when a fresher app shell
 * was cached in the background). Safe to invoke from a UI button or toast action.
 */
export function applyPendingAppUpdate(): void {
  if (typeof window === 'undefined') return;
  const waiting = activeRegistration?.waiting;
  if (waiting) {
    waiting.postMessage({ type: 'SKIP_WAITING' });
    // Fallback in case controllerchange doesn't fire within 1.5s
    window.setTimeout(() => {
      triggerSingleSafeReload();
    }, 1500);
    return;
  }
  triggerSingleSafeReload();
}

/**
 * Subscribe to app-shell / Service Worker update notifications.
 * Returns an unsubscribe function.
 */
export function onAppUpdateAvailable(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => listener();
  window.addEventListener(UPDATE_EVENT_NAME, handler);
  return () => window.removeEventListener(UPDATE_EVENT_NAME, handler);
}

/**
 * Initializes safe PWA Service Worker lifecycle + Vite dynamic chunk recovery:
 * 1. Recovers once if a lazy chunk fails after a new deploy (`vite:preloadError`).
 * 2. Registers `/sw.js` in production with safe waiting->active coordination.
 * 3. Listens for `APP_SHELL_UPDATED` messages from the stale-while-revalidate SW
 *    and notifies the UI so users never stay stuck on an old version.
 */
export function initServiceWorkerAndRecovery(): void {
  if (typeof window === 'undefined') return;

  // Recover cleanly once if a lazy-loaded JS chunk 404s / returns HTML after a new Vercel deploy
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    try {
      const lastTs = Number(window.sessionStorage.getItem(PRELOAD_RELOAD_GUARD_KEY) || '0');
      const now = Date.now();
      if (now - lastTs > 15_000) {
        window.sessionStorage.setItem(PRELOAD_RELOAD_GUARD_KEY, String(now));
        triggerSingleSafeReload();
      }
    } catch {
      triggerSingleSafeReload();
    }
  });

  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

  const hadControllerAtBoot = Boolean(navigator.serviceWorker.controller);

  // When a newly activated SW takes control after SKIP_WAITING, reload once cleanly
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadControllerAtBoot) return;
    triggerSingleSafeReload();
  });

  // Listen for background app-shell refresh signals from sw.js
  navigator.serviceWorker.addEventListener('message', (event) => {
    const data = event.data as { type?: string } | null;
    if (data?.type === 'APP_SHELL_UPDATED') {
      dispatchUpdateAvailable();
    }
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        activeRegistration = registration;

        if (registration.waiting && navigator.serviceWorker.controller) {
          dispatchUpdateAvailable();
        }

        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              dispatchUpdateAvailable();
            }
          });
        });

        // Check for updated deployments whenever the user returns to the app
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            void registration.update().catch(() => {});
          }
        });
      })
      .catch(() => {
        // Ignore registration errors in restricted/unsupported environments
      });
  });
}
