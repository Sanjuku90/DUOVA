import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import * as webpush from 'web-push';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const ROOMS_FILE = path.join(DATA_DIR, 'duova-rooms.json');
const PROFILES_FILE = path.join(DATA_DIR, 'duova-profiles.json');
const PUSH_FILE = path.join(DATA_DIR, 'duova-push.json');
const VAPID_FILE = path.join(DATA_DIR, 'duova-vapid.json');
const LEGACY_FILE = '/tmp/aov-rooms.json';

app.set('trust proxy', 1);
fs.mkdirSync(DATA_DIR, { recursive: true });

const rooms = new Map();
const profiles = new Map();
const pushSubs = new Map();
const listeners = new Map();
const presenceState = new Map();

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
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(map)));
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
loadJsonMap(PROFILES_FILE, profiles);
loadJsonMap(PUSH_FILE, pushSubs);

let vapidKeys = null;
try {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    vapidKeys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else if (fs.existsSync(VAPID_FILE)) {
    vapidKeys = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
  } else {
    vapidKeys = webpush.generateVAPIDKeys();
    fs.writeFileSync(VAPID_FILE, JSON.stringify(vapidKeys));
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:contact@duova.app', vapidKeys.publicKey, vapidKeys.privateKey);
} catch {
  vapidKeys = null;
}

function persistRooms() {
  atomicWrite(ROOMS_FILE, rooms);
}

function persistPush() {
  atomicWrite(PUSH_FILE, pushSubs);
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

function broadcast(code, payload) {
  const subs = listeners.get(code);
  if (!subs) return;
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of subs) {
    res.write(msg);
  }
}

function pushSummary(msg) {
  if (msg.k === 'card') {
    const lbl = msg.type === 'action' ? 'Nouveau défi' : msg.type === 'prefer' ? 'Nouveau dilemme' : 'Nouvelle question';
    return `${lbl} : ${String(msg.t || '').slice(0, 90)}`;
  }
  if (msg.video) return 'Capsule vidéo reçue';
  if (msg.img) return msg.t ? `Photo : ${String(msg.t).slice(0, 80)}` : 'Photo reçue';
  if (msg.audio) return 'Message vocal reçu';
  return String(msg.t || '').slice(0, 110);
}

async function notifyPush(code, prevState, nextState) {
  if (!vapidKeys) return;
  const roomMap = pushSubs.get(code);
  if (!roomMap) return;
  const prevIds = new Set((prevState?.msgs || []).map((m) => m.id));
  const newMsgs = (nextState?.msgs || []).filter((m) => !prevIds.has(m.id) && (m.k === 'm' || m.k === 'card'));
  if (!newMsgs.length) return;
  const latest = newMsgs[newMsgs.length - 1];
  const sender = (nextState.players || []).find((p) => p.id === latest.by);
  const payload = JSON.stringify({
    title: sender?.name || 'DUOVA',
    body: pushSummary(latest),
    url: `/?join=${code}`,
    tag: `duova-${code}`,
  });

  let changed = false;
  for (const [pid, list] of Object.entries(roomMap)) {
    if (pid === latest.by || !Array.isArray(list)) continue;
    const kept = [];
    for (const sub of list) {
      try {
        await webpush.sendNotification(sub, payload);
        kept.push(sub);
      } catch (err) {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) {
          changed = true;
        } else {
          kept.push(sub);
        }
      }
    }
    roomMap[pid] = kept;
  }
  if (changed) persistPush();
}

app.use(express.json({ limit: '15mb' }));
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

app.get('/healthz', (_req, res) => {
  res.status(200).json({ ok: true });
});

app.get('/api/push/key', (_req, res) => {
  if (!vapidKeys) return res.status(503).json({ error: 'Push indisponible.' });
  return res.json({ publicKey: vapidKeys.publicKey });
});

app.post('/api/rooms/:code/push', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const { pid, subscription } = req.body || {};
  if (!/^[A-Z0-9]{5}$/.test(code) || typeof pid !== 'string' || !subscription?.endpoint) {
    return res.status(400).json({ error: 'Requête invalide.' });
  }
  let roomMap = pushSubs.get(code);
  if (!roomMap) {
    roomMap = {};
    pushSubs.set(code, roomMap);
  }
  const list = Array.isArray(roomMap[pid]) ? roomMap[pid] : [];
  const filtered = list.filter((s) => s.endpoint !== subscription.endpoint);
  filtered.push(subscription);
  roomMap[pid] = filtered.slice(-5);
  persistPush();
  return res.json({ ok: true });
});

app.delete('/api/rooms/:code/push', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const { pid, endpoint } = req.body || {};
  const roomMap = pushSubs.get(code);
  if (roomMap && pid && Array.isArray(roomMap[pid])) {
    roomMap[pid] = endpoint ? roomMap[pid].filter((s) => s.endpoint !== endpoint) : [];
    persistPush();
  }
  return res.json({ ok: true });
});

app.get('/api/rooms/:code', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) {
    return res.status(400).json({ error: 'Code invalide.' });
  }
  const state = rooms.get(code);
  if (!state) {
    return res.status(404).json({ error: 'Duo introuvable.' });
  }
  return res.json({ state });
});

app.post('/api/rooms', (req, res) => {
  const code = String(req.body?.code || '').toUpperCase();
  const state = req.body?.state;
  if (!/^[A-Z0-9]{5}$/.test(code) || !state || typeof state !== 'object') {
    return res.status(400).json({ error: 'Requête invalide.' });
  }
  if (rooms.has(code)) {
    return res.status(409).json({ error: 'Code déjà pris, réessaie.' });
  }
  rooms.set(code, state);
  persistRooms();
  return res.status(201).json({ state });
});

app.put('/api/rooms/:code', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const { state, rev } = req.body || {};
  if (!/^[A-Z0-9]{5}$/.test(code) || !state || typeof state !== 'object') {
    return res.status(400).json({ error: 'Requête invalide.' });
  }
  const current = rooms.get(code);
  if (!current) {
    return res.status(404).json({ error: 'Salon introuvable.' });
  }
  if ((current.rev || 0) !== rev) {
    return res.status(409).json({ conflict: true });
  }
  rooms.set(code, state);
  persistRooms();
  broadcast(code, { type: 'state', state });
  notifyPush(code, current, state).catch(() => {});
  return res.json({ ok: true, state });
});

app.delete('/api/rooms/:code', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) {
    return res.status(400).json({ error: 'Code invalide.' });
  }
  rooms.delete(code);
  presenceState.delete(code);
  persistRooms();
  broadcast(code, { type: 'deleted' });
  return res.json({ ok: true });
});

app.post('/api/rooms/:code/presence', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const { pid, status } = req.body || {};
  if (!/^[A-Z0-9]{5}$/.test(code) || typeof pid !== 'string' || !pid) {
    return res.status(400).json({ error: 'Requête invalide.' });
  }
  const allowed = new Set(['online', 'typing', 'recording', 'offline']);
  const safeStatus = allowed.has(status) ? status : 'online';
  const ts = Date.now();
  let roomPres = presenceState.get(code);
  if (!roomPres) {
    roomPres = {};
    presenceState.set(code, roomPres);
  }
  if (safeStatus === 'offline') {
    delete roomPres[pid];
  } else {
    roomPres[pid] = { status: safeStatus, ts };
  }
  broadcast(code, { type: 'presence', pid, status: safeStatus, ts });
  return res.json({ ok: true });
});

app.get('/api/rooms/:code/events', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) {
    return res.status(400).end();
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');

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

  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    subs.delete(res);
    if (subs.size === 0) {
      listeners.delete(code);
    }
  });
});

app.post('/api/transfer', (req, res) => {
  const { id, name, rooms: userRooms } = req.body || {};
  if (typeof id !== 'string' || id.length < 8 || typeof name !== 'string' || name.trim().length < 2) {
    return res.status(400).json({ error: 'Profil invalide.' });
  }
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(chars.length)];
  }
  const cleanRooms = Array.isArray(userRooms)
    ? userRooms.filter((c) => typeof c === 'string' && /^[A-Z0-9]{5}$/.test(c)).slice(0, 30)
    : [];
  profiles.set(code, { id, name: name.trim().slice(0, 20), rooms: cleanRooms, ts: Date.now() });
  persistProfiles();
  return res.status(201).json({ code });
});

app.get('/api/transfer/:code', (req, res) => {
  const code = String(req.params.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    return res.status(400).json({ error: 'Code à 6 caractères requis.' });
  }
  const entry = profiles.get(code);
  if (!entry || Date.now() - (entry.ts || 0) > 24 * 60 * 60 * 1000) {
    return res.status(404).json({ error: 'Code expiré ou introuvable.' });
  }
  return res.json({ id: entry.id, name: entry.name, rooms: entry.rooms || [] });
});

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.use((_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on http://0.0.0.0:${PORT}`);
});

function shutdown() {
  persistRooms();
  persistProfiles();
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
