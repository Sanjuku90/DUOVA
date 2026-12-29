import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const PORT = Number(process.env.PORT) || 3000;

function resolveWritableDataDir() {
  if (process.env.DATA_DIR) {
    const explicit = path.resolve(process.env.DATA_DIR);
    try {
      fs.mkdirSync(explicit, { recursive: true });
      return explicit;
    } catch {
      // Fall back to tmpdir if explicit DATA_DIR is not writable
    }
  }
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NOW_REGION);
  const candidates = isServerless
    ? [path.join(os.tmpdir(), 'duova-data')]
    : [path.join(ROOT_DIR, 'data'), path.join(os.tmpdir(), 'duova-data')];
  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    } catch {
      // Try next candidate
    }
  }
  return path.join(os.tmpdir(), 'duova-data');
}

export const DATA_DIR = resolveWritableDataDir();

export const INDEX_HTML_PATH = path.join(ROOT_DIR, 'index.html');
export const LUDO_HTML_PATH = path.join(ROOT_DIR, 'ludo.html');
export const POOL_HTML_PATH = path.join(ROOT_DIR, 'pool.html');
export const DOWNLOAD_HTML_PATH = path.join(ROOT_DIR, 'download.html');
export const GRADLE_APP_PATH = path.join(ROOT_DIR, 'android', 'app', 'build.gradle.kts');
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
export const CONSOLE_DIR = path.join(ROOT_DIR, 'console');
export const CONSOLE_HTML_PATH = path.join(CONSOLE_DIR, 'index.html');
export const CONSOLE_CSS_PATH = path.join(CONSOLE_DIR, 'admin.css');
export const CONSOLE_JS_PATH = path.join(CONSOLE_DIR, 'admin.js');

export const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const RESERVED_ADMIN_SLUGS = new Set(['api', 'ludo', 'pool', 'download', 'apk', 'admin', 'healthz', 'share-target']);
const RAW_ADMIN_SLUG = String(process.env.ADMIN_PATH || '')
  .trim()
  .replace(/^\/+|\/+$/g, '')
  .replace(/[^A-Za-z0-9_-]/g, '');
const SAFE_ADMIN_SLUG =
  RAW_ADMIN_SLUG && !RESERVED_ADMIN_SLUGS.has(RAW_ADMIN_SLUG.toLowerCase())
    ? RAW_ADMIN_SLUG
    : '';

export const ADMIN_ENABLED = Boolean(SAFE_ADMIN_SLUG) || !IS_PRODUCTION;
export const ADMIN_PATH = SAFE_ADMIN_SLUG ? `/${SAFE_ADMIN_SLUG}` : (IS_PRODUCTION ? '' : '/console');
export const ADMIN_API_BASE = ADMIN_PATH ? `/api${ADMIN_PATH}` : '';
export const ADMIN_SECRET_FROM_ENV = Boolean(String(process.env.ADMIN_SESSION_SECRET || '').trim());

export const ROOMS_FILE = path.join(DATA_DIR, 'duova-rooms.json');
export const ROOMS_DIR = path.join(DATA_DIR, 'rooms');
export const BLOBS_DIR = path.join(DATA_DIR, 'blobs');
export const AUTH_FILE = path.join(DATA_DIR, 'duova-auth.json');
export const PROFILES_FILE = path.join(DATA_DIR, 'duova-profiles.json');
export const PUSH_FILE = path.join(DATA_DIR, 'duova-push.json');
export const FCM_FILE = path.join(DATA_DIR, 'duova-fcm.json');
export const VAPID_FILE = path.join(DATA_DIR, 'duova-vapid.json');
export const DELETED_FILE = path.join(DATA_DIR, 'duova-deleted.json');
export const IPBANS_FILE = path.join(DATA_DIR, 'duova-ipbans.json');
export const SECURITY_FILE = path.join(DATA_DIR, 'duova-security.json');
export const TELEMETRY_FILE = path.join(DATA_DIR, 'duova-telemetry.json');
export const ADMIN_AUTH_FILE = path.join(DATA_DIR, 'duova-admin.json');
export const APK_CACHE_FILE = path.join(DATA_DIR, 'duova-apk-cache.json');
export const APK_CONFIG_FILE = path.join(DATA_DIR, 'duova-apk-config.json');

export const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
export const ADMIN_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
export const SERVER_START_TIME = Date.now();
export const DAY_MS = 24 * 60 * 60 * 1000;

function computeAppBuildId() {
  const hash = crypto.createHash('sha256');
  const targets = [
    path.join(ROOT_DIR, 'package.json'),
    INDEX_HTML_PATH,
    LUDO_HTML_PATH,
    POOL_HTML_PATH,
    path.join(ROOT_DIR, 'server.js'),
    path.join(PUBLIC_DIR, 'sw.js'),
    path.join(PUBLIC_DIR, 'styles.css'),
    path.join(PUBLIC_DIR, 'cards.js'),
    path.join(PUBLIC_DIR, 'duova-crypto.js'),
    path.join(PUBLIC_DIR, 'duova-features.js'),
    path.join(PUBLIC_DIR, 'duova-qr.js'),
    path.join(PUBLIC_DIR, 'apk-dl', 'download.js'),
    path.join(PUBLIC_DIR, 'apk-dl', 'download.css'),
    path.join(PUBLIC_DIR, 'ludo', 'board2d.js'),
    path.join(PUBLIC_DIR, 'ludo', 'main.js'),
    path.join(PUBLIC_DIR, 'ludo', 'ludo.css'),
    path.join(PUBLIC_DIR, 'pool', 'physics.js'),
    path.join(PUBLIC_DIR, 'pool', 'rules.js'),
    path.join(PUBLIC_DIR, 'pool', 'board2d.js'),
    path.join(PUBLIC_DIR, 'pool', 'main.js'),
    path.join(PUBLIC_DIR, 'pool', 'pool.css'),
  ];
  const modulesDir = path.join(PUBLIC_DIR, 'modules');
  try {
    if (fs.existsSync(modulesDir)) {
      for (const name of fs.readdirSync(modulesDir).sort()) {
        if (name.endsWith('.js') || name.endsWith('.mjs') || name.endsWith('.css')) {
          targets.push(path.join(modulesDir, name));
        }
      }
    }
  } catch {}
  for (const fp of targets) {
    try {
      if (fs.existsSync(fp)) {
        hash.update(path.relative(ROOT_DIR, fp));
        hash.update('\0');
        hash.update(fs.readFileSync(fp));
        hash.update('\0');
      }
    } catch {}
  }
  return hash.digest('hex').slice(0, 12);
}

export const APP_BUILD_ID = computeAppBuildId();

const RAW_TTL_DAYS =
  process.env.ROOM_TTL_DAYS !== undefined && process.env.ROOM_TTL_DAYS !== ''
    ? Number(process.env.ROOM_TTL_DAYS)
    : 30;
export const DEFAULT_ROOM_TTL_DAYS =
  Number.isInteger(RAW_TTL_DAYS) && RAW_TTL_DAYS >= 0 && RAW_TTL_DAYS <= 365 ? RAW_TTL_DAYS : 30;
export const ALLOWED_TTL_DAYS = new Set([0, 1, 7, 30, 90, DEFAULT_ROOM_TTL_DAYS]);

export const TRANSFER_FAIL_WINDOW_MS = 15 * 60 * 1000;
export const TRANSFER_MAX_FAILS = 5;
export const TRANSFER_BLOCK_DURATIONS_MS = [15 * 60 * 1000, 2 * 60 * 60 * 1000, 24 * 60 * 60 * 1000];
export const ADMIN_MAX_FAILS = 3;
export const ADMIN_BLOCK_DURATIONS_MS = [30 * 60 * 1000, 2 * 60 * 60 * 1000, 24 * 60 * 60 * 1000];
export const TRANSFER_STRIKE_DECAY_MS = 24 * 60 * 60 * 1000;
export const TRANSFER_MAX_CODE_FAILS = 8;

export const SAFE_IMG_RE = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
export const SAFE_VID_RE = /^data:video\/(mp4|webm|quicktime|ogg|x-matroska)(?:;[a-z0-9_.=,"' /-]{1,80})*;base64,[A-Za-z0-9+/=]+$/i;
export const SAFE_AUD_RE = /^data:audio\/(mp4|webm|mpeg|ogg|wav|aac|x-m4a)(?:;[a-z0-9_.=,"' /-]{1,80})*;base64,[A-Za-z0-9+/=]+$/i;
export const B64_RE = /^[A-Za-z0-9+/=]+$/;
export const ID_RE = /^[A-Za-z0-9_-]{3,64}$/;

// DATA_DIR is created safely in resolveWritableDataDir()

export function loadJsonMap(filePath, targetMap) {
  try {
    if (!fs.existsSync(filePath)) return;
    const saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (saved && typeof saved === 'object') {
      for (const [k, v] of Object.entries(saved)) {
        targetMap.set(k, v);
      }
    }
  } catch {
    // Ignore corrupted cache on boot
  }
}

const asyncWriteStates = new Map();

export function cancelScheduledWrite(filePath) {
  const st = asyncWriteStates.get(filePath);
  if (!st) return;
  if (st.timer) {
    clearTimeout(st.timer);
    st.timer = null;
  }
  st.dirty = false;
}

async function flushAsyncWrite(filePath) {
  const st = asyncWriteStates.get(filePath);
  if (!st || st.running) return;
  st.running = true;
  try {
    while (st.dirty) {
      st.dirty = false;
      const body = st.getPayload();
      const tmp = `${filePath}.${process.pid}.async.tmp`;
      await fs.promises.writeFile(tmp, body, { mode: 0o600 });
      await fs.promises.rename(tmp, filePath);
    }
  } catch {
    // Ignore ephemeral filesystem errors
  } finally {
    st.running = false;
  }
}

export function scheduleAtomicWrite(filePath, getPayload, delayMs = 180) {
  let st = asyncWriteStates.get(filePath);
  if (!st) {
    st = { timer: null, running: false, dirty: false, getPayload };
    asyncWriteStates.set(filePath, st);
  }
  st.getPayload = getPayload;
  st.dirty = true;
  if (st.timer) return;
  st.timer = setTimeout(() => {
    st.timer = null;
    flushAsyncWrite(filePath).catch(() => {});
  }, delayMs);
  st.timer.unref?.();
}

export function atomicWrite(filePath, map) {
  cancelScheduledWrite(filePath);
  try {
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(map)), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } catch {
    // Ignore ephemeral filesystem errors
  }
}

export function atomicWriteObj(filePath, obj) {
  cancelScheduledWrite(filePath);
  try {
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } catch {
    // Ignore ephemeral filesystem errors
  }
}

function getDirStorageStats(dirPath) {
  let bytes = 0;
  let mtime = 0;
  try {
    if (!fs.existsSync(dirPath)) return { bytes: 0, mtime: 0 };
    for (const name of fs.readdirSync(dirPath)) {
      const fp = path.join(dirPath, name);
      try {
        const st = fs.statSync(fp);
        if (st.isFile()) {
          bytes += st.size || 0;
          if (st.mtimeMs > mtime) mtime = st.mtimeMs;
        }
      } catch {}
    }
  } catch {}
  return { bytes, mtime };
}

export function getDiskStorageStats() {
  const files = [
    ['duova-rooms.json', ROOMS_FILE],
    ['duova-auth.json', AUTH_FILE],
    ['duova-telemetry.json', TELEMETRY_FILE],
    ['duova-push.json', PUSH_FILE],
    ['duova-fcm.json', FCM_FILE],
    ['duova-profiles.json', PROFILES_FILE],
    ['duova-deleted.json', DELETED_FILE],
    ['duova-ipbans.json', IPBANS_FILE],
    ['duova-security.json', SECURITY_FILE],
    ['duova-admin.json', ADMIN_AUTH_FILE],
  ];
  let totalBytes = 0;
  const list = files.map(([name, fp]) => {
    let bytes = 0;
    let mtime = 0;
    try {
      if (fs.existsSync(fp)) {
        const st = fs.statSync(fp);
        bytes = st.size || 0;
        mtime = st.mtimeMs || 0;
      }
    } catch {}
    totalBytes += bytes;
    return { name, bytes, mtime };
  });
  for (const [label, dir] of [['rooms/', ROOMS_DIR], ['blobs/', BLOBS_DIR]]) {
    const st = getDirStorageStats(dir);
    if (st.bytes > 0) {
      totalBytes += st.bytes;
      list.push({ name: label, bytes: st.bytes, mtime: st.mtime });
    }
  }
  return { files: list, totalBytes };
}
