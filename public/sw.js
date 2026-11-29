const CACHE_VERSION = 'agenda-shell-v2';
const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

// Install: pre-cache the app shell and activate immediately for seamless updates
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL_URLS))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

// Activate: remove outdated caches from older deployments and claim clients
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isApiOrPrivateRequest(url, request) {
  if (request.method !== 'GET') return true;
  if (request.headers.has('Authorization')) return true;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws')) return true;
  if (
    url.hostname.endsWith('.supabase.co') ||
    url.hostname.endsWith('.supabase.in') ||
    url.pathname.includes('/auth/v1/') ||
    url.pathname.includes('/rest/v1/') ||
    url.pathname.includes('/realtime/v1/')
  ) {
    return true;
  }
  return false;
}

function isStaticAsset(url) {
  return (
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/assets/') ||
      url.pathname.startsWith('/icons/') ||
      /\.(?:js|css|png|svg|ico|woff2?|webmanifest)$/i.test(url.pathname))
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Never cache authentication, Supabase, or API requests — always network-only
  if (isApiOrPrivateRequest(url, request)) {
    event.respondWith(fetch(request));
    return;
  }

  // Navigation requests (HTML): network-first with cached app shell fallback for offline launch
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const clone = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put('/index.html', clone)).catch(() => {});
          }
          return response;
        })
        .catch(() =>
          caches.match('/index.html').then((cached) => cached || caches.match('/'))
        )
    );
    return;
  }

  // Static app shell assets (JS, CSS, icons): cache-first with background refresh
  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => {
            if (response && response.ok && response.type === 'basic') {
              const clone = response.clone();
              caches.open(CACHE_VERSION).then((cache) => cache.put(request, clone)).catch(() => {});
            }
            return response;
          })
          .catch(() => cached);

        return cached || networkFetch;
      })
    );
  }
});

// =============================================================================
// Web Push Handler — delivers native OS notifications even when app is CLOSED
// =============================================================================
self.addEventListener('push', (event) => {
  let payload = {
    title: 'أجندة اليوم',
    body: 'فيه تحديث جديد في أجندة الفريق.',
    tab: 'dean',
    tag: `agenda-push-${Date.now()}`,
    urgent: false,
    eventId: '',
  };

  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: typeof parsed.title === 'string' && parsed.title ? parsed.title : payload.title,
          body: typeof parsed.body === 'string' ? parsed.body : payload.body,
          tab: parsed.tab === 'daily' || parsed.tab === 'notes' ? parsed.tab : 'dean',
          tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : payload.tag,
          urgent: Boolean(parsed.urgent),
          eventId: typeof parsed.eventId === 'string' ? parsed.eventId : '',
        };
      }
    }
  } catch {
    try {
      const text = event.data ? event.data.text() : '';
      if (text) payload.body = text;
    } catch {
      // keep defaults
    }
  }

  event.waitUntil(
    (async () => {
      // Show native OS notification (works when browser/app is closed or screen is locked)
      await self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        tag: payload.tag,
        dir: 'rtl',
        lang: 'ar',
        silent: false,
        renotify: true,
        requireInteraction: payload.urgent,
        vibrate: payload.urgent ? [250, 100, 250, 100, 250] : [180, 90, 180],
        data: {
          tab: payload.tab,
          eventId: payload.eventId,
          url: `/?tab=${encodeURIComponent(payload.tab)}`,
        },
      });

      // Inform any open tabs so they refresh data & avoid duplicate OS notifications
      const openClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of openClients) {
        client.postMessage({
          type: 'PUSH_RECEIVED',
          eventId: payload.eventId,
          tag: payload.tag,
          tab: payload.tab,
          title: payload.title,
          body: payload.body,
          urgent: payload.urgent,
        });
      }
    })()
  );
});

// Notification click handler: focus app window or open it directly on the target tab
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetTab =
    data.tab === 'daily' || data.tab === 'notes' ? data.tab : 'dean';
  const targetUrl = `/?tab=${encodeURIComponent(targetTab)}`;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          client.postMessage({ type: 'NOTIFICATION_NAVIGATE', tab: targetTab });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
