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

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const msg =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? `${error.name} ${error.message}`
        : String(error);
  const lower = msg.toLowerCase();
  return (
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('importing a module script failed') ||
    lower.includes('error loading dynamically imported module') ||
    lower.includes('chunkloaderror') ||
    lower.includes('loading chunk')
  );
}

/**
 * Triggers a single rate-limited reload (max once per 15 seconds) when a stale
 * hashed JS chunk fails to load after a fresh deployment.
 */
export function recoverFromChunkErrorOnce(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const lastTs = Number(window.sessionStorage.getItem(PRELOAD_RELOAD_GUARD_KEY) || '0');
    const now = Date.now();
    if (now - lastTs > 15_000) {
      window.sessionStorage.setItem(PRELOAD_RELOAD_GUARD_KEY, String(now));
      triggerSingleSafeReload();
      return true;
    }
    return false;
  } catch {
    triggerSingleSafeReload();
    return true;
  }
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
 * 1. Recovers once if a lazy chunk fails after a new deploy (`vite:preloadError` or `unhandledrejection`).
 * 2. Registers `/sw.js` in production with safe waiting->active coordination.
 * 3. Listens for `APP_SHELL_UPDATED` messages from the SW and notifies the UI.
 */
export function initServiceWorkerAndRecovery(): void {
  if (typeof window === 'undefined') return;

  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    recoverFromChunkErrorOnce();
  });

  window.addEventListener('unhandledrejection', (event) => {
    if (isChunkLoadError(event.reason)) {
      event.preventDefault();
      recoverFromChunkErrorOnce();
    }
  });

  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

  const hadControllerAtBoot = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadControllerAtBoot) return;
    recoverFromChunkErrorOnce();
  });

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
