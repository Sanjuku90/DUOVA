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
const LUDO_HTML_PATH = path.join(__dirname, 'ludo.html');
const CONSOLE_DIR = path.join(__dirname, 'console');
const CONSOLE_HTML_PATH = path.join(CONSOLE_DIR, 'index.html');
const CONSOLE_CSS_PATH = path.join(CONSOLE_DIR, 'admin.css');
const CONSOLE_JS_PATH = path.join(CONSOLE_DIR, 'admin.js');
const RAW_ADMIN_SLUG = String(process.env.ADMIN_PATH || '/_duova-studio-7k9x').trim().replace(/^\/+|\/+$/g, '').replace(/[^A-Za-z0-9_-]/g, '');
const SAFE_ADMIN_SLUG = RAW_ADMIN_SLUG && !['api', 'ludo', 'admin', 'healthz', 'vendor'].includes(RAW_ADMIN_SLUG.toLowerCase()) ? RAW_ADMIN_SLUG : '_duova-studio-7k9x';
const ADMIN_PATH = `/${SAFE_ADMIN_SLUG}`;
const ADMIN_API_BASE = `/api${ADMIN_PATH}`;
const ROOMS_FILE = path.join(DATA_DIR, 'duova-rooms.json');
const AUTH_FILE = path.join(DATA_DIR, 'duova-auth.json');
const PROFILES_FILE = path.join(DATA_DIR, 'duova-profiles.json');
const PUSH_FILE = path.join(DATA_DIR, 'duova-push.json');
const VAPID_FILE = path.join(DATA_DIR, 'duova-vapid.json');
const DELETED_FILE = path.join(DATA_DIR, 'duova-deleted.json');
const IPBANS_FILE = path.join(DATA_DIR, 'duova-ipbans.json');
const TELEMETRY_FILE = path.join(DATA_DIR, 'duova-telemetry.json');
const ADMIN_AUTH_FILE = path.join(DATA_DIR, 'duova-admin.json');
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const ADMIN_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const SERVER_START_TIME = Date.now();
const RAW_TTL_DAYS = process.env.ROOM_TTL_DAYS !== undefined && process.env.ROOM_TTL_DAYS !== '' ? Number(process.env.ROOM_TTL_DAYS) : 30;
const DEFAULT_ROOM_TTL_DAYS = Number.isInteger(RAW_TTL_DAYS) && RAW_TTL_DAYS >= 0 && RAW_TTL_DAYS <= 365 ? RAW_TTL_DAYS : 30;
const ALLOWED_TTL_DAYS = new Set([0, 1, 7, 30, 90, DEFAULT_ROOM_TTL_DAYS]);
const DAY_MS = 24 * 60 * 60 * 1000;
const TRANSFER_FAIL_WINDOW_MS = 15 * 60 * 1000;
const TRANSFER_MAX_FAILS = 5;
const TRANSFER_BLOCK_DURATIONS_MS = [15 * 60 * 1000, 2 * 60 * 60 * 1000, 24 * 60 * 60 * 1000];
const ADMIN_MAX_FAILS = 3;
const ADMIN_BLOCK_DURATIONS_MS = [30 * 60 * 1000, 2 * 60 * 60 * 1000, 24 * 60 * 60 * 1000];
const TRANSFER_STRIKE_DECAY_MS = 24 * 60 * 60 * 1000;
const TRANSFER_MAX_CODE_FAILS = 8;

app.set('trust proxy', 1);
fs.mkdirSync(DATA_DIR, { recursive: true });

const rooms = new Map();
const roomAuth = new Map();
const profiles = new Map();
const pushSubs = new Map();
const deletedRooms = new Map();
const ipBans = new Map();
const listeners = new Map();
const presenceState = new Map();
const sseTickets = new Map();
const lastTouchSave = new Map();
const adminListeners = new Set();
const adminSseTickets = new Map();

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

function atomicWriteObj(filePath, obj) {
  try {
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } catch {
    // Ignore ephemeral filesystem errors
  }
}

loadJsonMap(ROOMS_FILE, rooms);
loadJsonMap(AUTH_FILE, roomAuth);
loadJsonMap(PROFILES_FILE, profiles);
loadJsonMap(PUSH_FILE, pushSubs);
loadJsonMap(DELETED_FILE, deletedRooms);
loadJsonMap(IPBANS_FILE, ipBans);

const telemetryStore = {
  issues: {},
  events: [],
  devices: {},
};
try {
  if (fs.existsSync(TELEMETRY_FILE)) {
    const savedTel = JSON.parse(fs.readFileSync(TELEMETRY_FILE, 'utf8'));
    if (savedTel && typeof savedTel === 'object') {
      if (savedTel.issues && typeof savedTel.issues === 'object' && !Array.isArray(savedTel.issues)) {
        telemetryStore.issues = savedTel.issues;
      }
      if (Array.isArray(savedTel.events)) {
        telemetryStore.events = savedTel.events.slice(-1500);
      }
      if (savedTel.devices && typeof savedTel.devices === 'object' && !Array.isArray(savedTel.devices)) {
        telemetryStore.devices = savedTel.devices;
      }
    }
  }
} catch {
  // Ignore corrupted telemetry cache on boot
}

let telemetrySaveTimer = null;
function persistTelemetryNow() {
  if (telemetrySaveTimer) {
    clearTimeout(telemetrySaveTimer);
    telemetrySaveTimer = null;
  }
  atomicWriteObj(TELEMETRY_FILE, telemetryStore);
}

function scheduleTelemetrySave() {
  if (telemetrySaveTimer) return;
  telemetrySaveTimer = setTimeout(() => {
    telemetrySaveTimer = null;
    atomicWriteObj(TELEMETRY_FILE, telemetryStore);
  }, 1500);
  telemetrySaveTimer.unref?.();
}

let adminClaimedAuth = null;
try {
  if (fs.existsSync(ADMIN_AUTH_FILE)) {
    const parsedAdmin = JSON.parse(fs.readFileSync(ADMIN_AUTH_FILE, 'utf8'));
    if (parsedAdmin && typeof parsedAdmin.salt === 'string' && typeof parsedAdmin.hash === 'string') {
      adminClaimedAuth = parsedAdmin;
    }
  }
} catch {
  adminClaimedAuth = null;
}

function isAdminConfigured() {
  const envCode = String(process.env.ADMIN_PASSCODE || '').trim();
  return Boolean(envCode || (adminClaimedAuth && adminClaimedAuth.hash));
}

function verifyAdminPasscode(passcode) {
  const candidate = String(passcode || '');
  if (!candidate || candidate.length > 200) return false;
  const envCode = String(process.env.ADMIN_PASSCODE || '').trim();
  if (envCode) {
    const a = crypto.createHash('sha256').update(candidate, 'utf8').digest();
    const b = crypto.createHash('sha256').update(envCode, 'utf8').digest();
    return crypto.timingSafeEqual(a, b);
  }
  if (!adminClaimedAuth?.salt || !adminClaimedAuth?.hash) return false;
  try {
    const derived = crypto.scryptSync(candidate, adminClaimedAuth.salt, 64);
    const expected = Buffer.from(adminClaimedAuth.hash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function issueAdminToken() {
  const now = Date.now();
  const payload = Buffer.from(JSON.stringify({ iat: now, exp: now + ADMIN_TOKEN_TTL_MS, jti: crypto.randomBytes(8).toString('hex') }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', ADMIN_SESSION_SECRET).update(payload).digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt: now + ADMIN_TOKEN_TTL_MS };
}

function verifyAdminToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;
  try {
    const expected = crypto.createHmac('sha256', ADMIN_SESSION_SECRET).update(payload).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed || !Number.isFinite(parsed.exp) || Date.now() >= parsed.exp) return false;
    return true;
  } catch {
    return false;
  }
}

function requireAdmin(req, res, next) {
  const auth = String(req.get('authorization') || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!verifyAdminToken(token)) {
    return res.status(401).json({ error: 'Authentification console requise.' });
  }
  return next();
}

function clipStr(v, max = 200) {
  if (v === null || v === undefined) return '';
  return String(v).slice(0, max);
}

function sanitizeTelMeta(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw).slice(0, 16)) {
    const key = clipStr(k, 32);
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (/secret|token|key|pass|pin|ct|iv|blob|auth/i.test(key)) continue;
    if (v === null || v === undefined) continue;
    if (typeof v === 'number' || typeof v === 'boolean') out[key] = v;
    else out[key] = clipStr(v, 220);
  }
  return out;
}

function safeLabel(val, max, fallback) {
  const s = clipStr(val || fallback, max) || fallback;
  return s === '__proto__' || s === 'constructor' || s === 'prototype' ? fallback : s;
}

function normalizeTelDevice(raw) {
  const d = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    model: safeLabel(d.model, 64, 'Inconnu'),
    brand: safeLabel(d.brand, 32, ''),
    os: safeLabel(d.os, 40, 'Inconnu'),
    browser: safeLabel(d.browser, 40, 'Inconnu'),
    displayMode: ['pwa', 'iframe', 'browser'].includes(d.displayMode) ? d.displayMode : 'browser',
    screen: clipStr(d.screen || '', 32),
    viewport: clipStr(d.viewport || '', 24),
    lang: clipStr(d.lang || '', 16),
    tz: clipStr(d.tz || '', 48),
    cores: Number.isFinite(d.cores) ? Math.min(128, Math.max(1, Math.round(d.cores))) : null,
    memory: Number.isFinite(d.memory) ? Math.min(512, Math.max(0.25, Number(d.memory))) : null,
    network: clipStr(d.network || '', 32),
    online: d.online !== false,
    ua: clipStr(d.ua || '', 240),
  };
}

function broadcastAdmin(payload) {
  if (adminListeners.size === 0) return;
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of [...adminListeners]) {
    if (res.writableEnded || res.destroyed) {
      adminListeners.delete(res);
      continue;
    }
    try {
      res.write(msg);
    } catch {
      adminListeners.delete(res);
    }
  }
}

function pushTelemetryEvent(ev) {
  telemetryStore.events.push(ev);
  if (telemetryStore.events.length > 1500) {
    telemetryStore.events.splice(0, telemetryStore.events.length - 1500);
  }
  scheduleTelemetrySave();
  broadcastAdmin({ type: 'event', event: ev });
}

function recordServerEvent(category, name, details = {}) {
  const ev = {
    id: crypto.randomBytes(6).toString('hex'),
    ts: Date.now(),
    source: 'server',
    category: clipStr(category || 'system', 24),
    name: clipStr(name || 'event', 64),
    severity: ['info', 'warn', 'error', 'fatal'].includes(details.severity) ? details.severity : 'info',
    pid: clipStr(details.pid || '', 64),
    sessionId: '',
    roomCode: clipStr(details.roomCode || '', 10),
    device: details.device || null,
    meta: sanitizeTelMeta(details.meta || details),
  };
  pushTelemetryEvent(ev);
  return ev;
}

function recordServerCrash(title, err, meta = {}) {
  const msg = clipStr(err instanceof Error ? err.message : String(err || 'Erreur serveur'), 320);
  const stack = clipStr(err instanceof Error ? (err.stack || '') : '', 2400);
  const fpSource = `server|${title}|${msg.replace(/\b[A-Z0-9]{5}\b/g, '#')}`;
  const fp = crypto.createHash('sha1').update(fpSource).digest('hex').slice(0, 14);
  const now = Date.now();
  let issue = telemetryStore.issues[fp];
  if (!issue) {
    issue = {
      id: fp,
      fingerprint: fp,
      kind: 'server',
      severity: 'fatal',
      title: clipStr(title || 'ServerError', 80),
      message: msg,
      source: 'server.js',
      stack,
      status: 'open',
      count: 0,
      firstSeen: now,
      lastSeen: now,
      affectedPids: [],
      affectedDevices: { 'Serveur Node.js': 0 },
      affectedOs: { [`Node ${process.version}`]: 0 },
      affectedBrowsers: { Express: 0 },
      samples: [],
    };
    telemetryStore.issues[fp] = issue;
  } else if (issue.status === 'resolved') {
    issue.status = 'open';
  }
  issue.count += 1;
  issue.lastSeen = now;
  issue.affectedDevices['Serveur Node.js'] = (issue.affectedDevices['Serveur Node.js'] || 0) + 1;
  issue.samples.unshift({
    ts: now,
    pid: '',
    sessionId: '',
    view: 'server',
    roomCode: clipStr(meta.roomCode || '', 10),
    device: { model: 'Serveur Node.js', os: `Node ${process.version}`, browser: 'Express', displayMode: 'server', screen: '', viewport: '', network: '', online: true },
    app: { view: 'server', path: clipStr(meta.path || '', 64) },
    breadcrumbs: [],
    stack,
    meta: sanitizeTelMeta(meta),
  });
  if (issue.samples.length > 8) issue.samples.length = 8;
  scheduleTelemetrySave();
  broadcastAdmin({ type: 'issue', issue });
  recordServerEvent('crash', title || 'server_error', { severity: 'fatal', message: msg, issueId: fp, ...meta });
}

function touchDeviceTelemetry(dev, pid, sessionId, isCrash, isErr) {
  const key = `${dev.model}|${dev.os}|${dev.browser}|${dev.displayMode}`.slice(0, 140);
  const now = Date.now();
  let rec = telemetryStore.devices[key];
  if (!rec) {
    rec = {
      key,
      model: dev.model,
      brand: dev.brand,
      os: dev.os,
      browser: dev.browser,
      displayMode: dev.displayMode,
      screen: dev.screen,
      firstSeen: now,
      lastSeen: now,
      sessions: [],
      pids: [],
      eventsCount: 0,
      errorsCount: 0,
      crashesCount: 0,
    };
    telemetryStore.devices[key] = rec;
  }
  rec.lastSeen = now;
  if (dev.screen) rec.screen = dev.screen;
  if (dev.brand && !rec.brand) rec.brand = dev.brand;
  if (sessionId && !rec.sessions.includes(sessionId)) {
    rec.sessions.push(sessionId);
    if (rec.sessions.length > 100) rec.sessions.shift();
  }
  if (pid && !rec.pids.includes(pid)) {
    rec.pids.push(pid);
    if (rec.pids.length > 60) rec.pids.shift();
  }
  rec.eventsCount += 1;
  if (isErr) rec.errorsCount += 1;
  if (isCrash) rec.crashesCount += 1;

  const keys = Object.keys(telemetryStore.devices);
  if (keys.length > 500) {
    keys.sort((a, b) => (telemetryStore.devices[a].lastSeen || 0) - (telemetryStore.devices[b].lastSeen || 0));
    for (let i = 0; i < keys.length - 450; i++) {
      delete telemetryStore.devices[keys[i]];
    }
  }
}

function pruneTelemetryIssues() {
  const keys = Object.keys(telemetryStore.issues);
  if (keys.length <= 400) return;
  keys.sort((a, b) => {
    const ia = telemetryStore.issues[a];
    const ib = telemetryStore.issues[b];
    if (ia.status !== ib.status) return ia.status === 'resolved' ? -1 : 1;
    return (ia.lastSeen || 0) - (ib.lastSeen || 0);
  });
  for (let i = 0; i < keys.length - 350; i++) {
    delete telemetryStore.issues[keys[i]];
  }
}

function ingestClientTelemetry(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { accepted: 0 };
  const items = Array.isArray(body.items) ? body.items.slice(0, 25) : [];
  if (!items.length) return { accepted: 0 };
  const dev = normalizeTelDevice(body.device);
  const pid = clipStr(body.pid || '', 64);
  const sessionId = clipStr(body.sessionId || '', 32);
  const appCtx = sanitizeTelMeta(body.app);
  let accepted = 0;

  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const ts = Number.isFinite(item.ts) && item.ts > 0 ? Math.min(Date.now() + 60000, Math.floor(item.ts)) : Date.now();
    const view = clipStr(item.view || appCtx.view || '', 32);
    const roomCode = clipStr(item.roomCode || appCtx.roomCode || '', 10);

    if (item.kind === 'crash') {
      const title = clipStr(item.title || 'Error', 80) || 'Error';
      const message = clipStr(item.message || 'Unknown error', 320) || 'Unknown error';
      const source = clipStr(item.source || '', 160);
      const stack = clipStr(item.stack || '', 2400);
      const crashKind = ['error', 'rejection', 'api', 'console', 'resource'].includes(item.crashKind) ? item.crashKind : 'error';
      const severity = ['fatal', 'error', 'warn'].includes(item.severity) ? item.severity : 'error';
      const topFrame = stack.split('\n').find((l) => l.includes('at ') || l.includes('@')) || source;
      const fpRaw = `${crashKind}|${title}|${message.replace(/\d+/g, '#')}|${clipStr(topFrame, 100).replace(/:\d+:\d+/g, '')}`;
      const fp = crypto.createHash('sha1').update(fpRaw).digest('hex').slice(0, 14);

      let issue = telemetryStore.issues[fp];
      if (!issue) {
        issue = {
          id: fp,
          fingerprint: fp,
          kind: crashKind,
          severity,
          title,
          message,
          source,
          stack,
          status: 'open',
          count: 0,
          firstSeen: ts,
          lastSeen: ts,
          affectedPids: [],
          affectedDevices: {},
          affectedOs: {},
          affectedBrowsers: {},
          samples: [],
        };
        telemetryStore.issues[fp] = issue;
      } else {
        if (issue.status === 'resolved' && severity !== 'warn') issue.status = 'open';
        if (severity === 'fatal') issue.severity = 'fatal';
        if (!issue.stack && stack) issue.stack = stack;
        if (!issue.source && source) issue.source = source;
      }

      issue.count += 1;
      issue.lastSeen = Math.max(issue.lastSeen || 0, ts);
      if (pid && !issue.affectedPids.includes(pid)) {
        issue.affectedPids.push(pid);
        if (issue.affectedPids.length > 80) issue.affectedPids.shift();
      }
      issue.affectedDevices[dev.model] = (issue.affectedDevices[dev.model] || 0) + 1;
      issue.affectedOs[dev.os] = (issue.affectedOs[dev.os] || 0) + 1;
      issue.affectedBrowsers[dev.browser] = (issue.affectedBrowsers[dev.browser] || 0) + 1;

      const crumbs = Array.isArray(item.breadcrumbs)
        ? item.breadcrumbs.slice(-20).map((b) => ({
            ts: Number.isFinite(b?.ts) ? b.ts : ts,
            type: clipStr(b?.type || '', 24),
            label: clipStr(b?.label || '', 80),
            data: sanitizeTelMeta(b?.data),
          }))
        : [];

      issue.samples.unshift({
        ts,
        pid,
        sessionId,
        view,
        roomCode,
        device: dev,
        app: appCtx,
        breadcrumbs: crumbs,
        stack,
        source,
        message,
        meta: sanitizeTelMeta(item.meta),
      });
      if (issue.samples.length > 8) issue.samples.length = 8;

      pruneTelemetryIssues();
      touchDeviceTelemetry(dev, pid, sessionId, severity === 'fatal', true);
      broadcastAdmin({ type: 'issue', issue });

      pushTelemetryEvent({
        id: crypto.randomBytes(6).toString('hex'),
        ts,
        source: 'client',
        category: 'crash',
        name: `${crashKind}:${title}`,
        severity,
        pid,
        sessionId,
        roomCode,
        device: { model: dev.model, os: dev.os, browser: dev.browser, displayMode: dev.displayMode, screen: dev.screen, network: dev.network },
        meta: { message: message.slice(0, 140), source, view, issueId: fp, ...sanitizeTelMeta(item.meta) },
      });
      accepted++;
    } else if (item.kind === 'event') {
      const cat = clipStr(item.category || 'app', 24);
      const evName = clipStr(item.name || 'event', 64);
      const sev = ['info', 'warn', 'error', 'fatal'].includes(item.severity) ? item.severity : 'info';
      touchDeviceTelemetry(dev, pid, sessionId, false, sev === 'error' || sev === 'fatal');
      pushTelemetryEvent({
        id: crypto.randomBytes(6).toString('hex'),
        ts,
        source: 'client',
        category: cat,
        name: evName,
        severity: sev,
        pid,
        sessionId,
        roomCode,
        device: { model: dev.model, os: dev.os, browser: dev.browser, displayMode: dev.displayMode, screen: dev.screen, network: dev.network },
        meta: { view, ...appCtx, ...sanitizeTelMeta(item.meta) },
      });
      accepted++;
    }
  }

  scheduleTelemetrySave();
  return { accepted };
}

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

function getDeletedInfo(code) {
  const entry = deletedRooms.get(code);
  if (!entry) return null;
  if (typeof entry === 'number') return { ts: entry, reason: 'deleted' };
  if (typeof entry === 'object' && entry.ts) {
    return { ts: Number(entry.ts), reason: entry.reason === 'expired' ? 'expired' : 'deleted' };
  }
  return null;
}

function deletedErrorPayload(code) {
  const info = getDeletedInfo(code);
  if (info?.reason === 'expired') {
    return { error: 'Ce duo a expiré par inactivité.', deleted: true, expired: true };
  }
  return { error: 'Ce duo a été supprimé.', deleted: true, expired: false };
}

function persistDeleted() {
  const now = Date.now();
  for (const [k, v] of deletedRooms.entries()) {
    const ts = typeof v === 'number' ? v : Number(v?.ts || 0);
    if (now - ts > 30 * DAY_MS) {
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

function normalizeTtlDays(val) {
  return Number.isInteger(val) && val >= 0 && val <= 365 ? val : DEFAULT_ROOM_TTL_DAYS;
}

function ensureRoomMeta(code) {
  let auth = roomAuth.get(code);
  let changed = false;
  if (!auth || typeof auth !== 'object') {
    auth = { members: {}, joinHash: null, ttlDays: DEFAULT_ROOM_TTL_DAYS, lastActiveAt: Date.now() };
    roomAuth.set(code, auth);
    changed = true;
  } else {
    if (!Number.isInteger(auth.ttlDays) || auth.ttlDays < 0 || auth.ttlDays > 365) {
      auth.ttlDays = DEFAULT_ROOM_TTL_DAYS;
      changed = true;
    }
    if (!Number.isFinite(auth.lastActiveAt) || auth.lastActiveAt <= 0) {
      auth.lastActiveAt = Date.now();
      changed = true;
    }
  }
  return { auth, changed };
}

function getRoomExpiration(code) {
  const auth = roomAuth.get(code);
  const ttlDays = normalizeTtlDays(auth?.ttlDays);
  const lastActiveAt = Number.isFinite(auth?.lastActiveAt) && auth.lastActiveAt > 0 ? auth.lastActiveAt : Date.now();
  const expiresAt = ttlDays > 0 ? lastActiveAt + ttlDays * DAY_MS : null;
  return { ttlDays, lastActiveAt, expiresAt };
}

function isRoomExpired(code) {
  const auth = roomAuth.get(code);
  if (!auth) return false;
  const ttlDays = normalizeTtlDays(auth.ttlDays);
  if (ttlDays <= 0) return false;
  const lastActiveAt = Number.isFinite(auth.lastActiveAt) && auth.lastActiveAt > 0 ? auth.lastActiveAt : Date.now();
  return Date.now() >= lastActiveAt + ttlDays * DAY_MS;
}

function touchRoomActivity(code, { save = true } = {}) {
  const { auth } = ensureRoomMeta(code);
  const now = Date.now();
  auth.lastActiveAt = now;
  if (save) {
    lastTouchSave.set(code, now);
    persistAuth();
  } else {
    const prevSave = lastTouchSave.get(code) || 0;
    if (now - prevSave >= 60000) {
      lastTouchSave.set(code, now);
      persistAuth();
    }
  }
}

function expireRoom(code) {
  if (!rooms.has(code)) return false;
  rooms.delete(code);
  roomAuth.delete(code);
  presenceState.delete(code);
  pushSubs.delete(code);
  lastTouchSave.delete(code);
  deletedRooms.set(code, { ts: Date.now(), reason: 'expired' });
  persistRooms();
  persistAuth();
  persistPush();
  persistDeleted();
  broadcast(code, { type: 'deleted', reason: 'expired' });
  recordServerEvent('room', 'room_expire', { roomCode: code });
  return true;
}

function purgeExpiredRooms() {
  let purged = 0;
  for (const code of [...rooms.keys()]) {
    if (isRoomExpired(code)) {
      if (expireRoom(code)) purged++;
    }
  }
  return purged;
}

function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function getRoomRitual(code) {
  const r = roomAuth.get(code)?.ritual;
  if (!r || typeof r !== 'object') return { enabled: false, hour: 20, minute: 0, tz: 'Europe/Paris' };
  return {
    enabled: Boolean(r.enabled),
    hour: Number.isInteger(r.hour) ? r.hour : 20,
    minute: Number.isInteger(r.minute) ? r.minute : 0,
    tz: isValidTimeZone(r.tz) ? r.tz : 'Europe/Paris',
  };
}

function getTzClockParts(tz, now = new Date()) {
  try {
    const day = now.toLocaleDateString('en-CA', { timeZone: tz });
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const get = (t) => Number(parts.find((p) => p.type === t)?.value || 0);
    return { day, hour: get('hour') % 24, minute: get('minute') };
  } catch {
    return null;
  }
}

async function runRitualPushTick() {
  if (!vapidKeys) return;
  const now = new Date();
  let authChanged = false;
  let pushChanged = false;
  for (const [code, auth] of roomAuth.entries()) {
    const r = auth?.ritual;
    if (!r || !r.enabled || !rooms.has(code)) continue;
    const tz = isValidTimeZone(r.tz) ? r.tz : 'Europe/Paris';
    const clk = getTzClockParts(tz, now);
    if (!clk) continue;
    if (r.lastSentDay === clk.day) continue;
    const nowMins = clk.hour * 60 + clk.minute;
    const targetMins = (Number(r.hour) || 0) * 60 + (Number(r.minute) || 0);
    if (nowMins < targetMins || nowMins > targetMins + 15) continue;
    r.lastSentDay = clk.day;
    authChanged = true;

    const roomMap = pushSubs.get(code);
    if (!roomMap) continue;
    const normalPayload = JSON.stringify({
      title: 'DUOVA · Carte du jour',
      body: 'La carte du jour est prête — réponds quand tu veux.',
      url: `/?join=${code}`,
      tag: `duova-ritual-${code}`,
    });
    const discreetPayload = JSON.stringify({
      title: 'DUOVA',
      body: 'Nouveau message',
      url: `/?join=${code}`,
      tag: `duova-ritual-${code}`,
    });
    for (const [pid, list] of Object.entries(roomMap)) {
      if (!Array.isArray(list)) continue;
      const kept = [];
      for (const item of list) {
        const targetSub = item?.sub || item;
        if (!targetSub?.endpoint || !isSafePushUrl(targetSub.endpoint)) continue;
        try {
          await webpush.sendNotification(targetSub, item?.discreet ? discreetPayload : normalPayload);
          kept.push(item);
        } catch (err) {
          if (err && (err.statusCode === 404 || err.statusCode === 410)) {
            pushChanged = true;
          } else {
            kept.push(item);
          }
        }
      }
      roomMap[pid] = kept;
    }
  }
  if (authChanged) persistAuth();
  if (pushChanged) persistPush();
}

let bootMetaChanged = false;
for (const code of rooms.keys()) {
  if (ensureRoomMeta(code).changed) bootMetaChanged = true;
}
if (bootMetaChanged) persistAuth();
purgeExpiredRooms();
setInterval(() => {
  purgeExpiredRooms();
  persistIpBans();
}, 5 * 60 * 1000).unref();
setInterval(() => {
  runRitualPushTick().catch(() => {});
}, 60 * 1000).unref();

function persistProfiles() {
  const now = Date.now();
  for (const [k, v] of profiles.entries()) {
    if (now - (v.ts || 0) > 24 * 60 * 60 * 1000) {
      profiles.delete(k);
    }
  }
  atomicWrite(PROFILES_FILE, profiles);
}

function getClientIp(req) {
  let raw = String(req.ip || req.socket?.remoteAddress || '').trim();
  if (raw.startsWith('::ffff:')) raw = raw.slice(7);
  return raw || 'unknown';
}

function formatBlockDuration(ms) {
  const sec = Math.max(1, Math.ceil(ms / 1000));
  if (sec < 60) return `${sec} s`;
  const min = Math.ceil(sec / 60);
  if (min < 60) return `${min} min`;
  const hrs = Math.ceil(min / 60);
  return `${hrs} h`;
}

function persistIpBans() {
  const now = Date.now();
  for (const [k, v] of ipBans.entries()) {
    if (!v || typeof v !== 'object') {
      ipBans.delete(k);
      continue;
    }
    const blocked = (v.blockedUntil || 0) > now;
    const stale = now - (v.lastFailAt || 0) > TRANSFER_STRIKE_DECAY_MS;
    if (!blocked && stale) {
      ipBans.delete(k);
    }
  }
  if (ipBans.size > 5000) {
    for (const [k, v] of ipBans.entries()) {
      if ((v.blockedUntil || 0) <= now) {
        ipBans.delete(k);
        if (ipBans.size <= 4000) break;
      }
    }
  }
  atomicWrite(IPBANS_FILE, ipBans);
}

function getIpBlockStatus(scope, ip) {
  const key = `${scope}:${ip}`;
  const rec = ipBans.get(key);
  if (!rec) return null;
  const now = Date.now();
  if (rec.blockedUntil && rec.blockedUntil > now) {
    return {
      blocked: true,
      remainingMs: rec.blockedUntil - now,
      retryAfterSec: Math.max(1, Math.ceil((rec.blockedUntil - now) / 1000)),
      strikes: rec.strikes || 1,
    };
  }
  return null;
}

function recordIpFailure(scope, ip) {
  const key = `${scope}:${ip}`;
  const now = Date.now();
  let rec = ipBans.get(key);
  if (!rec || typeof rec !== 'object') {
    rec = { fails: 0, windowStart: now, strikes: 0, blockedUntil: 0, lastFailAt: now };
  }
  if (rec.lastFailAt && now - rec.lastFailAt > TRANSFER_STRIKE_DECAY_MS && (!rec.blockedUntil || now >= rec.blockedUntil)) {
    rec.strikes = 0;
    rec.fails = 0;
    rec.windowStart = now;
  }
  if (!rec.windowStart || now - rec.windowStart >= TRANSFER_FAIL_WINDOW_MS) {
    rec.fails = 0;
    rec.windowStart = now;
  }
  rec.fails += 1;
  rec.lastFailAt = now;
  const maxFails = scope === 'admin' ? ADMIN_MAX_FAILS : TRANSFER_MAX_FAILS;
  const blockDurations = scope === 'admin' ? ADMIN_BLOCK_DURATIONS_MS : TRANSFER_BLOCK_DURATIONS_MS;

  if (rec.fails >= maxFails) {
    rec.strikes = (rec.strikes || 0) + 1;
    const idx = Math.min(rec.strikes - 1, blockDurations.length - 1);
    const dur = blockDurations[idx];
    rec.blockedUntil = now + dur;
    rec.fails = 0;
    rec.windowStart = now;
    ipBans.set(key, rec);
    persistIpBans();
    recordServerEvent('auth', 'ip_blocked', { severity: 'warn', scope, strikes: rec.strikes, retryAfterSec: Math.ceil(dur / 1000) });
    return {
      blocked: true,
      remainingMs: dur,
      retryAfterSec: Math.ceil(dur / 1000),
      remainingAttempts: 0,
      strikes: rec.strikes,
    };
  }

  ipBans.set(key, rec);
  persistIpBans();
  return {
    blocked: false,
    remainingAttempts: Math.max(0, maxFails - rec.fails),
    strikes: rec.strikes || 0,
  };
}

function clearIpFailures(scope, ip) {
  const key = `${scope}:${ip}`;
  const rec = ipBans.get(key);
  if (!rec) return;
  if (!rec.strikes) {
    ipBans.delete(key);
  } else {
    rec.fails = 0;
    ipBans.set(key, rec);
  }
  persistIpBans();
}

function sendIpBlocked(res, status) {
  res.setHeader('Retry-After', String(status.retryAfterSec));
  return res.status(429).json({
    error: `Trop de tentatives. Adresse IP bloquée pendant ${formatBlockDuration(status.remainingMs)}.`,
    blocked: true,
    retryAfterSec: status.retryAfterSec,
  });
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
    const prevAuth = roomAuth.get(code);
    const nextAuth = {
      members: { [creds.pid]: sha256Hex(creds.secret) },
      joinHash: null,
      ttlDays: normalizeTtlDays(prevAuth?.ttlDays),
      lastActiveAt: Number.isFinite(prevAuth?.lastActiveAt) ? prevAuth.lastActiveAt : Date.now(),
    };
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
    const k = nextState.cipher.lastKind;
    normalBody =
      k === 'quiz' ? 'Nouveau quiz « Qui me connaît ? »' :
      k === 'duel' ? 'Duel chrono lancé !' :
      k === 'mirror' ? 'Le Miroir t’attend' :
      k === 'blackcard' ? 'Carte Noire reçue' :
      k === 'capsule' ? 'Nouvelle capsule temporelle' :
      k === 'quest' ? 'Nouvelle quête IRL lancée' :
      k === 'card' ? 'Nouveau défi ou question reçu' :
      'Nouveau message reçu';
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
    if (['m', 'card', 'quiz', 'duel', 'mirror', 'blackcard', 'capsule', 'quest'].includes(c.lastKind)) cipher.lastKind = c.lastKind;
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
  let profilesMap;
  if (raw.profiles && typeof raw.profiles === 'object' && !Array.isArray(raw.profiles)) {
    const allowedStyles = new Set(['classic', 'ring', 'status', 'vip']);
    const allowedColors = new Set(['violet', 'gold', 'ruby', 'ocean', 'emerald', 'sunset', 'slate']);
    const allowedBadges = new Set(['star', 'heart', 'flame', 'bolt', 'moon', 'diamond']);
    const allowedAnims = new Set(['none', 'pulse', 'shine', 'spark']);
    const allowedBanners = new Set(['', 'clouds', 'tokyo', 'ocean', 'stars', 'linen', 'palms']);
    const clean = {};
    for (const [pid, pr] of Object.entries(raw.profiles).slice(0, 4)) {
      if (!ID_RE.test(pid) || !pr || typeof pr !== 'object' || Array.isArray(pr)) continue;
      let img = '';
      if (typeof pr.img === 'string' && pr.img.length > 0) {
        if (pr.img.length > 350000 || !isSafeDataUrl(pr.img, 'img')) return null;
        img = pr.img;
      }
      let banner = '';
      if (typeof pr.banner === 'string' && pr.banner.length > 0) {
        if (pr.banner.length > 450000 || !isSafeDataUrl(pr.banner, 'img')) return null;
        banner = pr.banner;
      }
      clean[pid] = {
        img,
        banner,
        bannerPreset: allowedBanners.has(pr.bannerPreset) ? pr.bannerPreset : '',
        bannerY: Number.isFinite(pr.bannerY) ? Math.max(0, Math.min(100, Math.round(pr.bannerY))) : 50,
        style: allowedStyles.has(pr.style) ? pr.style : 'classic',
        color: allowedColors.has(pr.color) ? pr.color : 'violet',
        badge: allowedBadges.has(pr.badge) ? pr.badge : 'star',
        anim: allowedAnims.has(pr.anim) ? pr.anim : 'none',
        bio: typeof pr.bio === 'string' ? pr.bio.trim().slice(0, 60) : '',
        updatedAt: Number.isFinite(pr.updatedAt) ? Math.max(0, Math.floor(pr.updatedAt)) : 0,
      };
    }
    profilesMap = clean;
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
    ludo: raw.ludo && typeof raw.ludo === 'object' && !Array.isArray(raw.ludo) ? raw.ludo : undefined,
    relation: typeof raw.relation === 'string' ? raw.relation.slice(0, 24) : undefined,
    duoName: typeof raw.duoName === 'string' ? raw.duoName.slice(0, 40) : undefined,
    defaultAmbiance: typeof raw.defaultAmbiance === 'string' ? raw.defaultAmbiance.slice(0, 24) : undefined,
    piquantConsent: raw.piquantConsent && typeof raw.piquantConsent === 'object' ? raw.piquantConsent : undefined,
    limits: raw.limits && typeof raw.limits === 'object' ? raw.limits : undefined,
    favorites: Array.isArray(raw.favorites) ? raw.favorites.slice(0, 80) : undefined,
    ritual: raw.ritual && typeof raw.ritual === 'object' ? raw.ritual : undefined,
    daily: raw.daily && typeof raw.daily === 'object' ? raw.daily : undefined,
    entity: raw.entity && typeof raw.entity === 'object' ? raw.entity : undefined,
    season: raw.season && typeof raw.season === 'object' ? raw.season : undefined,
    bets: Array.isArray(raw.bets) ? raw.bets.slice(0, 40) : undefined,
    capsules: Array.isArray(raw.capsules) ? raw.capsules.slice(0, 40) : undefined,
    memories: Array.isArray(raw.memories) ? raw.memories.slice(0, 80) : undefined,
    weather: raw.weather && typeof raw.weather === 'object' ? raw.weather : undefined,
    blackCard: raw.blackCard && typeof raw.blackCard === 'object' ? raw.blackCard : undefined,
    profiles: profilesMap,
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
      recordServerEvent('auth', 'rate_limit', { severity: 'warn', bucket: name });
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
    const originUrl = new URL(origin);
    const originHost = originUrl.host.toLowerCase();
    const originHostname = originUrl.hostname.toLowerCase();
    const fwdHost = /host="?([^";,\s]+)/i.exec(String(req.get('forwarded') || ''))?.[1] || '';
    const xFwdHost = String(req.get('x-forwarded-host') || '').split(',')[0].trim().toLowerCase();
    const rawHost = (xFwdHost || fwdHost || String(req.get('host') || '')).split(',')[0].trim().toLowerCase();
    if (rawHost && originHost === rawHost) return next();
    const reqProto = String(req.get('x-forwarded-proto') || req.protocol || '').split(',')[0].trim().toLowerCase();
    const originProto = originUrl.protocol.replace(/:$/, '').toLowerCase();
    if (xFwdHost && !xFwdHost.includes(':') && originHostname === xFwdHost && (!reqProto || originProto === reqProto)) {
      return next();
    }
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

function setAppCsp(res, nonce) {
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}' https://cdn.jsdelivr.net/npm/html2canvas-pro@2.0.4/dist/html2canvas-pro.min.js`,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob: https://fonts.gstatic.com",
      "media-src 'self' data: blob:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ')
  );
}

function serveApp(_req, res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  setAppCsp(res, nonce);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const html = fs
      .readFileSync(INDEX_HTML_PATH, 'utf8')
      .replace('<script>', `<script nonce="${nonce}">`)
      .replace('href="/_duova-studio-7k9x"', `href="${ADMIN_PATH}"`);
    return res.type('html').send(html);
  } catch {
    return res.status(500).send('Erreur de chargement.');
  }
}

function serveLudo(_req, res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  setAppCsp(res, nonce);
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

function serveAdmin(_req, res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  setAppCsp(res, nonce);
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
    if (deletedRooms.has(code)) return res.status(410).json(deletedErrorPayload(code));
    return res.status(404).json({ error: 'Duo introuvable.' });
  }
  if (isRoomExpired(code)) {
    expireRoom(code);
    return res.status(410).json(deletedErrorPayload(code));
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
  recordServerEvent('system', 'push_register', { roomCode: code, pid, discreet: Boolean(discreet) });
  return res.json({ ok: true });
});

app.delete('/api/rooms/:code/push', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const { pid, endpoint } = req.body || {};
  const creds = readCallerCreds(req);
  const current = rooms.get(code);
  if (!/^[A-Z0-9]{5}$/.test(code) || !current) {
    if (deletedRooms.has(code)) return res.status(410).json(deletedErrorPayload(code));
    return res.status(404).json({ error: 'Duo introuvable.' });
  }
  if (isRoomExpired(code)) {
    expireRoom(code);
    return res.status(410).json(deletedErrorPayload(code));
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

app.get('/api/rooms/:code/preview', rateLimit('room-preview', 60, 60000), (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) {
    return res.status(400).json({ status: 'invalid', error: 'Code d’invitation invalide.' });
  }
  const state = rooms.get(code);
  if (!state) {
    if (deletedRooms.has(code)) {
      return res.status(410).json(deletedErrorPayload(code));
    }
    return res.status(404).json({ status: 'not_found', error: 'Ce duo est introuvable ou a expiré.' });
  }
  if (isRoomExpired(code)) {
    expireRoom(code);
    return res.status(410).json(deletedErrorPayload(code));
  }
  const creds = readCallerCreds(req);
  if (isMemberAuthorized(code, state, creds)) {
    const other = (state.players || []).find((p) => p.id !== creds.pid) || state.players?.[0];
    return res.json({ status: 'member', inviterName: String(other?.name || '').slice(0, 30), code });
  }
  if (Array.isArray(state.players) && state.players.length >= 2) {
    return res.status(409).json({ status: 'full', error: 'Ce duo est déjà complet.' });
  }
  if (!isJoinAuthorized(code, state, creds)) {
    return res.status(403).json({ status: 'key_required', error: 'Lien d’invitation incomplet ou invalide.' });
  }
  const hostPlayer = (state.players || []).find((p) => p.id === state.host) || state.players?.[0];
  return res.json({
    status: 'open',
    inviterName: String(hostPlayer?.name || '').slice(0, 30),
    code,
    expiration: getRoomExpiration(code),
  });
});

app.get('/api/rooms/:code', rateLimit('room-get', 300, 60000), (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) {
    return res.status(400).json({ error: 'Code invalide.' });
  }
  const state = rooms.get(code);
  if (!state) {
    if (deletedRooms.has(code)) {
      return res.status(410).json(deletedErrorPayload(code));
    }
    return res.status(404).json({ error: 'Duo introuvable.' });
  }
  if (isRoomExpired(code)) {
    expireRoom(code);
    return res.status(410).json(deletedErrorPayload(code));
  }
  const creds = readCallerCreds(req);
  if (!isMemberAuthorized(code, state, creds) && !isJoinAuthorized(code, state, creds)) {
    return res.status(403).json({ error: 'Lien secret requis pour accéder à ce duo.' });
  }
  return res.json({ state, presence: getFreshPresence(code), expiration: getRoomExpiration(code), ritual: getRoomRitual(code) });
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
    if (isRoomExpired(code)) {
      expireRoom(code);
    } else {
      return res.status(409).json({ error: 'Code déjà pris, réessaie.' });
    }
  }
  deletedRooms.delete(code);
  const joinHash = creds.joinToken && creds.joinToken.length >= 16 ? sha256Hex(creds.joinToken) : null;
  roomAuth.set(code, {
    members: { [creds.pid]: sha256Hex(creds.secret) },
    joinHash,
    ttlDays: DEFAULT_ROOM_TTL_DAYS,
    lastActiveAt: Date.now(),
  });
  rooms.set(code, state);
  persistAuth();
  persistRooms();
  persistDeleted();
  recordServerEvent('room', 'room_create', { roomCode: code, pid: creds.pid, ciphered: Boolean(state.cipher) });
  return res.status(201).json({ state, expiration: getRoomExpiration(code) });
});

app.post('/api/rooms/restore', rateLimit('room-restore', 40, 60000), (req, res) => {
  const code = String(req.body?.code || '').toUpperCase();
  const state = sanitizeRoomState(req.body?.state);
  const creds = readCallerCreds(req);
  if (!/^[A-Z0-9]{5}$/.test(code) || !state) {
    return res.status(400).json({ error: 'Requête invalide.' });
  }
  if (deletedRooms.has(code)) {
    return res.status(410).json(deletedErrorPayload(code));
  }
  if (!creds.pid || !isValidSecret(creds.secret) || !state.players.some((p) => p.id === creds.pid)) {
    return res.status(403).json({ error: 'Authentification du joueur requise.' });
  }
  if (!creds.joinToken || creds.joinToken.length < 16) {
    return res.status(403).json({ error: 'Clé secrète du duo requise.' });
  }
  const existing = rooms.get(code);
  if (existing) {
    if (isRoomExpired(code)) {
      expireRoom(code);
      return res.status(410).json(deletedErrorPayload(code));
    }
    if (!isMemberAuthorized(code, existing, creds)) {
      return res.status(403).json({ error: 'Accès refusé.' });
    }
    touchRoomActivity(code, { save: true });
    if ((state.rev || 0) > (existing.rev || 0)) {
      rooms.set(code, state);
      persistRooms();
      broadcast(code, { type: 'state', state });
      return res.json({ state, expiration: getRoomExpiration(code) });
    }
    return res.json({ state: existing, expiration: getRoomExpiration(code) });
  }
  roomAuth.set(code, {
    members: { [creds.pid]: sha256Hex(creds.secret) },
    joinHash: sha256Hex(creds.joinToken),
    ttlDays: DEFAULT_ROOM_TTL_DAYS,
    lastActiveAt: Date.now(),
  });
  rooms.set(code, state);
  persistAuth();
  persistRooms();
  return res.status(201).json({ state, expiration: getRoomExpiration(code) });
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
      return res.status(410).json(deletedErrorPayload(code));
    }
    return res.status(404).json({ error: 'Salon introuvable.' });
  }
  if (isRoomExpired(code)) {
    expireRoom(code);
    return res.status(410).json(deletedErrorPayload(code));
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
    roomAuth.set(code, {
      members: nextMembers,
      joinHash: null,
      ttlDays: normalizeTtlDays(auth?.ttlDays),
      lastActiveAt: Date.now(),
    });
    persistAuth();
  } else {
    if ((current.rev || 0) !== rev) {
      return res.status(409).json({ conflict: true });
    }
    if (state.players.length > current.players.length) {
      return res.status(403).json({ error: 'Seul le membre invité peut s’ajouter lui-même.' });
    }
    touchRoomActivity(code, { save: true });
  }

  rooms.set(code, state);
  persistRooms();
  const expiration = getRoomExpiration(code);
  broadcast(code, { type: 'state', state });
  if (!isMember) {
    recordServerEvent('room', 'room_join', { roomCode: code, pid: creds.pid });
  }
  notifyPush(code, current, state).catch(() => {});
  return res.json({ ok: true, state, expiration });
});

app.patch('/api/rooms/:code/expiration', rateLimit('room-exp', 30, 60000), (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) {
    return res.status(400).json({ error: 'Code invalide.' });
  }
  const current = rooms.get(code);
  if (!current) {
    if (deletedRooms.has(code)) {
      return res.status(410).json(deletedErrorPayload(code));
    }
    return res.status(404).json({ error: 'Duo introuvable.' });
  }
  if (isRoomExpired(code)) {
    expireRoom(code);
    return res.status(410).json(deletedErrorPayload(code));
  }
  const creds = readCallerCreds(req);
  if (!isMemberAuthorized(code, current, creds)) {
    return res.status(403).json({ error: 'Accès refusé.' });
  }
  const rawDays = req.body?.ttlDays;
  const ttlDays = Number(rawDays);
  if (!Number.isInteger(ttlDays) || !ALLOWED_TTL_DAYS.has(ttlDays)) {
    return res.status(400).json({ error: 'Durée d’expiration invalide.' });
  }
  const { auth } = ensureRoomMeta(code);
  auth.ttlDays = ttlDays;
  auth.lastActiveAt = Date.now();
  lastTouchSave.set(code, auth.lastActiveAt);
  persistAuth();
  const expiration = getRoomExpiration(code);
  broadcast(code, { type: 'expiration', expiration });
  return res.json({ ok: true, expiration });
});

app.patch('/api/rooms/:code/ritual', rateLimit('room-ritual', 30, 60000), (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) {
    return res.status(400).json({ error: 'Code invalide.' });
  }
  const current = rooms.get(code);
  if (!current) {
    if (deletedRooms.has(code)) {
      return res.status(410).json(deletedErrorPayload(code));
    }
    return res.status(404).json({ error: 'Duo introuvable.' });
  }
  if (isRoomExpired(code)) {
    expireRoom(code);
    return res.status(410).json(deletedErrorPayload(code));
  }
  const creds = readCallerCreds(req);
  if (!isMemberAuthorized(code, current, creds)) {
    return res.status(403).json({ error: 'Accès refusé.' });
  }
  const enabled = Boolean(req.body?.enabled);
  const hour = Number(req.body?.hour);
  const minute = Number(req.body?.minute);
  const tz = String(req.body?.tz || 'Europe/Paris').slice(0, 64);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59 || !isValidTimeZone(tz)) {
    return res.status(400).json({ error: 'Horaire du rituel invalide.' });
  }
  const { auth } = ensureRoomMeta(code);
  const prevDay = auth.ritual?.lastSentDay || '';
  auth.ritual = { enabled, hour, minute, tz, lastSentDay: prevDay };
  auth.lastActiveAt = Date.now();
  lastTouchSave.set(code, auth.lastActiveAt);
  persistAuth();
  const ritual = getRoomRitual(code);
  broadcast(code, { type: 'ritual', ritual });
  return res.json({ ok: true, ritual });
});

app.delete('/api/rooms/:code', rateLimit('room-del', 20, 60000), (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (!/^[A-Z0-9]{5}$/.test(code)) {
    return res.status(400).json({ error: 'Code invalide.' });
  }
  const current = rooms.get(code);
  if (!current) {
    if (deletedRooms.has(code)) {
      return res.status(410).json(deletedErrorPayload(code));
    }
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
  lastTouchSave.delete(code);
  deletedRooms.set(code, { ts: Date.now(), reason: 'deleted' });
  persistRooms();
  persistAuth();
  persistPush();
  persistDeleted();
  broadcast(code, { type: 'deleted', reason: 'deleted' });
  recordServerEvent('room', 'room_delete', { roomCode: code, pid: creds.pid });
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
    if (deletedRooms.has(code)) return res.status(410).json(deletedErrorPayload(code));
    return res.status(404).json({ error: 'Duo introuvable.' });
  }
  if (isRoomExpired(code)) {
    expireRoom(code);
    return res.status(410).json(deletedErrorPayload(code));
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
    touchRoomActivity(code, { save: false });
    roomPres[pid] = { status: roomPres[pid]?.status && roomPres[pid].status !== 'offline' ? roomPres[pid].status : 'online', ts };
    broadcast(code, { type: 'pulse', pid, ts });
    return res.json({ ok: true, presence: getFreshPresence(code) });
  }
  if (safeStatus === 'offline') {
    delete roomPres[pid];
  } else {
    touchRoomActivity(code, { save: false });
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
      return res.status(410).json(deletedErrorPayload(code));
    }
    return res.status(404).json({ error: 'Duo introuvable.' });
  }
  if (isRoomExpired(code)) {
    expireRoom(code);
    return res.status(410).json(deletedErrorPayload(code));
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
  const ip = getClientIp(req);
  const blockStatus = getIpBlockStatus('transfer', ip);
  if (blockStatus) return sendIpBlocked(res, blockStatus);

  const blob = req.body?.blob;
  const auth = req.body?.auth;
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
    !B64_RE.test(blob.ct) ||
    typeof auth !== 'string' ||
    auth.length < 16 ||
    auth.length > 128 ||
    !B64_RE.test(auth)
  ) {
    return res.status(400).json({ error: 'Profil chiffré invalide.' });
  }
  persistProfiles();
  if (profiles.size >= 5000) {
    return res.status(503).json({ error: 'Service temporairement saturé, réessaie plus tard.' });
  }
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(chars.length)];
  }
  profiles.set(code, {
    blob: { v: 1, salt: blob.salt, iv: blob.iv, ct: blob.ct },
    authHash: sha256Hex(auth),
    failedClaims: 0,
    ts: Date.now(),
  });
  persistProfiles();
  recordServerEvent('auth', 'transfer_created', { severity: 'info' });
  return res.status(201).json({ code });
});

app.post('/api/transfer/claim', (req, res) => {
  const ip = getClientIp(req);
  const blockStatus = getIpBlockStatus('transfer', ip);
  if (blockStatus) return sendIpBlocked(res, blockStatus);

  const code = String(req.body?.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const auth = typeof req.body?.auth === 'string' ? req.body.auth.trim() : '';
  if (!/^[A-Z0-9]{6}$/.test(code) || auth.length < 16 || auth.length > 128 || !B64_RE.test(auth)) {
    const fail = recordIpFailure('transfer', ip);
    if (fail.blocked) return sendIpBlocked(res, fail);
    return res.status(400).json({
      error: `Code de transfert invalide (${fail.remainingAttempts} essai${fail.remainingAttempts > 1 ? 's' : ''} restant${fail.remainingAttempts > 1 ? 's' : ''}).`,
      remainingAttempts: fail.remainingAttempts,
    });
  }

  const entry = profiles.get(code);
  const expired = !entry || Date.now() - (entry.ts || 0) > 24 * 60 * 60 * 1000 || !entry.blob;
  if (expired) {
    if (entry) {
      profiles.delete(code);
      persistProfiles();
    }
    const fail = recordIpFailure('transfer', ip);
    if (fail.blocked) return sendIpBlocked(res, fail);
    return res.status(403).json({
      error: `Code invalide ou expiré (${fail.remainingAttempts} essai${fail.remainingAttempts > 1 ? 's' : ''} restant${fail.remainingAttempts > 1 ? 's' : ''}).`,
      remainingAttempts: fail.remainingAttempts,
    });
  }

  if (!entry.authHash || !safeEqualHex(sha256Hex(auth), entry.authHash)) {
    entry.failedClaims = (entry.failedClaims || 0) + 1;
    if (entry.failedClaims >= TRANSFER_MAX_CODE_FAILS) {
      profiles.delete(code);
    }
    persistProfiles();
    const fail = recordIpFailure('transfer', ip);
    if (fail.blocked) return sendIpBlocked(res, fail);
    return res.status(403).json({
      error: `Code invalide ou expiré (${fail.remainingAttempts} essai${fail.remainingAttempts > 1 ? 's' : ''} restant${fail.remainingAttempts > 1 ? 's' : ''}).`,
      remainingAttempts: fail.remainingAttempts,
    });
  }

  clearIpFailures('transfer', ip);
  profiles.delete(code);
  persistProfiles();
  recordServerEvent('auth', 'transfer_claimed', { severity: 'info' });
  return res.json({ blob: entry.blob });
});

app.get('/api/transfer/:code', (req, res) => {
  const ip = getClientIp(req);
  const blockStatus = getIpBlockStatus('transfer', ip);
  if (blockStatus) return sendIpBlocked(res, blockStatus);
  const fail = recordIpFailure('transfer', ip);
  if (fail.blocked) return sendIpBlocked(res, fail);
  return res.status(404).json({ error: 'Route introuvable.' });
});

app.post('/api/telemetry', rateLimit('telemetry', 140, 60000), (req, res) => {
  const len = Number(req.get('content-length') || 0);
  if (len > 96 * 1024) {
    return res.status(413).json({ error: 'Payload télémétrie trop volumineux.' });
  }
  const result = ingestClientTelemetry(req.body);
  return res.status(202).json({ ok: true, ...result });
});

app.get(`${ADMIN_API_BASE}/status`, (_req, res) => {
  return res.json({
    configured: isAdminConfigured(),
    envLocked: Boolean(String(process.env.ADMIN_PASSCODE || '').trim()),
  });
});

app.post(`${ADMIN_API_BASE}/claim`, rateLimit('admin-claim', 10, 60000), (req, res) => {
  if (String(process.env.ADMIN_PASSCODE || '').trim()) {
    return res.status(403).json({ error: 'Initialisation désactivée côté serveur.' });
  }
  if (isAdminConfigured()) {
    return res.status(409).json({ error: 'Code administrateur déjà configuré.' });
  }
  const passcode = String(req.body?.passcode || '');
  if (passcode.length < 8 || passcode.length > 128) {
    return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères.' });
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
  adminClaimedAuth = { salt, hash, createdAt: Date.now() };
  atomicWriteObj(ADMIN_AUTH_FILE, adminClaimedAuth);
  const sess = issueAdminToken();
  recordServerEvent('auth', 'admin_claimed', { severity: 'info' });
  return res.status(201).json(sess);
});

app.post(`${ADMIN_API_BASE}/login`, rateLimit('admin-login', 15, 60000), (req, res) => {
  const ip = getClientIp(req);
  const blockStatus = getIpBlockStatus('admin', ip);
  if (blockStatus) return sendIpBlocked(res, blockStatus);
  if (!isAdminConfigured()) {
    return res.status(409).json({ error: 'Console non initialisée.', needsClaim: true });
  }
  const passcode = String(req.body?.passcode || '');
  if (!verifyAdminPasscode(passcode)) {
    const fail = recordIpFailure('admin', ip);
    recordServerEvent('auth', 'admin_login_fail', { severity: 'warn', remainingAttempts: fail.remainingAttempts });
    if (fail.blocked) return sendIpBlocked(res, fail);
    return res.status(403).json({
      error: `Mot de passe incorrect (${fail.remainingAttempts} essai${fail.remainingAttempts > 1 ? 's' : ''} restant${fail.remainingAttempts > 1 ? 's' : ''}).`,
      remainingAttempts: fail.remainingAttempts,
    });
  }
  clearIpFailures('admin', ip);
  const sess = issueAdminToken();
  recordServerEvent('auth', 'admin_login_ok', { severity: 'info' });
  return res.json(sess);
});

app.get(`${ADMIN_API_BASE}/overview`, requireAdmin, (_req, res) => {
  const now = Date.now();
  const issuesList = Object.values(telemetryStore.issues);
  const openIssues = issuesList.filter((i) => i.status === 'open');
  const fatalOpen = openIssues.filter((i) => i.severity === 'fatal');
  const totalIssuesCount = issuesList.reduce((s, i) => s + (i.count || 0), 0);
  const totalCrashCount = issuesList.filter((i) => i.severity === 'fatal').reduce((s, i) => s + (i.count || 0), 0);
  const devicesList = Object.values(telemetryStore.devices);
  const uniqueSessions = new Set();
  const crashSessions = new Set();
  for (const d of devicesList) {
    for (const sid of d.sessions || []) uniqueSessions.add(sid);
  }
  for (const iss of issuesList) {
    if (iss.severity === 'fatal') {
      for (const sp of iss.samples || []) {
        if (sp.sessionId) crashSessions.add(sp.sessionId);
      }
    }
  }
  const crashFreeRate = uniqueSessions.size > 0
    ? Math.max(0, Math.round(((uniqueSessions.size - crashSessions.size) / uniqueSessions.size) * 1000) / 10)
    : 100;

  let sseTotal = 0;
  for (const subs of listeners.values()) sseTotal += subs.size;

  let onlineUsers = 0;
  for (const code of rooms.keys()) {
    onlineUsers += Object.keys(getFreshPresence(code)).length;
  }

  let pushSubsTotal = 0;
  for (const roomMap of pushSubs.values()) {
    for (const list of Object.values(roomMap || {})) {
      if (Array.isArray(list)) pushSubsTotal += list.length;
    }
  }

  const events24h = telemetryStore.events.filter((e) => now - (e.ts || 0) <= DAY_MS);
  const buckets = Array.from({ length: 12 }, (_, idx) => {
    const end = now - (11 - idx) * 2 * 3600000;
    const start = end - 2 * 3600000;
    return { label: new Date(end).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }), events: 0, errors: 0, start, end };
  });
  for (const ev of events24h) {
    const b = buckets.find((x) => ev.ts >= x.start && ev.ts <= x.end);
    if (b) {
      b.events += 1;
      if (ev.severity === 'error' || ev.severity === 'fatal') b.errors += 1;
    }
  }

  const modelStats = {};
  for (const d of devicesList) {
    if (!modelStats[d.model]) {
      modelStats[d.model] = { model: d.model, os: d.os, sessions: 0, crashes: 0, errors: 0, events: 0 };
    }
    modelStats[d.model].sessions += (d.sessions || []).length;
    modelStats[d.model].crashes += d.crashesCount || 0;
    modelStats[d.model].errors += d.errorsCount || 0;
    modelStats[d.model].events += d.eventsCount || 0;
  }

  const mem = process.memoryUsage();
  return res.json({
    server: {
      uptimeSec: Math.floor((now - SERVER_START_TIME) / 1000),
      nodeVersion: process.version,
      rssMb: Math.round(mem.rss / 1048576),
      heapUsedMb: Math.round(mem.heapUsed / 1048576),
      vapidReady: Boolean(vapidKeys),
      roomsCount: rooms.size,
      deletedCount: deletedRooms.size,
      profilesTransferCount: profiles.size,
      pushSubsCount: pushSubsTotal,
      sseCount: sseTotal,
      onlineUsers,
      ipBansCount: [...ipBans.values()].filter((v) => (v?.blockedUntil || 0) > now).length,
    },
    kpis: {
      crashFreeRate,
      sessionsCount: uniqueSessions.size,
      openIssues: openIssues.length,
      fatalOpen: fatalOpen.length,
      totalIssuesOccurrences: totalIssuesCount,
      totalCrashes: totalCrashCount,
      events24h: events24h.length,
      totalEventsStored: telemetryStore.events.length,
      devicesCount: devicesList.length,
    },
    timeline: buckets.map(({ label, events, errors }) => ({ label, events, errors })),
    topIssues: [...openIssues].sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0)).slice(0, 5),
    topModels: Object.values(modelStats).sort((a, b) => (b.crashes + b.errors) - (a.crashes + a.errors) || b.sessions - a.sessions).slice(0, 6),
    recentEvents: [...telemetryStore.events].slice(-18).reverse(),
  });
});

app.get(`${ADMIN_API_BASE}/issues`, requireAdmin, (req, res) => {
  const status = String(req.query.status || 'all');
  const severity = String(req.query.severity || 'all');
  const model = String(req.query.model || '').trim().toLowerCase();
  const q = String(req.query.q || '').trim().toLowerCase();
  let list = Object.values(telemetryStore.issues);
  if (status !== 'all') list = list.filter((i) => i.status === status);
  if (severity !== 'all') list = list.filter((i) => i.severity === severity);
  if (model) {
    list = list.filter((i) => Object.keys(i.affectedDevices || {}).some((m) => m.toLowerCase().includes(model)));
  }
  if (q) {
    list = list.filter((i) =>
      `${i.title} ${i.message} ${i.source} ${Object.keys(i.affectedDevices || {}).join(' ')}`.toLowerCase().includes(q)
    );
  }
  list.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
  return res.json({ issues: list });
});

app.get(`${ADMIN_API_BASE}/issues/:id`, requireAdmin, (req, res) => {
  const id = String(req.params.id || '');
  const issue = telemetryStore.issues[id];
  if (!issue) return res.status(404).json({ error: 'Incident introuvable.' });
  return res.json({ issue });
});

app.patch(`${ADMIN_API_BASE}/issues/:id`, requireAdmin, (req, res) => {
  const id = String(req.params.id || '');
  const issue = telemetryStore.issues[id];
  if (!issue) return res.status(404).json({ error: 'Incident introuvable.' });
  const nextStatus = String(req.body?.status || '');
  if (!['open', 'resolved', 'ignored'].includes(nextStatus)) {
    return res.status(400).json({ error: 'Statut invalide.' });
  }
  issue.status = nextStatus;
  persistTelemetryNow();
  broadcastAdmin({ type: 'issue', issue });
  return res.json({ ok: true, issue });
});

app.delete(`${ADMIN_API_BASE}/issues`, requireAdmin, (req, res) => {
  const scope = String(req.query.scope || 'resolved');
  let removed = 0;
  for (const [id, issue] of Object.entries(telemetryStore.issues)) {
    if (scope === 'all' || issue.status === 'resolved' || issue.status === 'ignored') {
      delete telemetryStore.issues[id];
      removed++;
    }
  }
  persistTelemetryNow();
  return res.json({ ok: true, removed });
});

app.get(`${ADMIN_API_BASE}/events`, requireAdmin, (req, res) => {
  const category = String(req.query.category || 'all');
  const source = String(req.query.source || 'all');
  const severity = String(req.query.severity || 'all');
  const model = String(req.query.model || '').trim().toLowerCase();
  const q = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(500, Math.max(20, Number(req.query.limit) || 200));

  let list = [...telemetryStore.events].reverse();
  if (category !== 'all') list = list.filter((e) => e.category === category);
  if (source !== 'all') list = list.filter((e) => e.source === source);
  if (severity !== 'all') list = list.filter((e) => e.severity === severity);
  if (model) {
    list = list.filter((e) => String(e.device?.model || '').toLowerCase().includes(model));
  }
  if (q) {
    list = list.filter((e) => JSON.stringify(e).toLowerCase().includes(q));
  }
  return res.json({ events: list.slice(0, limit), total: telemetryStore.events.length });
});

app.delete(`${ADMIN_API_BASE}/events`, requireAdmin, (_req, res) => {
  const prev = telemetryStore.events.length;
  telemetryStore.events = [];
  persistTelemetryNow();
  return res.json({ ok: true, removed: prev });
});

app.get(`${ADMIN_API_BASE}/devices`, requireAdmin, (_req, res) => {
  const list = Object.values(telemetryStore.devices)
    .map((d) => ({
      ...d,
      sessionsCount: (d.sessions || []).length,
      pidsCount: (d.pids || []).length,
      crashRate: (d.sessions || []).length > 0 ? Math.min(100, Math.round(((d.crashesCount || 0) / (d.sessions || []).length) * 1000) / 10) : 0,
    }))
    .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
  return res.json({ devices: list });
});

app.get(`${ADMIN_API_BASE}/rooms`, requireAdmin, (_req, res) => {
  const now = Date.now();
  const roomList = [];
  for (const [code, state] of rooms.entries()) {
    const exp = getRoomExpiration(code);
    const pres = getFreshPresence(code);
    const roomPush = pushSubs.get(code) || {};
    let pushCount = 0;
    for (const list of Object.values(roomPush)) {
      if (Array.isArray(list)) pushCount += list.length;
    }
    const sseSubs = listeners.get(code)?.size || 0;
    roomList.push({
      code,
      rev: state.rev || 0,
      playersCount: Array.isArray(state.players) ? state.players.length : 0,
      ciphered: Boolean(state.cipher),
      onlineCount: Object.keys(pres).length,
      sseCount: sseSubs,
      pushCount,
      ttlDays: exp.ttlDays,
      lastActiveAt: exp.lastActiveAt,
      expiresAt: exp.expiresAt,
      ritualEnabled: Boolean(roomAuth.get(code)?.ritual?.enabled),
    });
  }
  roomList.sort((a, b) => (b.lastActiveAt || 0) - (a.lastActiveAt || 0));

  const bans = [];
  for (const [key, rec] of ipBans.entries()) {
    if ((rec?.blockedUntil || 0) > now) {
      bans.push({
        key,
        strikes: rec.strikes || 1,
        blockedUntil: rec.blockedUntil,
        remainingMs: rec.blockedUntil - now,
      });
    }
  }
  return res.json({ rooms: roomList, ipBans: bans });
});

app.delete(`${ADMIN_API_BASE}/ipbans/:key`, requireAdmin, (req, res) => {
  const key = String(req.params.key || '');
  if (!ipBans.has(key)) return res.status(404).json({ error: 'Blocage introuvable.' });
  ipBans.delete(key);
  persistIpBans();
  recordServerEvent('auth', 'admin_unban_ip', { key });
  return res.json({ ok: true });
});

app.get(`${ADMIN_API_BASE}/export`, requireAdmin, (_req, res) => {
  return res.json({
    exportedAt: new Date().toISOString(),
    nodeVersion: process.version,
    uptimeSec: Math.floor((Date.now() - SERVER_START_TIME) / 1000),
    issues: Object.values(telemetryStore.issues),
    devices: Object.values(telemetryStore.devices),
    events: telemetryStore.events,
  });
});

app.post(`${ADMIN_API_BASE}/sse-token`, requireAdmin, (_req, res) => {
  const now = Date.now();
  if (adminSseTickets.size > 200) {
    for (const [k, v] of adminSseTickets.entries()) {
      if (now >= v.exp) adminSseTickets.delete(k);
    }
  }
  const ticket = crypto.randomBytes(24).toString('base64url');
  adminSseTickets.set(ticket, { exp: now + 30000 });
  return res.json({ ticket });
});

app.get(`${ADMIN_API_BASE}/events/stream`, (req, res) => {
  const ticket = String(req.query?.t || '');
  const entry = ticket ? adminSseTickets.get(ticket) : null;
  if (ticket) adminSseTickets.delete(ticket);
  if (!entry || Date.now() >= entry.exp) {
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
  adminListeners.add(res);
  let cleaned = false;
  let keepAlive = null;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(keepAlive);
    adminListeners.delete(res);
  };
  keepAlive = setInterval(() => {
    if (res.writableEnded || res.destroyed) return cleanup();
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

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Route introuvable.' });
});

app.use((err, req, res, _next) => {
  if (err && err.type === 'entity.too.large') {
    recordServerEvent('error', 'payload_too_large', { severity: 'warn', path: req?.path || '' });
    return res.status(413).json({ error: 'Fichier trop volumineux.' });
  }
  recordServerCrash('ExpressError', err, { path: req?.path || '', method: req?.method || '' });
  return res.status(500).json({ error: 'Erreur serveur.' });
});

app.get(ADMIN_PATH, serveAdmin);
app.get(`${ADMIN_PATH}/`, serveAdmin);
app.get(`${ADMIN_PATH}/admin.css`, serveConsoleAsset(CONSOLE_CSS_PATH, 'text/css'));
app.get(`${ADMIN_PATH}/admin.js`, serveConsoleAsset(CONSOLE_JS_PATH, 'application/javascript'));
app.get('/ludo', serveLudo);
app.get('/ludo/', serveLudo);
app.get('/', serveApp);
app.use(serveApp);

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on http://0.0.0.0:${PORT}`);
  recordServerEvent('system', 'server_boot', { port: PORT, node: process.version, rooms: rooms.size });
});

function shutdown() {
  persistRooms();
  persistAuth();
  persistProfiles();
  persistPush();
  persistDeleted();
  persistIpBans();
  persistTelemetryNow();
  for (const res of adminListeners) {
    try { res.end(); } catch {}
  }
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
