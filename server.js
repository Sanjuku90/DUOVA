import express from 'express';
import fs from 'fs';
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
  ADMIN_PATH,
  ADMIN_API_BASE,
  APP_BUILD_ID,
} from './server/config.mjs';
import * as security from './server/security.mjs';
import * as telemetry from './server/telemetry.mjs';
import * as roomsStore from './server/rooms.mjs';
import { registerApkRoutes, registerApkAdminRoutes } from './server/apk.mjs';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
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
    if (!fullPath.startsWith(ADMIN_API_BASE) && !fullPath.startsWith('/api/telemetry') && !fullPath.endsWith('/events')) {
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
app.use(
  express.static(PUBLIC_DIR, {
    redirect: false,
    setHeaders(res, filePath) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (filePath.endsWith('.webmanifest')) {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      } else if (filePath.endsWith('sw.js') || filePath.endsWith('.css') || filePath.endsWith('.js')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  })
);

function serveApp(_req, res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  security.setAppCsp(res, nonce);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const html = fs
      .readFileSync(INDEX_HTML_PATH, 'utf8')
      .replace('<meta name="apple-mobile-web-app-title" content="DUOVA">', `<meta name="apple-mobile-web-app-title" content="DUOVA">\n<meta name="duova-build" content="${APP_BUILD_ID}">`)
      .replace('<script>', `<script nonce="${nonce}">`)
      .replace('href="/_duova-studio-7k9x"', `href="${ADMIN_PATH}"`);
    return res.type('html').send(html);
  } catch {
    return res.status(500).send('Erreur de chargement.');
  }
}

function serveLudo(_req, res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  security.setAppCsp(res, nonce);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const html = fs
      .readFileSync(LUDO_HTML_PATH, 'utf8')
      .replace('<script type="module"', `<script type="module" nonce="${nonce}"`);
    return res.type('html').send(html);
  } catch {
    return res.status(500).send('Erreur de chargement.');
  }
}

function servePool(_req, res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  security.setAppCsp(res, nonce);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const html = fs
      .readFileSync(POOL_HTML_PATH, 'utf8')
      .replace('<script type="module"', `<script type="module" nonce="${nonce}"`);
    return res.type('html').send(html);
  } catch {
    return res.status(500).send('Erreur de chargement.');
  }
}

function serveDownload(_req, res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  security.setAppCsp(res, nonce);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const html = fs
      .readFileSync(DOWNLOAD_HTML_PATH, 'utf8')
      .replace('<meta name="apple-mobile-web-app-title" content="DUOVA">', `<meta name="apple-mobile-web-app-title" content="DUOVA">\n<meta name="duova-build" content="${APP_BUILD_ID}">`);
    return res.type('html').send(html);
  } catch {
    return res.status(500).send('Erreur de chargement.');
  }
}

function serveAdmin(_req, res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  security.setAppCsp(res, nonce);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  try {
    const html = fs
      .readFileSync(CONSOLE_HTML_PATH, 'utf8')
      .replace(/__CONSOLE_PATH__/g, ADMIN_PATH)
      .replace(/__API_BASE__/g, ADMIN_API_BASE);
    return res.type('html').send(html);
  } catch {
    return res.status(500).send('Erreur de chargement.');
  }
}

function serveConsoleAsset(filePath, contentType) {
  return (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    try {
      const body = fs.readFileSync(filePath, 'utf8');
      return res.type(contentType).send(body);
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

roomsStore.initRoomsMeta();
roomsStore.pruneRoomRuntimeCaches();
telemetry.pruneTelemetryRuntime();

roomsStore.registerRoomRoutes(app);
registerApkRoutes(app);
registerApkAdminRoutes(app, { requireAdmin: security.requireAdmin, ADMIN_API_BASE });
telemetry.registerAdminRoutes(app, { security, roomsStore });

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

app.get(ADMIN_PATH, serveAdmin);
app.get(`${ADMIN_PATH}/`, serveAdmin);
app.get(`${ADMIN_PATH}/admin.css`, serveConsoleAsset(CONSOLE_CSS_PATH, 'text/css'));
app.get(`${ADMIN_PATH}/admin.js`, serveConsoleAsset(CONSOLE_JS_PATH, 'application/javascript'));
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

const IS_VERCEL = Boolean(process.env.VERCEL);

if (!IS_VERCEL) {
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

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
    telemetry.recordServerEvent('system', 'server_boot', {
      port: PORT,
      node: process.version,
      rooms: roomsStore.rooms.size,
    });
  });
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  function shutdown() {
    roomsStore.persistRooms();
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
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  }

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

export { app };
export default app;
