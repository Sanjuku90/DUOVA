import express from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import crypto from 'crypto';
import * as webpush from 'web-push';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const INDEX_HTML_PATH = path.join(__dirname, 'index.html');
const ROOMS_FILE = path.join(DATA_DIR, 'duova-rooms.json');
const AUTH_FILE = path.join(DATA_DIR, 'duova-auth.json');
const PROFILES_FILE = path.join(DATA_DIR, 'duova-profiles.json');
const PUSH_FILE = path.join(DATA_DIR, 'duova-push.json');
const VAPID_FILE = path.join(DATA_DIR, 'duova-vapid.json');
const DELETED_FILE = path.join(DATA_DIR, 'duova-deleted.json');
const ACTIVITY_FILE = path.join(DATA_DIR, 'duova-activity.json');
const LEGACY_FILE = '/tmp/aov-rooms.json';
const DAY_MS = 24 * 60 * 60 * 1000;
// Un duo complet inactif depuis ROOM_TTL_DAYS est purgé du serveur (les clients peuvent le restaurer
// depuis leur cache local). Un salon jamais rejoint par le partenaire expire plus vite.
const ROOM_TTL_DAYS = Math.max(7, Number(process.env.ROOM_TTL_DAYS) || 180);
const PENDING_ROOM_TTL_DAYS = Math.max(1, Number(process.env.PENDING_ROOM_TTL_DAYS) || 30);
const CLEANUP_EVERY_MS = 6 * 60 * 60 * 1000;

app.set('trust proxy', 1);
fs.mkdirSync(DATA_DIR, { recursive: true });

const rooms = new Map();
const roomAuth = new Map();
const profiles = new Map();
const pushSubs = new Map();
const deletedRooms = new Map();
const listeners = new Map();
const presenceState = new Map();
const sseTickets = new Map();
const roomActivity = new Map();

function loadJsonMap(filePath, targetMap) {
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

function atomicWrite(filePath, map) {
  try {
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(map)), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } catch {
    // Ignore ephemeral filesystem errors
  }
}

loadJsonMap(ROOMS_FILE, rooms);
if (rooms.size === 0 && fs.existsSync(LEGACY_FILE)) {
  loadJsonMap(LEGACY_FILE, rooms);
  if (rooms.size > 0) atomicWrite(ROOMS_FILE, rooms);
}
loadJsonMap(AUTH_FILE, roomAuth);
loadJsonMap(PROFILES_FILE, profiles);
loadJsonMap(PUSH_FILE, pushSubs);
loadJsonMap(DELETED_FILE, deletedRooms);
loadJsonMap(ACTIVITY_FILE, roomActivity);

let vapidKeys = null;
try {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    vapidKeys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else if (fs.existsSync(VAPID_FILE)) {
    vapidKeys = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
  } else {
    vapidKeys = webpush.generateVAPIDKeys();
    fs.writeFileSync(VAPID_FILE, JSON.stringify(vapidKeys), { mode: 0o600 });
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:contact@duova.app', vapidKeys.publicKey, vapidKeys.privateKey);
} catch {
  vapidKeys = null;
}

function persistRooms() {
  atomicWrite(ROOMS_FILE, rooms);
}

function persistAuth() {
  atomicWrite(AUTH_FILE, roomAuth);
}

function persistPush() {
  atomicWrite(PUSH_FILE, pushSubs);
}

function persistDeleted() {
  const now = Date.now();
  for (const [k, ts] of deletedRooms.entries()) {
    if (now - Number(ts || 0) > 30 * 24 * 60 * 60 * 1000) {
      deletedRooms.delete(k);
    }
  }
  if (deletedRooms.size > 2000) {
    for (const k of deletedRooms.keys()) {
      deletedRooms.delete(k);
      if (deletedRooms.size <= 1500) break;
    }
  }
  atomicWrite(DELETED_FILE, deletedRooms);
}

function persistActivity() {
  atomicWrite(ACTIVITY_FILE, roomActivity);
}

function touchRoom(code) {
  roomActivity.set(code, Date.now());
}

function purgeInactiveRooms(now = Date.now()) {
  let purged = 0;
  for (const [code, state] of rooms.entries()) {
    const last = roomActivity.get(code);
    if (!last) {
      // Salon antérieur au suivi d'activité : délai de grâce à partir d'aujourd'hui.
      roomActivity.set(code, now);
      continue;
    }
    const pending = !Array.isArray(state?.players) || state.players.length < 2;
    const ttl = (pending ? PENDING_ROOM_TTL_DAYS : ROOM_TTL_DAYS) * DAY_MS;
    if (now - last <= ttl) continue;
    rooms.delete(code);
    roomAuth.delete(code);
    presenceState.delete(code);
    pushSubs.delete(code);
    roomActivity.delete(code);
    purged++;
  }
  for (const code of roomActivity.keys()) {
    if (!rooms.has(code)) roomActivity.delete(code);
  }
  persistActivity();
  if (purged > 0) {
    persistRooms();
    persistAuth();
    persistPush();
    console.log(`Nettoyage : ${purged} salon(s) inactif(s) purgé(s).`);
  }
  return purged;
}

function persistProfiles() {
  const now = Date.now();
  for (const [k, v] of profiles.entries()) {
    if (now - (v.ts || 0) > 24 * 60 * 60 * 1000) {
      profiles.delete(k);
    }
  }
  atomicWrite(PROFILES_FILE, profiles);
}

function sha256Hex(val) {
  return crypto.createHash('sha256').update(String(val || ''), 'utf8').digest('hex');
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || a.length === 0) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

function readCallerCreds(req) {
  const pid = String(req.get('x-duova-pid') || '').trim();
  const secret = String(req.get('x-duova-secret') || '').trim();
  const joinToken = String(req.get('x-duova-join') || '').trim();
  return { pid, secret, joinToken };
}

function isValidSecret(secret) {
  return typeof secret === 'string' && secret.length >= 24 && secret.length <= 256;
}

function isMemberAuthorized(code, current, creds) {
  const auth = roomAuth.get(code);
  if (auth && auth.members) {
    if (!creds.pid || !isValidSecret(creds.secret)) return false;
    const expected = auth.members[creds.pid];
    if (expected) {
      return safeEqualHex(sha256Hex(creds.secret), expected);
    }
    // If room was restored after ephemeral server restart, allow an existing player in current.players
    // who possesses the shared joinToken (derived from the E2EE key) to re-bind their device secret.
    const inPlayers = Boolean(current && Array.isArray(current.players) && current.players.some((p) => p.id === creds.pid));
    if (inPlayers && auth.joinHash && creds.joinToken && creds.joinToken.length >= 16) {
      if (safeEqualHex(sha256Hex(creds.joinToken), auth.joinHash)) {
        auth.members[creds.pid] = sha256Hex(creds.secret);
        if (current.players.every((p) => Boolean(auth.members[p.id]))) {
          auth.joinHash = null;
        }
        persistAuth();
        return true;
      }
    }
    return false;
  }
  // Legacy room created before auth upgrade: require matching existing player ID and upgrade once a valid secret arrives
  if (!current || !Array.isArray(current.players)) return false;
  if (!creds.pid || !current.players.some((p) => p.id === creds.pid)) return false;
  if (isValidSecret(creds.secret)) {
    const nextAuth = { members: { [creds.pid]: sha256Hex(creds.secret) }, joinHash: null };
    roomAuth.set(code, nextAuth);
    persistAuth();
  }
  return true;
}

function isJoinAuthorized(code, current, creds) {
  if (!current || !Array.isArray(current.players) || current.players.length >= 2) return false;
  const auth = roomAuth.get(code);
  if (!auth) return true;
  if (!auth.joinHash) return false;
  if (!creds.joinToken || creds.joinToken.length < 16) return false;
  return safeEqualHex(sha256Hex(creds.joinToken), auth.joinHash);
}

function broadcast(code, payload) {
  const subs = listeners.get(code);
  if (!subs || subs.size === 0) return;
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of [...subs]) {
    if (res.writableEnded || res.destroyed) {
      subs.delete(res);
      continue;
    }
    try {
      res.write(msg);
    } catch {
      subs.delete(res);
    }
  }
  if (subs.size === 0) {
    listeners.delete(code);
  }
}

function pushSummary(msg) {
  if (msg.k === 'card') {
    const lbl = msg.type === 'action' ? 'Nouveau défi' : msg.type === 'prefer' ? 'Nouveau dilemme' : 'Nouvelle question';
    return `${lbl} : ${String(msg.t || '').slice(0, 90)}`;
  }
  if (msg.video) return msg.once ? 'Capsule vidéo éphémère reçue' : 'Capsule vidéo reçue';
  if (msg.img) return msg.once ? 'Photo éphémère reçue' : (msg.t ? `Photo : ${String(msg.t).slice(0, 80)}` : 'Photo reçue');
  if (msg.audio) return 'Message vocal reçu';
  return String(msg.t || '').slice(0, 110);
}

async function notifyPush(code, prevState, nextState) {
  if (!vapidKeys) return;
  const roomMap = pushSubs.get(code);
  if (!roomMap) return;

  let senderId = '';
  let normalBody = 'Nouveau message';

  if (nextState?.cipher) {
    const prevId = prevState?.cipher?.lastId || '';
    const nextId = nextState.cipher.lastId || '';
    if (!nextId || nextId === prevId || !nextState.cipher.lastBy) return;
    senderId = nextState.cipher.lastBy;
    normalBody = nextState.cipher.lastKind === 'card' ? 'Nouveau défi ou question reçu' : 'Nouveau message reçu';
  } else {
    const prevIds = new Set((prevState?.msgs || []).map((m) => m.id));
    const newMsgs = (nextState?.msgs || []).filter((m) => !prevIds.has(m.id) && (m.k === 'm' || m.k === 'card'));
    if (!newMsgs.length) return;
    const latest = newMsgs[newMsgs.length - 1];
    senderId = latest.by;
    normalBody = pushSummary(latest);
  }

  const sender = (nextState.players || []).find((p) => p.id === senderId);
  const normalPayload = JSON.stringify({
    title: sender?.name || 'DUOVA',
    body: normalBody,
    url: `/?join=${code}`,
    tag: `duova-${code}`,
  });
  const discreetPayload = JSON.stringify({
    title: 'DUOVA',
    body: 'Nouveau message',
    url: `/?join=${code}`,
    tag: `duova-${code}`,
  });

  let changed = false;
  for (const [pid, list] of Object.entries(roomMap)) {
    if (pid === senderId || !Array.isArray(list)) continue;
    const kept = [];
    for (const item of list) {
      const targetSub = item?.sub || item;
      if (!targetSub?.endpoint || !isSafePushUrl(targetSub.endpoint)) continue;
      const isDiscreet = !!item?.discreet;
      try {
        await webpush.sendNotification(targetSub, isDiscreet ? discreetPayload : normalPayload);
        kept.push(item);
      } catch (err) {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) {
          changed = true;
        } else {
          kept.push(item);
        }
      }
    }
    roomMap[pid] = kept;
  }
  if (changed) persistPush();
}

const SAFE_IMG_RE = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_VID_RE = /^data:video\/(mp4|webm|quicktime|ogg|x-matroska)(?:;[a-z0-9_.=,"' /-]{1,80})*;base64,[A-Za-z0-9+/=]+$/i;
const SAFE_AUD_RE = /^data:audio\/(mp4|webm|mpeg|ogg|wav|aac|x-m4a)(?:;[a-z0-9_.=,"' /-]{1,80})*;base64,[A-Za-z0-9+/=]+$/i;
const B64_RE = /^[A-Za-z0-9+/=]+$/;
const ID_RE = /^[A-Za-z0-9_-]{3,64}$/;

function isSafeDataUrl(val, kind) {
  if (typeof val !== 'string') return false;
  if (kind === 'img') return SAFE_IMG_RE.test(val);
  if (kind === 'video') return SAFE_VID_RE.test(val);
  if (kind === 'audio') return SAFE_AUD_RE.test(val);
  return false;
}

function isSafePushUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || !host.includes('.')) return false;
    if (net.isIP(host) !== 0) return false;
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.arpa')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function sanitizeRoomState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!Number.isInteger(raw.rev) || raw.rev < 0 || raw.rev > 1e9) return null;
  if (!Array.isArray(raw.players) || raw.players.length < 1 || raw.players.length > 2) return null;

  const players = [];
  const seenIds = new Set();
  for (const p of raw.players) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
    if (typeof p.id !== 'string' || !ID_RE.test(p.id) || seenIds.has(p.id)) return null;
    if (typeof p.name !== 'string' || p.name.trim().length < 1 || p.name.length > 30) return null;
    seenIds.add(p.id);
    players.push({ id: p.id, name: p.name.trim() });
  }

  const host = typeof raw.host === 'string' && ID_RE.test(raw.host) ? raw.host : players[0].id;

  if (raw.cipher !== undefined) {
    const c = raw.cipher;
    if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
    if (c.v !== 1) return null;
    if (typeof c.iv !== 'string' || c.iv.length < 12 || c.iv.length > 64 || !B64_RE.test(c.iv)) return null;
    if (typeof c.ct !== 'string' || c.ct.length < 16 || c.ct.length > 24 * 1024 * 1024 || !B64_RE.test(c.ct)) return null;
    const cipher = { v: 1, iv: c.iv, ct: c.ct };
    if (typeof c.lastId === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(c.lastId)) cipher.lastId = c.lastId;
    if (typeof c.lastBy === 'string' && ID_RE.test(c.lastBy)) cipher.lastBy = c.lastBy;
    if (c.lastKind === 'm' || c.lastKind === 'card') cipher.lastKind = c.lastKind;
    return {
      rev: raw.rev,
      players,
      host,
      cipher,
      msgs: [],
      moments: [],
      history: [],
      seen: [],
      custom: { action: [], verite: [] },
      game: null,
    };
  }

  if (!Array.isArray(raw.msgs) || raw.msgs.length > 130) return null;
  for (const m of raw.msgs) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
    if (m.img !== undefined && !isSafeDataUrl(m.img, 'img')) return null;
    if (m.video !== undefined && !isSafeDataUrl(m.video, 'video')) return null;
    if (m.audio !== undefined && !isSafeDataUrl(m.audio, 'audio')) return null;
  }
  if (Array.isArray(raw.moments)) {
    if (raw.moments.length > 100) return null;
    for (const m of raw.moments) {
      if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
      if (m.img && !isSafeDataUrl(m.img, 'img')) return null;
      if (m.video && !isSafeDataUrl(m.video, 'video')) return null;
      if (m.audio && !isSafeDataUrl(m.audio, 'audio')) return null;
    }
  }
  return {
    rev: raw.rev,
    players,
    host,
    tz: typeof raw.tz === 'string' ? raw.tz.slice(0, 64) : 'Europe/Paris',
    msgs: raw.msgs,
    game: raw.game ?? null,
    streak: raw.streak ?? { n: 0, best: 0, last: '', day: '', done: {} },
    custom: raw.custom ?? { action: [], verite: [] },
    seen: Array.isArray(raw.seen) ? raw.seen.slice(0, 500) : [],
    stats: raw.stats ?? { done: 0, passed: 0, refused: 0, actions: 0, verites: 0, prefers: 0, byPlayer: {} },
    moments: Array.isArray(raw.moments) ? raw.moments : [],
    history: Array.isArray(raw.history) ? raw.history.slice(0, 50) : [],
    wishlist: Array.isArray(raw.wishlist) ? raw.wishlist.slice(0, 80) : [],
    dates: Array.isArray(raw.dates) ? raw.dates.slice(0, 30) : [],
    goals: Array.isArray(raw.goals) ? raw.goals.slice(0, 15) : [],
    appearance: raw.appearance && typeof raw.appearance === 'object' ? raw.appearance : undefined,
  };
}

const rateBuckets = new Map();
function rateLimit(name, max, windowMs) {
  return (req, res, next) => {
    const key = `${name}:${req.ip || 'unknown'}`;
    const now = Date.now();
    let rec = rateBuckets.get(key);
    if (!rec || now >= rec.reset) {
      rec = { count: 0, reset: now + windowMs };
      rateBuckets.set(key, rec);
    }
    rec.count += 1;
    if (rec.count > max) {
      return res.status(429).json({ error: 'Trop de tentatives, réessaie dans un moment.' });
    }
    if (rateBuckets.size > 5000) {
      for (const [k, v] of rateBuckets.entries()) {
        if (now >= v.reset) rateBuckets.delete(k);
      }
    }
    return next();
  };
}

function verifySameOrigin(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const origin = req.get('origin');
  if (!origin) return next();
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const rawHost = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim().toLowerCase();
    if (rawHost && originHost === rawHost) return next();
  } catch {
    // Reject invalid Origin
  }
  return res.status(403).json({ error: 'Origine non autorisée.' });
}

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
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  next();
}, verifySameOrigin);
app.use(express.json({ limit: '25mb' }));
app.use(
  express.static(path.join(__dirname, 'public'), {
    setHeaders(res, filePath) {
      if (filePath.endsWith('.webmanifest')) {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      } else if (filePath.endsWith('sw.js')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  })
);

function serveApp(_req, res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'`
  );
  res.setHeader('Cache-Control', 'no-store');
  try {
    const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8').replace('<script>', `<script nonce="${nonce}">`);
    return res.type('html').send(html);
  } catch {
    return res.status(500).send('Erreur de chargement.');
  }
}

app.get('/healthz', (_req, res) => {
  res.status(200).json({ ok: true });
});

app.get('/api/push/key', (_req, res) => {
  if (!vapidKeys) return res.status(503).json({ error: 'Push indisponible.' });
  return res.json({ publicKey: vapidKeys.publicKey });
});

app.post('/api/rooms/:code/push', rateLimit('push', 40, 60000), (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const { pid, subscription, discreet } = req.body || {};
  const creds = readCallerCreds(req);
  const current = rooms.get(code);
  if (!/^[A-Z0-9]{5}$/.test(code) || !current) {
    return res.status(404).json({ error: 'Duo introuvable.' });
  }
  if (!isMemberAuthorized(code, current, creds) || pid !== creds.pid) {
    return res.status(403).json({ error: 'Accès refusé.' });
  }
  const keys = subscription?.keys;
  const validKeys =
    keys &&
    typeof keys === 'object' &&
    typeof keys.p256dh === 'string' &&
    keys.p256dh.length >= 16 &&
    keys.p256dh.length <= 256 &&
    typeof keys.auth === 'string' &&
    keys.auth.length >= 8 &&
    keys.auth.length <= 128;
  if (!isSafePushUrl(subscription?.endpoint) || !validKeys) {
    return res.status(400).json({ error: 'Requête invalide.' });
  }
  let roomMap = pushSubs.get(code);
  if (!roomMap) {
    roomMap = {};
    pushSubs.set(code, roomMap);
  }
  const list = Array.isArray(roomMap[pid]) ? roomMap[pid] : [];
  const cleanSub = {
    endpoint: subscription.endpoint,
    keys: { p256dh: keys.p256dh, auth: keys.auth },
  };
  const filtered = list.filter((s) => (s?.endpoint || s?.sub?.endpoint) !== cleanSub.endpoint);
  filtered.push({ endpoint: cleanSub.endpoint, sub: cleanSub, discreet: !!discreet });
  roomMap[pid] = filtered.slice(-5);
  persistPush();
  return res.json({ ok: true });
});

app.delete('/api/rooms/:code/push', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const { pid, endpoint } = req.body || {};
  const creds = readCallerCreds(req);
  const current = rooms.get(code);
  if (!/^[A-Z0-9]{5}$/.test(code) || !current) {
    return res.status(404).json({ error: 'Duo introuvable.' });
  }
  if (!isMemberAuthorized(code, current, creds) || pid !== creds.pid) {
    return res.status(403).json({ error: 'Accès refusé.' });
  }
  const roomMap = pushSubs.get(code);
  if (roomMap && pid && Array.isArray(roomMap[pid])) {
    roomMap[pid] = endpoint ? roomMap[pid].filter((s) => (s?.endpoint || s?.sub?.endpoint) !== endpoint) : [];
    persistPush();
  }
  return res.json({ ok: true });
});

app.get('/api/rooms/:code', rateLimit('room-get', 300, 60000), (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) {
    return res.status(400).json({ error: 'Code invalide.' });
  }
  const state = rooms.get(code);
  if (!state) {
    if (deletedRooms.has(code)) {
      return res.status(410).json({ error: 'Ce duo a été supprimé.', deleted: true });
    }
    return res.status(404).json({ error: 'Duo introuvable.' });
  }
  const creds = readCallerCreds(req);
  if (!isMemberAuthorized(code, state, creds) && !isJoinAuthorized(code, state, creds)) {
    return res.status(403).json({ error: 'Lien secret requis pour accéder à ce duo.' });
  }
  return res.json({ state, presence: getFreshPresence(code) });
});

app.post('/api/rooms', rateLimit('room-create', 20, 60000), (req, res) => {
  const code = String(req.body?.code || '').toUpperCase();
  const state = sanitizeRoomState(req.body?.state);
  const creds = readCallerCreds(req);
  if (!/^[A-Z0-9]{5}$/.test(code) || !state || state.players.length !== 1) {
    return res.status(400).json({ error: 'Requête invalide.' });
  }
  if (creds.pid !== state.players[0].id || !isValidSecret(creds.secret)) {
    return res.status(403).json({ error: 'Authentification du joueur requise.' });
  }
  if (rooms.has(code)) {
    return res.status(409).json({ error: 'Code déjà pris, réessaie.' });
  }
  deletedRooms.delete(code);
  const joinHash = creds.joinToken && creds.joinToken.length >= 16 ? sha256Hex(creds.joinToken) : null;
  roomAuth.set(code, {
    members: { [creds.pid]: sha256Hex(creds.secret) },
    joinHash,
  });
  rooms.set(code, state);
  touchRoom(code);
  persistAuth();
  persistRooms();
  persistActivity();
  persistDeleted();
  return res.status(201).json({ state });
});

app.post('/api/rooms/restore', rateLimit('room-restore', 40, 60000), (req, res) => {
  const code = String(req.body?.code || '').toUpperCase();
  const state = sanitizeRoomState(req.body?.state);
  const creds = readCallerCreds(req);
  if (!/^[A-Z0-9]{5}$/.test(code) || !state) {
    return res.status(400).json({ error: 'Requête invalide.' });
  }
  if (deletedRooms.has(code)) {
    return res.status(410).json({ error: 'Ce duo a été supprimé.', deleted: true });
  }
  if (!creds.pid || !isValidSecret(creds.secret) || !state.players.some((p) => p.id === creds.pid)) {
    return res.status(403).json({ error: 'Authentification du joueur requise.' });
  }
  if (!creds.joinToken || creds.joinToken.length < 16) {
    return res.status(403).json({ error: 'Clé secrète du duo requise.' });
  }
  const existing = rooms.get(code);
  if (existing) {
    if (!isMemberAuthorized(code, existing, creds)) {
      return res.status(403).json({ error: 'Accès refusé.' });
    }
    if ((state.rev || 0) > (existing.rev || 0)) {
      rooms.set(code, state);
      persistRooms();
      broadcast(code, { type: 'state', state });
      return res.json({ state });
    }
    return res.json({ state: existing });
  }
  roomAuth.set(code, {
    members: { [creds.pid]: sha256Hex(creds.secret) },
    joinHash: sha256Hex(creds.joinToken),
  });
  rooms.set(code, state);
  touchRoom(code);
  persistAuth();
  persistRooms();
  persistActivity();
  return res.status(201).json({ state });
});

app.put('/api/rooms/:code', rateLimit('room-put', 240, 60000), (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const rev = req.body?.rev;
  const state = sanitizeRoomState(req.body?.state);
  const creds = readCallerCreds(req);
  if (!/^[A-Z0-9]{5}$/.test(code) || !state) {
    return res.status(400).json({ error: 'Requête invalide.' });
  }
  const current = rooms.get(code);
  if (!current) {
    if (deletedRooms.has(code)) {
      return res.status(410).json({ error: 'Ce duo a été supprimé.', deleted: true });
    }
    return res.status(404).json({ error: 'Salon introuvable.' });
  }
  if (!creds.pid || !isValidSecret(creds.secret)) {
    return res.status(403).json({ error: 'Authentification requise.' });
  }

  let auth = roomAuth.get(code);
  const isMember = isMemberAuthorized(code, current, creds);
  auth = roomAuth.get(code);

  const nextIds = new Set(state.players.map((p) => p.id));
  if (Array.isArray(current.players) && current.players.some((p) => !nextIds.has(p.id))) {
    return res.status(403).json({ error: 'Action non autorisée sur ce duo.' });
  }

  if (!isMember) {
    const canJoin = isJoinAuthorized(code, current, creds);
    const addingSelfOnly =
      current.players.length === 1 &&
      state.players.length === 2 &&
      state.players.some((p) => p.id === creds.pid) &&
      !current.players.some((p) => p.id === creds.pid);
    if (!canJoin || !addingSelfOnly) {
      return res.status(403).json({ error: 'Accès non autorisé à ce duo.' });
    }
    if ((current.rev || 0) !== rev) {
      return res.status(409).json({ conflict: true });
    }
    const nextMembers = { ...(auth?.members || {}) };
    nextMembers[creds.pid] = sha256Hex(creds.secret);
    roomAuth.set(code, { members: nextMembers, joinHash: null });
    persistAuth();
  } else {
    if ((current.rev || 0) !== rev) {
      return res.status(409).json({ conflict: true });
    }
    if (state.players.length > current.players.length) {
      return res.status(403).json({ error: 'Seul le partenaire invité peut s’ajouter lui-même.' });
    }
  }

  rooms.set(code, state);
  touchRoom(code);
  persistRooms();
  persistActivity();
  broadcast(code, { type: 'state', state });
  notifyPush(code, current, state).catch(() => {});
  return res.json({ ok: true, state });
});

app.delete('/api/rooms/:code', rateLimit('room-del', 20, 60000), (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) {
    return res.status(400).json({ error: 'Code invalide.' });
  }
  const current = rooms.get(code);
  if (!current) {
    return res.status(404).json({ error: 'Duo introuvable.' });
  }
  const creds = readCallerCreds(req);
  if (!isMemberAuthorized(code, current, creds)) {
    return res.status(403).json({ error: 'Seul un membre du duo peut le supprimer.' });
  }
  rooms.delete(code);
  roomAuth.delete(code);
  presenceState.delete(code);
  pushSubs.delete(code);
  roomActivity.delete(code);
  deletedRooms.set(code, Date.now());
  persistActivity();
  persistRooms();
  persistAuth();
  persistPush();
  persistDeleted();
  broadcast(code, { type: 'deleted' });
  return res.json({ ok: true });
});

function getFreshPresence(code) {
  const roomPres = presenceState.get(code);
  if (!roomPres) return {};
  const now = Date.now();
  const out = {};
  for (const [id, info] of Object.entries(roomPres)) {
    if (info && now - (info.ts || 0) < 45000) {
      out[id] = info;
    } else {
      delete roomPres[id];
    }
  }
  return out;
}

app.post('/api/rooms/:code/presence', rateLimit('presence', 240, 60000), (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const { pid, status } = req.body || {};
  const creds = readCallerCreds(req);
  const current = rooms.get(code);
  if (!/^[A-Z0-9]{5}$/.test(code) || !current) {
    return res.status(404).json({ error: 'Duo introuvable.' });
  }
  if (!isMemberAuthorized(code, current, creds) || pid !== creds.pid) {
    return res.status(403).json({ error: 'Accès refusé.' });
  }
  const allowed = new Set(['online', 'typing', 'recording', 'offline', 'pulse']);
  const safeStatus = allowed.has(status) ? status : 'online';
  const ts = Date.now();
  let roomPres = presenceState.get(code);
  if (!roomPres) {
    roomPres = {};
    presenceState.set(code, roomPres);
  }
  if (safeStatus === 'pulse') {
    roomPres[pid] = { status: roomPres[pid]?.status && roomPres[pid].status !== 'offline' ? roomPres[pid].status : 'online', ts };
    broadcast(code, { type: 'pulse', pid, ts });
    return res.json({ ok: true, presence: getFreshPresence(code) });
  }
  if (safeStatus === 'offline') {
    delete roomPres[pid];
  } else {
    roomPres[pid] = { status: safeStatus, ts };
  }
  broadcast(code, { type: 'presence', pid, status: safeStatus, ts });
  return res.json({ ok: true, presence: getFreshPresence(code) });
});

app.post('/api/rooms/:code/sse-token', rateLimit('sse-tok', 180, 60000), (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) {
    return res.status(400).json({ error: 'Code invalide.' });
  }
  const current = rooms.get(code);
  if (!current) {
    if (deletedRooms.has(code)) {
      return res.status(410).json({ error: 'Ce duo a été supprimé.', deleted: true });
    }
    return res.status(404).json({ error: 'Duo introuvable.' });
  }
  const creds = readCallerCreds(req);
  if (!isMemberAuthorized(code, current, creds)) {
    return res.status(403).json({ error: 'Accès refusé.' });
  }
  const now = Date.now();
  if (sseTickets.size > 2000) {
    for (const [k, v] of sseTickets.entries()) {
      if (now >= v.exp) sseTickets.delete(k);
    }
  }
  const ticket = crypto.randomBytes(24).toString('base64url');
  sseTickets.set(ticket, { code, pid: creds.pid, exp: now + 30000 });
  return res.json({ ticket });
});

app.get('/api/rooms/:code/events', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const ticket = String(req.query?.t || '');
  if (!/^[A-Z0-9]{5}$/.test(code) || !ticket) {
    return res.status(401).end();
  }
  const entry = sseTickets.get(ticket);
  sseTickets.delete(ticket);
  if (!entry || entry.code !== code || Date.now() >= entry.exp) {
    return res.status(401).end();
  }

  req.socket?.setTimeout?.(0);
  req.socket?.setNoDelay?.(true);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  res.write('retry: 3000\n: connected\n\n');

  const snapshot = presenceState.get(code);
  if (snapshot) {
    res.write(`data: ${JSON.stringify({ type: 'presence_snapshot', map: snapshot })}\n\n`);
  }

  let subs = listeners.get(code);
  if (!subs) {
    subs = new Set();
    listeners.set(code, subs);
  }
  subs.add(res);

  let cleaned = false;
  let keepAlive = null;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(keepAlive);
    subs.delete(res);
    if (subs.size === 0) {
      listeners.delete(code);
    }
  };

  keepAlive = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }
    try {
      res.write('event: ping\ndata: {}\n\n');
    } catch {
      cleanup();
    }
  }, 15000);

  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
});

app.post('/api/transfer', rateLimit('transfer-gen', 10, 60000), (req, res) => {
  const blob = req.body?.blob;
  if (
    !blob ||
    typeof blob !== 'object' ||
    Array.isArray(blob) ||
    blob.v !== 1 ||
    typeof blob.salt !== 'string' ||
    blob.salt.length < 16 ||
    blob.salt.length > 64 ||
    !B64_RE.test(blob.salt) ||
    typeof blob.iv !== 'string' ||
    blob.iv.length < 12 ||
    blob.iv.length > 64 ||
    !B64_RE.test(blob.iv) ||
    typeof blob.ct !== 'string' ||
    blob.ct.length < 16 ||
    blob.ct.length > 65536 ||
    !B64_RE.test(blob.ct)
  ) {
    return res.status(400).json({ error: 'Profil chiffré invalide.' });
  }
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(chars.length)];
  }
  profiles.set(code, { blob: { v: 1, salt: blob.salt, iv: blob.iv, ct: blob.ct }, ts: Date.now() });
  persistProfiles();
  return res.status(201).json({ code });
});

app.get('/api/transfer/:code', rateLimit('transfer-use', 12, 60000), (req, res) => {
  const code = String(req.params.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    return res.status(400).json({ error: 'Code à 6 caractères requis.' });
  }
  const entry = profiles.get(code);
  if (!entry || Date.now() - (entry.ts || 0) > 24 * 60 * 60 * 1000 || !entry.blob) {
    return res.status(404).json({ error: 'Code expiré ou introuvable.' });
  }
  profiles.delete(code);
  persistProfiles();
  return res.json({ blob: entry.blob });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Route introuvable.' });
});

app.use((err, _req, res, _next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Fichier trop volumineux.' });
  }
  return res.status(500).json({ error: 'Erreur serveur.' });
});

app.get('/', serveApp);
app.use(serveApp);

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on http://0.0.0.0:${PORT}`);
});

purgeInactiveRooms();
setInterval(purgeInactiveRooms, CLEANUP_EVERY_MS).unref();

function shutdown() {
  persistRooms();
  persistAuth();
  persistProfiles();
  persistPush();
  persistDeleted();
  persistActivity();
  for (const subs of listeners.values()) {
    for (const res of subs) {
      try { res.end(); } catch {}
    }
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
