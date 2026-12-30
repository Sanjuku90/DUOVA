import express from 'express';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';
import {
  PORT,
  INDEX_HTML_PATH,
  LUDO_HTML_PATH,
  POOL_HTML_PATH,
  DOWNLOAD_HTML_PATH,
  PUBLIC_DIR,
  CONSOLE_HTML_PATH,
  CONSOLE_CSS_PATH,
  CONSOLE_JS_PATH,
  ADMIN_ENABLED,
  ADMIN_PATH,
  ADMIN_API_BASE,
  IS_PRODUCTION,
  ADMIN_SECRET_FROM_ENV,
  APP_BUILD_ID,
} from './server/config.mjs';
import * as security from './server/security.mjs';
import * as telemetry from './server/telemetry.mjs';
import * as roomsStore from './server/rooms.mjs';
import { registerApkRoutes, registerApkAdminRoutes } from './server/apk.mjs';
import { registerStickerRoutes } from './server/stickers.mjs';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), payment=(), usb=(), serial=(), hid=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  if (req.secure || req.get('x-forwarded-proto') === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

app.use(
  '/api',
  (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    const fullPath = req.originalUrl || req.url || '';
    if ((!ADMIN_API_BASE || !fullPath.startsWith(ADMIN_API_BASE)) && !fullPath.startsWith('/api/telemetry') && !fullPath.endsWith('/events')) {
      const startNs = process.hrtime.bigint();
      res.on('finish', () => {
        const durMs = Number(process.hrtime.bigint() - startNs) / 1e6;
        telemetry.recordApiRequest(req.method, fullPath, res.statusCode, durMs);
      });
    }
    next();
  },
  security.verifySameOrigin
);

app.use(express.json({ limit: '25mb' }));
app.use(security.enforceAccessControl(() => roomsStore));
const MIN_COMPRESS_BYTES = 1024;
const MAX_STATIC_CACHE_ENTRIES = 80;
const STATIC_COMPRESS_CACHE = new Map();
const TEMPLATE_CACHE = new Map();

const BROTLI_OPTS = {
  params: {
    [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
  },
};

function pickEncoding(req) {
  const accept = String(req.get('accept-encoding') || '').toLowerCase();
  if (/\bbr\b/.test(accept)) return 'br';
  if (/\bgzip\b/.test(accept)) return 'gzip';
  return '';
}

function compressBuffer(buf, encoding) {
  if (encoding === 'br') return zlib.brotliCompressSync(buf, BROTLI_OPTS);
  if (encoding === 'gzip') return zlib.gzipSync(buf, { level: 5 });
  return buf;
}

function readCachedText(filePath) {
  const cached = TEMPLATE_CACHE.get(filePath);
  if (cached && IS_PRODUCTION) return cached.body;
  const st = fs.statSync(filePath);
  if (cached && cached.mtimeMs === st.mtimeMs) return cached.body;
  const body = fs.readFileSync(filePath, 'utf8');
  TEMPLATE_CACHE.set(filePath, { body, mtimeMs: st.mtimeMs });
  return body;
}

function sendCompressedText(req, res, contentType, body, { cacheKey = '', mtimeMs = 0 } = {}) {
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  res.type(contentType);
  if (raw.length < MIN_COMPRESS_BYTES || req.method === 'HEAD') {
    res.setHeader('Content-Length', String(raw.length));
    return res.send(raw);
  }
  const encoding = pickEncoding(req);
  if (!encoding) {
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', String(raw.length));
    return res.send(raw);
  }
  let compressed;
  if (cacheKey) {
    const ck = `${cacheKey}:${encoding}`;
    const hit = STATIC_COMPRESS_CACHE.get(ck);
    if (hit && hit.mtimeMs === mtimeMs) {
      compressed = hit.buf;
    } else {
      compressed = compressBuffer(raw, encoding);
      if (STATIC_COMPRESS_CACHE.size >= MAX_STATIC_CACHE_ENTRIES) {
        const oldest = STATIC_COMPRESS_CACHE.keys().next().value;
        if (oldest) STATIC_COMPRESS_CACHE.delete(oldest);
      }
      STATIC_COMPRESS_CACHE.set(ck, { buf: compressed, mtimeMs });
    }
  } else {
    compressed = compressBuffer(raw, encoding);
  }
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('Content-Encoding', encoding);
  res.setHeader('Content-Length', String(compressed.length));
  return res.end(compressed);
}

const STATIC_MIME = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
};

const PUBLIC_RESOLVED = path.resolve(PUBLIC_DIR);
const SW_PATH = path.join(PUBLIC_DIR, 'sw.js');

app.get('/sw.js', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Service-Worker-Allowed', '/');
  try {
    const raw = readCachedText(SW_PATH);
    const body = raw.replace(/const CACHE_NAME = 'duova-shell-[^']+';/, `const CACHE_NAME = 'duova-shell-${APP_BUILD_ID}';`);
    return sendCompressedText(req, res, 'application/javascript; charset=utf-8', body);
  } catch {
    return res.status(404).end();
  }
});

app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
  const ext = path.extname(req.path).toLowerCase();
  const mime = STATIC_MIME[ext];
  if (!mime) return next();
  const encoding = pickEncoding(req);
  if (!encoding) return next();
  const rel = req.path.replace(/^\/+/, '');
  const fullPath = path.resolve(PUBLIC_RESOLVED, rel);
  if (!fullPath.startsWith(PUBLIC_RESOLVED + path.sep)) return next();
  try {
    const st = fs.statSync(fullPath);
    if (!st.isFile() || st.size < MIN_COMPRESS_BYTES || st.size > 2 * 1024 * 1024) return next();
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (fullPath.endsWith('.webmanifest')) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    } else if (fullPath.endsWith('sw.js') || fullPath.endsWith('.css') || fullPath.endsWith('.js')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
    const ck = `${fullPath}:${encoding}`;
    const hit = STATIC_COMPRESS_CACHE.get(ck);
    let compressed;
    if (hit && hit.mtimeMs === st.mtimeMs) {
      compressed = hit.buf;
    } else {
      const raw = fs.readFileSync(fullPath);
      compressed = compressBuffer(raw, encoding);
      if (STATIC_COMPRESS_CACHE.size >= MAX_STATIC_CACHE_ENTRIES) {
        const oldest = STATIC_COMPRESS_CACHE.keys().next().value;
        if (oldest) STATIC_COMPRESS_CACHE.delete(oldest);
      }
      STATIC_COMPRESS_CACHE.set(ck, { buf: compressed, mtimeMs: st.mtimeMs });
    }
    res.setHeader('Content-Type', mime);
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Encoding', encoding);
    res.setHeader('Content-Length', String(compressed.length));
    return res.end(compressed);
  } catch {
    return next();
  }
});

app.use(
  express.static(PUBLIC_DIR, {
    redirect: false,
    setHeaders(res, filePath) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (filePath.endsWith('.webmanifest')) {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      } else if (filePath.endsWith('sw.js') || filePath.endsWith('.css') || filePath.endsWith('.js')) {
        res.setHeader('Cache-Control', 'no-cache');
      } else if (filePath.includes(`${path.sep}sticker-packs${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
      } else if (filePath.includes(`${path.sep}banners${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
    },
  })
);

const HLS_VENDOR_PATH = path.resolve(process.cwd(), 'node_modules', 'hls.js', 'dist', 'hls.min.js');
app.get('/vendor/hls.min.js', (req, res) => {
  if (!fs.existsSync(HLS_VENDOR_PATH)) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
  try {
    const st = fs.statSync(HLS_VENDOR_PATH);
    const body = fs.readFileSync(HLS_VENDOR_PATH);
    return sendCompressedText(req, res, 'application/javascript; charset=utf-8', body, { cacheKey: 'hls.min.js', mtimeMs: st.mtimeMs });
  } catch {
    return res.status(404).end();
  }
});

// Warm in-memory HTML/console templates at boot
for (const fp of [INDEX_HTML_PATH, LUDO_HTML_PATH, POOL_HTML_PATH, DOWNLOAD_HTML_PATH, CONSOLE_HTML_PATH, CONSOLE_CSS_PATH, CONSOLE_JS_PATH]) {
  try { readCachedText(fp); } catch {}
}

function serveApp(req, res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  security.setAppCsp(res, nonce);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const html = readCachedText(INDEX_HTML_PATH)
      .replace('<meta name="apple-mobile-web-app-title" content="DUOVA">', `<meta name="apple-mobile-web-app-title" content="DUOVA">\n<meta name="duova-build" content="${APP_BUILD_ID}">`)
      .replace('<script>', `<script nonce="${nonce}">`);
    return sendCompressedText(req, res, 'text/html; charset=utf-8', html);
  } catch {
    return res.status(500).send('Erreur de chargement.');
  }
}

function serveLudo(req, res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  security.setAppCsp(res, nonce);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const html = readCachedText(LUDO_HTML_PATH)
      .replace('<script type="module"', `<script type="module" nonce="${nonce}"`);
    return sendCompressedText(req, res, 'text/html; charset=utf-8', html);
  } catch {
    return res.status(500).send('Erreur de chargement.');
  }
}

function servePool(req, res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  security.setAppCsp(res, nonce);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const html = readCachedText(POOL_HTML_PATH)
      .replace('<script type="module"', `<script type="module" nonce="${nonce}"`);
    return sendCompressedText(req, res, 'text/html; charset=utf-8', html);
  } catch {
    return res.status(500).send('Erreur de chargement.');
  }
}

function serveDownload(req, res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  security.setAppCsp(res, nonce);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const html = readCachedText(DOWNLOAD_HTML_PATH)
      .replace('<meta name="apple-mobile-web-app-title" content="DUOVA">', `<meta name="apple-mobile-web-app-title" content="DUOVA">\n<meta name="duova-build" content="${APP_BUILD_ID}">`);
    return sendCompressedText(req, res, 'text/html; charset=utf-8', html);
  } catch {
    return res.status(500).send('Erreur de chargement.');
  }
}

function serveAdmin(req, res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  security.setAppCsp(res, nonce);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  try {
    const html = readCachedText(CONSOLE_HTML_PATH)
      .replace(/__CONSOLE_PATH__/g, ADMIN_PATH)
      .replace(/__API_BASE__/g, ADMIN_API_BASE);
    return sendCompressedText(req, res, 'text/html; charset=utf-8', html);
  } catch {
    return res.status(500).send('Erreur de chargement.');
  }
}

function serveConsoleAsset(filePath, contentType) {
  return (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    try {
      const body = readCachedText(filePath);
      const mtimeMs = TEMPLATE_CACHE.get(filePath)?.mtimeMs || 0;
      return sendCompressedText(req, res, contentType, body, { cacheKey: filePath, mtimeMs });
    } catch {
      return res.status(404).end();
    }
  };
}

app.get('/healthz', (_req, res) => {
  res.status(200).json({ ok: true });
});

app.get('/api/version', (_req, res) => {
  res.status(200).json({ build: APP_BUILD_ID });
});

const FIREBASE_CONFIG_PATH = path.resolve(process.cwd(), 'firebase-applet-config.json');
const FIREBASE_PUBLIC_KEYS = [
  'projectId',
  'appId',
  'apiKey',
  'authDomain',
  'firestoreDatabaseId',
  'storageBucket',
  'messagingSenderId',
  'measurementId',
];
app.get('/firebase-applet-config.json', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    if (!fs.existsSync(FIREBASE_CONFIG_PATH)) return res.status(404).json({ error: 'Config introuvable.' });
    const raw = JSON.parse(fs.readFileSync(FIREBASE_CONFIG_PATH, 'utf8'));
    const safeCfg = {};
    for (const k of FIREBASE_PUBLIC_KEYS) {
      if (typeof raw?.[k] === 'string') safeCfg[k] = raw[k];
    }
    return res.status(200).json(safeCfg);
  } catch {
    return res.status(500).json({ error: 'Config invalide.' });
  }
});

roomsStore.initRoomsMeta();
roomsStore.pruneRoomRuntimeCaches();
telemetry.pruneTelemetryRuntime();

roomsStore.registerRoomRoutes(app);
registerStickerRoutes(app);
registerApkRoutes(app);
if (ADMIN_ENABLED && ADMIN_API_BASE) {
  registerApkAdminRoutes(app, { requireAdmin: security.requireAdmin, ADMIN_API_BASE });
  telemetry.registerAdminRoutes(app, { security, roomsStore });
}

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Route introuvable.' });
});

app.use((err, req, res, _next) => {
  if (err && err.type === 'entity.too.large') {
    telemetry.recordServerEvent('error', 'payload_too_large', { severity: 'warn', path: req?.path || '' });
    return res.status(413).json({ error: 'Fichier trop volumineux.' });
  }
  telemetry.recordServerCrash('ExpressError', err, { path: req?.path || '', method: req?.method || '' });
  return res.status(500).json({ error: 'Erreur serveur.' });
});

if (ADMIN_ENABLED && ADMIN_PATH) {
  app.get(ADMIN_PATH, serveAdmin);
  app.get(`${ADMIN_PATH}/`, serveAdmin);
  app.get(`${ADMIN_PATH}/admin.css`, serveConsoleAsset(CONSOLE_CSS_PATH, 'text/css'));
  app.get(`${ADMIN_PATH}/admin.js`, serveConsoleAsset(CONSOLE_JS_PATH, 'application/javascript'));
}
app.post('/share-target', (_req, res) => res.redirect(303, '/'));
app.get('/ludo', serveLudo);
app.get('/ludo/', serveLudo);
app.get('/pool', servePool);
app.get('/pool/', servePool);
app.get('/download', serveDownload);
app.get('/download/', serveDownload);
app.get('/apk', serveDownload);
app.get('/apk/', serveDownload);
app.get('/', serveApp);
app.use(serveApp);

let server = null;
if (!process.env.VERCEL) {
  setInterval(() => {
    roomsStore.purgeExpiredRooms();
    roomsStore.pruneRoomRuntimeCaches();
    security.persistIpBans();
    security.persistSecurityNow();
    security.pruneRateBuckets();
    telemetry.pruneTelemetryRuntime();
  }, 5 * 60 * 1000).unref();

  setInterval(() => {
    roomsStore.runRitualPushTick().catch(() => {});
  }, 60 * 1000).unref();

  server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
    if (IS_PRODUCTION && !ADMIN_ENABLED) {
      console.warn('[security] Admin console disabled: set ADMIN_PATH to enable it in production.');
    }
    if (IS_PRODUCTION && ADMIN_ENABLED && !ADMIN_SECRET_FROM_ENV) {
      console.warn('[security] ADMIN_SESSION_SECRET is not set: admin sessions will reset on restart.');
    }
    telemetry.recordServerEvent('system', 'server_boot', {
      port: PORT,
      node: process.version,
      rooms: roomsStore.rooms.size,
    });
  });
  roomsStore.attachWebSocketServer?.(server);
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  function shutdown() {
    roomsStore.persistRooms();
    roomsStore.persistMessageLogs?.();
    roomsStore.persistAuth();
    roomsStore.persistProfiles();
    roomsStore.persistPush();
    roomsStore.persistFcm();
    roomsStore.persistDeleted();
    security.persistIpBans();
    security.persistSecurityNow();
    telemetry.persistTelemetryNow();
    for (const res of telemetry.adminListeners) {
      try { res.end(); } catch {}
    }
    for (const subs of roomsStore.listeners.values()) {
      for (const res of subs) {
        try { res.end(); } catch {}
      }
    }
    for (const wsSubs of roomsStore.wsListeners?.values?.() || []) {
      for (const ws of wsSubs) {
        try { ws.close(); } catch {}
      }
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  }

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

export default app;
