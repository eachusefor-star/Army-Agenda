const CACHE_VERSION = 'agenda-shell-v5';
const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

// Install: pre-cache static public app shell assets.
// Only skip waiting automatically on first install (no existing controller);
// on updates, wait for the client's SKIP_WAITING message so active tabs never hit chunk mismatches.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL_URLS))
      .catch(() => {})
      .then(() => {
        if (!self.registration.active) {
          return self.skipWaiting();
        }
      })
  );
});

// Activate: remove outdated caches from older deployments and claim clients cleanly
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

// Handle explicit commands from the app (logout cache purge & safe update activation)
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type === 'CLEAR_USER_CACHES') {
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

function isHashedBuildAsset(url) {
  return url.origin === self.location.origin && url.pathname.startsWith('/assets/');
}

function isStaticAsset(url) {
  return (
    url.origin === self.location.origin &&
    (url.pathname.startsWith('/assets/') ||
      url.pathname.startsWith('/icons/') ||
      /\.(?:js|mjs|css|png|svg|ico|woff2?|webmanifest)$/i.test(url.pathname))
  );
}

// Guard against SPA rewrite poisoning: never cache an HTML fallback under a JS/CSS/font/image URL
function isValidAssetResponse(url, response) {
  if (!response || !response.ok || response.type !== 'basic') return false;
  const ct = (response.headers.get('content-type') || '').toLowerCase();
  const path = url.pathname.toLowerCase();

  if (path.endsWith('.js') || path.endsWith('.mjs')) {
    return ct.includes('javascript') || ct.includes('ecmascript');
  }
  if (path.endsWith('.css')) {
    return ct.includes('text/css');
  }
  if (path.endsWith('.woff2') || path.endsWith('.woff')) {
    return !ct.includes('text/html');
  }
  if (path.endsWith('.png') || path.endsWith('.svg') || path.endsWith('.ico')) {
    return !ct.includes('text/html');
  }
  if (path.endsWith('.webmanifest')) {
    return ct.includes('json') || ct.includes('manifest');
  }
  return !ct.includes('text/html');
}

function isValidHtmlResponse(response) {
  if (!response || !response.ok || response.type !== 'basic') return false;
  if (response.headers.get('Set-Cookie')) return false;
  const ct = (response.headers.get('content-type') || '').toLowerCase();
  return ct.includes('text/html');
}

async function notifyClientsOfShellUpdate() {
  try {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: false });
    for (const client of clients) {
      client.postMessage({ type: 'APP_SHELL_UPDATED' });
    }
  } catch {
    // ignore client messaging errors
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Never cache authentication, Supabase, API, or user-specific requests — strictly network-only
  if (isApiOrPrivateRequest(url, request)) {
    event.respondWith(fetch(request));
    return;
  }

  // Navigation requests (HTML): Stale-While-Revalidate for instant app shell open,
  // with background revalidation & update notification when a newer deployment is detected.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_VERSION);
        const cached = (await cache.match('/index.html')) || (await cache.match('/'));

        const revalidatePromise = fetch('/index.html', { cache: 'no-cache' })
          .then(async (networkResponse) => {
            if (!isValidHtmlResponse(networkResponse)) {
              return networkResponse;
            }
            const responseForCache = networkResponse.clone();
            const freshText = await networkResponse.clone().text().catch(() => null);
            const cachedText = cached ? await cached.clone().text().catch(() => null) : null;

            await cache.put('/index.html', responseForCache).catch(() => {});

            // If we served an older cached shell and the server now has a newer build, inform the page
            if (cached && freshText && cachedText && freshText !== cachedText) {
              await notifyClientsOfShellUpdate();
            }
            return networkResponse;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(revalidatePromise);
          return cached;
        }

        const fresh = await revalidatePromise;
        return fresh || fetch(request);
      })()
    );
    return;
  }

  // Content-hashed Vite build assets (/assets/*.js, .css, .woff2): Cache-First (immutable)
  if (isHashedBuildAsset(url)) {
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;

        const response = await fetch(request);
        if (isValidAssetResponse(url, response)) {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      })
    );
    return;
  }

  // Other local static assets (icons, manifest): Stale-While-Revalidate with MIME guard
  if (isStaticAsset(url)) {
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(request);
        const networkFetch = fetch(request)
          .then((response) => {
            if (isValidAssetResponse(url, response)) {
              cache.put(request, response.clone()).catch(() => {});
            }
            return response;
          })
          .catch(() => cached);

        if (cached) {
          event.waitUntil(networkFetch);
          return cached;
        }
        return networkFetch;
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
