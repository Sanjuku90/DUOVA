const CACHE_NAME = 'duova-shell-v51';
const SHELL_ASSETS = [
  '/',
  '/styles.css',
  '/cards.js',
  '/duova-crypto.js',
  '/duova-export.js',
  '/duova-qr.js',
  '/duova-native.js',
  '/duova-telemetry.js',
  '/liquid-glass.js',
  '/liquid-glass-boot.js',
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png'
];

function safeLocalPath(rawUrl) {
  if (typeof rawUrl !== 'string') return '/';
  if (rawUrl.startsWith('/') && !rawUrl.startsWith('//')) return rawUrl;
  try {
    const u = new URL(rawUrl, self.location.origin);
    if (u.origin === self.location.origin) return u.pathname + u.search + u.hash;
  } catch {
    // Fallback to root
  }
  return '/';
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim()).then(() =>
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
        for (const client of clients) {
          try { client.postMessage({ type: 'duova-sw-updated', cache: CACHE_NAME }); } catch {}
        }
      })
    )
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (/^ais-(dev|pre)-/.test(url.hostname)) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ludo') || url.pathname.startsWith('/pool')) return;

  if (req.mode === 'navigate') {
    if (url.pathname !== '/') return;
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/', copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => (await caches.match('/')) || Response.error())
    );
    return;
  }

  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => (await caches.match(req)) || Response.error())
  );
});

self.addEventListener('push', (event) => {
  let data = { title: 'DUOVA', body: 'Nouveau message', url: '/' };
  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') data = { ...data, ...parsed };
    }
  } catch {
    if (event.data) data.body = String(event.data.text() || '').slice(0, 140);
  }
  const safeUrl = safeLocalPath(data.url);
  event.waitUntil(
    self.registration.showNotification(String(data.title || 'DUOVA').slice(0, 60), {
      body: String(data.body || '').slice(0, 160),
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: String(data.tag || 'duova-msg').slice(0, 40),
      renotify: true,
      data: { url: safeUrl }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = safeLocalPath(event.notification.data?.url);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
