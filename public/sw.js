const CACHE_NAME = 'duova-shell-v68';
const MEDIA_CACHE = 'duova-media-v1';
const SHARE_CACHE = 'duova-share-v1';
const NOTIF_CACHE = 'duova-notif-v1';
const SHARE_ENTRY_URL = '/__duova_shared_pending__';

const SHELL_ASSETS = [
  '/',
  '/styles.css',
  '/cards.js',
  '/duova-crypto.js',
  '/duova-features.js',
  '/modules/fx-stickers.js',
  '/modules/fx-calls.js',
  '/modules/fx-watch.js',
  '/duova-export.js',
  '/duova-qr.js',
  '/duova-native.js',
  '/duova-telemetry.js',
  '/liquid-glass.js',
  '/liquid-glass-boot.js',
  '/manifest.webmanifest',
  '/icon.svg',
  '/notif-badge.png',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/ludo/ludo.css',
  '/ludo/audio.js',
  '/ludo/board2d.js',
  '/ludo/duo-bridge.js',
  '/ludo/engine.js',
  '/ludo/main.js',
  '/pool/pool.css',
  '/pool/audio.js',
  '/pool/board2d.js',
  '/pool/duo-bridge.js',
  '/pool/main.js',
  '/pool/physics.js',
  '/pool/rules.js'
];

const GAME_PAGES = ['/ludo', '/pool'];

const BANNER_ASSETS = [
  '/banners/clouds.jpg',
  '/banners/linen.jpg',
  '/banners/ocean.jpg',
  '/banners/palms.jpg',
  '/banners/stars.jpg',
  '/banners/tokyo.jpg'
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

function isMediaOrFontRequest(url) {
  if (url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com') {
    return true;
  }
  if (url.origin !== self.location.origin) return false;
  return (
    url.pathname.startsWith('/banners/') ||
    /\.(png|jpe?g|webp|gif|svg|ico|woff2?)$/i.test(url.pathname)
  );
}

function cacheKeyForPage(pathname) {
  if (pathname === '/ludo' || pathname === '/ludo/') return '/ludo';
  if (pathname === '/pool' || pathname === '/pool/') return '/pool';
  return '/';
}

async function handleShareTarget(request) {
  try {
    const formData = await request.formData();
    const title = String(formData.get('title') || '').trim().slice(0, 120);
    const text = String(formData.get('text') || '').trim().slice(0, 800);
    const sharedUrl = String(formData.get('url') || '').trim().slice(0, 500);
    const files = formData.getAll('media');
    let dataUrl = '';
    let fileName = '';

    for (const file of files) {
      if (file && typeof file.arrayBuffer === 'function' && /^image\//i.test(file.type || '')) {
        if (file.size > 12 * 1024 * 1024) continue;
        const bytes = new Uint8Array(await file.arrayBuffer());
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        dataUrl = `data:${file.type || 'image/jpeg'};base64,${btoa(bin)}`;
        fileName = String(file.name || 'photo.jpg').slice(0, 80);
        break;
      }
    }

    const payload = { title, text, url: sharedUrl, dataUrl, fileName, ts: Date.now() };
    const cache = await caches.open(SHARE_CACHE);
    await cache.put(
      SHARE_ENTRY_URL,
      new Response(JSON.stringify(payload), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      })
    );
    return Response.redirect('/?shared=1', 303);
  } catch {
    return Response.redirect('/', 303);
  }
}

function staleWhileRevalidate(event, cacheName, req) {
  event.respondWith(
    caches.open(cacheName).then(async (cache) => {
      const cached = await cache.match(req);
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && (res.status === 200 || res.type === 'opaque')) {
            cache.put(req, res.clone()).catch(() => {});
          }
          return res;
        })
        .catch(() => null);
      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }
      return (await networkFetch) || Response.error();
    })
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(CACHE_NAME).then(async (cache) => {
        await cache.addAll(SHELL_ASSETS).catch(() => {});
        await Promise.all(
          GAME_PAGES.map((p) =>
            fetch(p, { cache: 'no-cache' })
              .then((res) => (res && res.status === 200 ? cache.put(p, res) : null))
              .catch(() => {})
          )
        );
      }),
      caches.open(MEDIA_CACHE).then((cache) =>
        Promise.all(
          BANNER_ASSETS.map((p) =>
            cache.match(p).then((hit) => (hit ? null : cache.add(p).catch(() => {})))
          )
        )
      )
    ])
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const keep = new Set([CACHE_NAME, MEDIA_CACHE, SHARE_CACHE, NOTIF_CACHE]);
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k)))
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
  const url = new URL(req.url);

  if (req.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share-target') {
    event.respondWith(handleShareTarget(req));
    return;
  }

  if (req.method !== 'GET') return;
  if (/^ais-(dev|pre)-/.test(url.hostname)) return;

  if (isMediaOrFontRequest(url)) {
    staleWhileRevalidate(event, MEDIA_CACHE, req);
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/firebase-applet-config.json') return;

  if (req.mode === 'navigate') {
    const isAppPage =
      url.pathname === '/' ||
      url.pathname === '/ludo' ||
      url.pathname === '/ludo/' ||
      url.pathname === '/pool' ||
      url.pathname === '/pool/';
    if (!isAppPage) return;

    const pageKey = cacheKeyForPage(url.pathname);
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(pageKey, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          return (await cache.match(pageKey)) || (await cache.match('/')) || Response.error();
        })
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
      .catch(async () => (await caches.match(req, { ignoreSearch: true })) || Response.error())
  );
});

async function getRoomNotifGroup(roomKey) {
  try {
    const cache = await caches.open(NOTIF_CACHE);
    const res = await cache.match('/__notif__/' + encodeURIComponent(roomKey));
    if (!res) return { count: 0, lines: [] };
    const j = await res.json();
    return { count: Number(j?.count) || 0, lines: Array.isArray(j?.lines) ? j.lines.slice(-4) : [] };
  } catch {
    return { count: 0, lines: [] };
  }
}

async function setRoomNotifGroup(roomKey, state) {
  try {
    const cache = await caches.open(NOTIF_CACHE);
    await cache.put(
      '/__notif__/' + encodeURIComponent(roomKey),
      new Response(JSON.stringify(state), { headers: { 'Content-Type': 'application/json' } })
    );
  } catch {}
}

async function clearRoomNotifGroup(roomKey) {
  try {
    const cache = await caches.open(NOTIF_CACHE);
    await cache.delete('/__notif__/' + encodeURIComponent(roomKey));
  } catch {}
}

self.addEventListener('push', (event) => {
  let data = { title: 'DUOVA', body: 'Nouveau message', url: '/', kind: 'm', discreet: false, room: '', msgId: '', isTest: false };
  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') data = { ...data, ...parsed };
    }
  } catch {
    if (event.data) data.body = String(event.data.text() || '').slice(0, 140);
  }
  const safeUrl = safeLocalPath(data.url);
  const rawRoom = String(data.room || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const safeRoom = /^[A-Z0-9]{5}$/.test(rawRoom) ? rawRoom : '';
  const groupTag = data.isTest
    ? 'duova-test'
    : safeRoom
      ? `duova-room-${safeRoom}`
      : String(data.tag || 'duova-msg').slice(0, 40);
  const isDiscreet = Boolean(data.discreet);
  const isTest = Boolean(data.isTest);
  const isReplyable = !isTest && !isDiscreet && Boolean(safeRoom) && data.kind === 'm';

  const maxActions = typeof Notification !== 'undefined' && typeof Notification.maxActions === 'number'
    ? Notification.maxActions
    : 2;
  const actions = isTest || maxActions <= 0
    ? []
    : isReplyable
      ? [
          { action: 'reply', type: 'text', title: 'Répondre', placeholder: 'Écrire une réponse…' },
          { action: 'mark_read', title: 'Marquer lu' }
        ].slice(0, maxActions)
      : [
          { action: 'open', title: 'Ouvrir' },
          { action: 'mark_read', title: 'Marquer lu' }
        ].slice(0, maxActions);

  event.waitUntil((async () => {
    if (!isTest) {
      const openClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const hasFocusedVisible = openClients.some((c) => c.focused && c.visibilityState === 'visible');
      if (hasFocusedVisible) {
        try {
          openClients.forEach((c) => {
            if (c.focused && c.visibilityState === 'visible') {
              c.postMessage({ type: 'duova-push-inapp', room: safeRoom, msgId: String(data.msgId || '') });
            }
          });
        } catch {}
        return;
      }
    }

    const prev = isTest ? { count: 0, lines: [] } : await getRoomNotifGroup(groupTag);
    const nextCount = isTest ? 1 : prev.count + 1;
    const rawBody = String(data.body || 'Nouveau message').slice(0, 140);
    const nextLines = (isDiscreet || isTest) ? [] : [...prev.lines, rawBody].slice(-4);
    if (!isTest) {
      await setRoomNotifGroup(groupTag, { count: nextCount, lines: nextLines });
    }

    const title = isTest
      ? String(data.title || 'DUOVA').slice(0, 60)
      : isDiscreet
        ? (nextCount > 1 ? `DUOVA (${nextCount})` : 'DUOVA')
        : String(data.title || 'DUOVA').slice(0, 60) + (nextCount > 1 ? ` · ${nextCount}` : '');
    const body = isTest
      ? rawBody
      : isDiscreet
        ? (nextCount > 1 ? `${nextCount} nouveaux messages privés` : 'Nouveau message privé')
        : (nextCount > 1 ? nextLines.slice(-3).join('\n') : rawBody);

    const baseOpts = {
      body: body.slice(0, 260),
      icon: '/pwa-192x192.png',
      badge: '/notif-badge.png',
      tag: groupTag,
      renotify: true,
      timestamp: Date.now(),
      data: { url: safeUrl, room: safeRoom, tag: groupTag, count: nextCount, msgId: String(data.msgId || '') }
    };

    try {
      await self.registration.showNotification(title, actions.length ? { ...baseOpts, actions } : baseOpts);
    } catch {
      // Fallback for browsers rejecting text actions or badge/renotify options (e.g. Safari, older Firefox)
      try {
        await self.registration.showNotification(title, {
          body: baseOpts.body,
          icon: baseOpts.icon,
          tag: baseOpts.tag,
          data: baseOpts.data
        });
      } catch {
        await self.registration.showNotification(title, { body: baseOpts.body, data: baseOpts.data });
      }
    }
  })());
});

self.addEventListener('notificationclose', (event) => {
  const tag = String(event.notification?.data?.tag || event.notification?.tag || '');
  if (tag) event.waitUntil(clearRoomNotifGroup(tag));
});

self.addEventListener('notificationclick', (event) => {
  const notifData = event.notification.data || {};
  const action = event.action || '';
  const tag = String(notifData.tag || event.notification?.tag || '');
  const replyText = typeof event.reply === 'string' ? event.reply.trim().slice(0, 600) : '';
  event.notification.close();

  const clearPromise = tag ? clearRoomNotifGroup(tag) : Promise.resolve();

  if (action === 'mark_read') {
    event.waitUntil(
      Promise.all([
        clearPromise,
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
          for (const client of clients) {
            try { client.postMessage({ type: 'duova-notif-read', room: notifData.room || '' }); } catch {}
          }
        })
      ])
    );
    return;
  }

  let targetUrl = safeLocalPath(notifData.url);
  if (action === 'reply' && replyText && notifData.room) {
    targetUrl = `/?join=${encodeURIComponent(notifData.room)}&quick_reply=${encodeURIComponent(replyText)}`;
  }

  event.waitUntil(
    clearPromise.then(() =>
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
        for (const client of clients) {
          if ('focus' in client) {
            if (action === 'reply' && replyText && notifData.room) {
              try {
                client.postMessage({ type: 'duova-notif-reply', room: notifData.room, text: replyText });
              } catch {}
              return client.focus();
            }
            if (notifData.room) {
              try { client.postMessage({ type: 'duova-notif-open', room: notifData.room }); } catch {}
            } else {
              client.navigate(targetUrl).catch(() => {});
            }
            return client.focus();
          }
        }
        return self.clients.openWindow(targetUrl);
      })
    )
  );
});
