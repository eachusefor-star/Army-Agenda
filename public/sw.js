const CACHE_VERSION = 'agenda-shell-v4';
const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

// Install: pre-cache ONLY static public app shell assets and activate immediately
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

// Handle explicit logout cache-purge command from the app
self.addEventListener('message', (event) => {
  const data = event.data;
  if (data && data.type === 'CLEAR_USER_CACHES') {
    event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
        .catch(() => {})
    );
  }
});

function isApiOrPrivateRequest(url, request) {
  if (request.method !== 'GET') return true;
  if (request.headers.has('Authorization') || request.headers.has('Cookie') || request.headers.has('apikey')) {
    return true;
  }
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws')) return true;
  if (
    url.hostname.endsWith('.supabase.co') ||
    url.hostname.endsWith('.supabase.in') ||
    url.pathname.includes('/auth/v1/') ||
    url.pathname.includes('/rest/v1/') ||
    url.pathname.includes('/realtime/v1/') ||
    url.pathname.includes('/storage/v1/')
  ) {
    return true;
  }
  if (url.searchParams.has('token') || url.searchParams.has('access_token') || url.searchParams.has('code')) {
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

  // Never cache authentication, Supabase, API, or user-specific requests — strictly network-only
  if (isApiOrPrivateRequest(url, request)) {
    event.respondWith(fetch(request));
    return;
  }

  // Navigation requests (HTML): network-first with cached app shell fallback for offline launch
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (
            response &&
            response.ok &&
            response.type === 'basic' &&
            !response.headers.get('Set-Cookie')
          ) {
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

  // Static public app shell assets (JS, CSS, icons): cache-first with background refresh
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
// Server-Side Web Push Handler — delivers native OS notifications even when
// the app, browser, and laptop are completely CLOSED.
// Uses a stable `tag` to prevent duplicate notification stacking.
// =============================================================================
self.addEventListener('push', (event) => {
  let payload = {
    title: 'أجندة اليوم',
    body: 'لديك إشعار جديد.',
    url: '/',
    tag: 'agenda-general',
    type: 'general',
    notificationId: '',
    renotify: true,
  };

  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        const safeUrl =
          typeof parsed.url === 'string' && parsed.url.startsWith('/') ? parsed.url : '/';
        payload = {
          title: typeof parsed.title === 'string' && parsed.title ? parsed.title : payload.title,
          body: typeof parsed.body === 'string' ? parsed.body : payload.body,
          url: safeUrl,
          tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : payload.tag,
          type: typeof parsed.type === 'string' ? parsed.type : 'general',
          notificationId:
            typeof parsed.notificationId === 'string' ? parsed.notificationId : '',
          renotify: typeof parsed.renotify === 'boolean' ? parsed.renotify : true,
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

  const isHighPriority = payload.type === 'reminder' || payload.type === 'mention';

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: payload.tag,
      dir: 'rtl',
      lang: 'ar',
      silent: !payload.renotify,
      renotify: payload.renotify,
      requireInteraction: isHighPriority,
      vibrate: payload.renotify
        ? isHighPriority
          ? [240, 100, 240, 100, 240]
          : [180, 90, 180]
        : undefined,
      data: {
        url: payload.url,
        notificationId: payload.notificationId,
      },
    })
  );
});

// Notification click handler: focus an open window or open the deep-link URL
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl =
    typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/';
  const notificationId =
    typeof data.notificationId === 'string' ? data.notificationId : '';

  let coldLaunchUrl = targetUrl;
  if (notificationId) {
    try {
      const parsed = new URL(targetUrl, self.location.origin);
      if (!parsed.searchParams.has('notif')) {
        parsed.searchParams.set('notif', notificationId);
      }
      coldLaunchUrl = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      coldLaunchUrl = targetUrl;
    }
  }

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (client.url.startsWith(self.location.origin) && 'focus' in client) {
            client.focus();
            client.postMessage({
              type: 'NOTIFICATION_NAVIGATE',
              url: targetUrl,
              notificationId,
            });
            return;
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(coldLaunchUrl);
        }
      })
  );
});
