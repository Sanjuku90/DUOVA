import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import * as webpush from 'web-push';
import { WebSocketServer } from 'ws';
import {
  appendDeltaMessage,
  deleteDeltaMessage,
  getDeltaMessages,
  getRoomLastSeen,
  getRoomMsgSeq,
  getRoomReadSeq,
  markDeltaRead,
  persistMessageLogs,
  purgeRoomMessages,
  recordRoomLastSeen,
  registerMessageRoutes,
} from './messages.mjs';
export { persistMessageLogs };
import {
  ROOMS_FILE,
  ROOMS_DIR,
  BLOBS_DIR,
  AUTH_FILE,
  PROFILES_FILE,
  PUSH_FILE,
  FCM_FILE,
  VAPID_FILE,
  DELETED_FILE,
  DAY_MS,
  DEFAULT_ROOM_TTL_DAYS,
  ALLOWED_TTL_DAYS,
  TRANSFER_MAX_CODE_FAILS,
  B64_RE,
  ID_RE,
  loadJsonMap,
  atomicWrite,
  scheduleAtomicWrite,
} from './config.mjs';
import {
  rateLimit,
  getClientIp,
  getIpBlockStatus,
  recordIpFailure,
  clearIpFailures,
  sendIpBlocked,
  sha256Hex,
  safeEqualHex,
  readCallerCreds,
  isValidSecret,
  isSafeDataUrl,
  isSafePushUrl,
  isValidTimeZone,
  touchVisitor,
  touchVisitorFromTelemetry,
  isIpWhitelisted,
  findMatchingIpBan,
  securityState,
} from './security.mjs';
import { ipMatchesRule } from './geo.mjs';
import { pushStats, recordServerEvent, ingestClientTelemetry } from './telemetry.mjs';
import { isFcmConfigured, sendFcmMessages } from './fcm.mjs';

export const rooms = new Map();
export const roomAuth = new Map();
export const profiles = new Map();
export const pushSubs = new Map();
export const fcmSubs = new Map();
export const deletedRooms = new Map();
export const listeners = new Map();
export const wsListeners = new Map();
export const presenceState = new Map();
export const lastSeenState = new Map();
export const sseTickets = new Map();
export const lastTouchSave = new Map();

export function recordLastSeen(code, pid, ts = Date.now()) {
  if (!code || !pid) return;
  const safeTs = Number.isFinite(Number(ts)) && Number(ts) > 0 ? Math.floor(Number(ts)) : Date.now();
  let map = lastSeenState.get(code);
  if (!map) {
    map = {};
    lastSeenState.set(code, map);
  }
  if (safeTs > (Number(map[pid]) || 0)) {
    map[pid] = safeTs;
  }
  recordRoomLastSeen(code, pid, safeTs);
}

export function getLastSeenMap(code) {
  const persisted = getRoomLastSeen(code);
  const mem = lastSeenState.get(code) || {};
  const merged = { ...persisted };
  for (const [pid, ts] of Object.entries(mem)) {
    const n = Number(ts) || 0;
    if (n > (Number(merged[pid]) || 0)) merged[pid] = n;
  }
  return merged;
}

const ROOM_CODE_RE = /^[A-Z0-9]{5}$/;
const BLOB_PREFIX = '__BLOB__:';
const MEDIA_BLOB_MIN_BYTES = 4096;
const dirtyRoomCodes = new Set();
const roomWriteTimers = new Map();

function ensureRoomDirs() {
  try { fs.mkdirSync(ROOMS_DIR, { recursive: true }); } catch {}
  try { fs.mkdirSync(BLOBS_DIR, { recursive: true }); } catch {}
}

function safeRoomFile(dir, code, suffix) {
  const c = String(code || '').toUpperCase();
  if (!ROOM_CODE_RE.test(c)) return null;
  const base = path.resolve(dir);
  const target = path.resolve(base, `${c}${suffix}`);
  if (!target.startsWith(base + path.sep)) return null;
  return target;
}

function atomicWriteStr(filePath, content) {
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

function unlinkQuiet(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {}
}

function splitRoomForDisk(code, state) {
  const meta = { ...state };
  let ctBlob = null;
  if (state.cipher && typeof state.cipher === 'object' && typeof state.cipher.ct === 'string' && state.cipher.ct.length > 0) {
    ctBlob = state.cipher.ct;
    meta.cipher = { ...state.cipher, ct: '', _blob: true };
  }

  const mediaBlobs = {};
  let hasMedia = false;
  let seq = 0;
  const ext = (val) => {
    if (typeof val === 'string' && val.length >= MEDIA_BLOB_MIN_BYTES) {
      const k = `b${++seq}`;
      mediaBlobs[k] = val;
      hasMedia = true;
      return `${BLOB_PREFIX}${k}`;
    }
    return val;
  };

  if (Array.isArray(state.msgs) && state.msgs.length > 0) {
    let copied = false;
    const msgs = state.msgs.map((m) => {
      if (!m || typeof m !== 'object') return m;
      const needImg = typeof m.img === 'string' && m.img.length >= MEDIA_BLOB_MIN_BYTES;
      const needVid = typeof m.video === 'string' && m.video.length >= MEDIA_BLOB_MIN_BYTES;
      const needAud = typeof m.audio === 'string' && m.audio.length >= MEDIA_BLOB_MIN_BYTES;
      if (!needImg && !needVid && !needAud) return m;
      copied = true;
      return {
        ...m,
        ...(needImg ? { img: ext(m.img) } : {}),
        ...(needVid ? { video: ext(m.video) } : {}),
        ...(needAud ? { audio: ext(m.audio) } : {}),
      };
    });
    if (copied) meta.msgs = msgs;
  }

  if (state.profiles && typeof state.profiles === 'object') {
    let copiedProf = false;
    const profilesObj = { ...state.profiles };
    for (const [pid, pr] of Object.entries(profilesObj)) {
      if (!pr || typeof pr !== 'object') continue;
      const needImg = typeof pr.img === 'string' && pr.img.length >= MEDIA_BLOB_MIN_BYTES;
      const needBanner = typeof pr.banner === 'string' && pr.banner.length >= MEDIA_BLOB_MIN_BYTES;
      if (!needImg && !needBanner) continue;
      copiedProf = true;
      profilesObj[pid] = {
        ...pr,
        ...(needImg ? { img: ext(pr.img) } : {}),
        ...(needBanner ? { banner: ext(pr.banner) } : {}),
      };
    }
    if (copiedProf) meta.profiles = profilesObj;
  }

  return { meta, ctBlob, mediaBlobs: hasMedia ? mediaBlobs : null };
}

function restoreRoomFromDisk(code, meta) {
  if (!meta || typeof meta !== 'object') return null;
  const restored = { ...meta };
  if (meta.cipher && meta.cipher._blob) {
    const ctPath = safeRoomFile(BLOBS_DIR, code, '.ct');
    if (ctPath && fs.existsSync(ctPath)) {
      const { _blob, ...restCipher } = meta.cipher;
      restored.cipher = { ...restCipher, ct: fs.readFileSync(ctPath, 'utf8') };
    } else {
      return null;
    }
  }
  const mediaPath = safeRoomFile(BLOBS_DIR, code, '-media.json');
  if (mediaPath && fs.existsSync(mediaPath)) {
    try {
      const blobs = JSON.parse(fs.readFileSync(mediaPath, 'utf8'));
      const lookup = (v) =>
        typeof v === 'string' && v.startsWith(BLOB_PREFIX)
          ? (blobs[v.slice(BLOB_PREFIX.length)] ?? '')
          : v;
      if (Array.isArray(restored.msgs)) {
        restored.msgs = restored.msgs.map((m) => {
          if (!m || typeof m !== 'object') return m;
          const img = lookup(m.img);
          const video = lookup(m.video);
          const audio = lookup(m.audio);
          if (img === m.img && video === m.video && audio === m.audio) return m;
          return { ...m, ...(m.img !== undefined ? { img } : {}), ...(m.video !== undefined ? { video } : {}), ...(m.audio !== undefined ? { audio } : {}) };
        });
      }
      if (restored.profiles && typeof restored.profiles === 'object') {
        const nextProfiles = { ...restored.profiles };
        for (const [pid, pr] of Object.entries(nextProfiles)) {
          if (!pr || typeof pr !== 'object') continue;
          const img = lookup(pr.img);
          const banner = lookup(pr.banner);
          if (img !== pr.img || banner !== pr.banner) {
            nextProfiles[pid] = { ...pr, ...(pr.img !== undefined ? { img } : {}), ...(pr.banner !== undefined ? { banner } : {}) };
          }
        }
        restored.profiles = nextProfiles;
      }
    } catch {
      // Leave room without missing legacy blobs
    }
  }
  return restored;
}

const roomWriteInflight = new Map();

async function atomicWriteStrAsync(filePath, content) {
  const tmp = `${filePath}.${process.pid}.${Date.now()}.async.tmp`;
  await fs.promises.writeFile(tmp, content, { mode: 0o600 });
  await fs.promises.rename(tmp, filePath);
}

async function unlinkQuietAsync(filePath) {
  if (!filePath) return;
  try {
    await fs.promises.unlink(filePath);
  } catch {}
}

async function writeRoomToDiskAsync(code) {
  if (roomWriteInflight.has(code)) {
    dirtyRoomCodes.add(code);
    return false;
  }
  const metaPath = safeRoomFile(ROOMS_DIR, code, '.json');
  const ctPath = safeRoomFile(BLOBS_DIR, code, '.ct');
  const mediaPath = safeRoomFile(BLOBS_DIR, code, '-media.json');
  if (!metaPath || !ctPath || !mediaPath) return false;

  const task = (async () => {
    const state = rooms.get(code);
    if (!state) {
      await Promise.all([
        unlinkQuietAsync(metaPath),
        unlinkQuietAsync(ctPath),
        unlinkQuietAsync(mediaPath),
      ]);
      return true;
    }
    try {
      ensureRoomDirs();
      const { meta, ctBlob, mediaBlobs } = splitRoomForDisk(code, state);
      const ops = [];
      if (ctBlob !== null) ops.push(atomicWriteStrAsync(ctPath, ctBlob));
      else ops.push(unlinkQuietAsync(ctPath));
      if (mediaBlobs) ops.push(atomicWriteStrAsync(mediaPath, JSON.stringify(mediaBlobs)));
      else ops.push(unlinkQuietAsync(mediaPath));
      await Promise.all(ops);
      await atomicWriteStrAsync(metaPath, JSON.stringify(meta));
      return true;
    } catch {
      return false;
    }
  })();

  roomWriteInflight.set(code, task);
  try {
    return await task;
  } finally {
    roomWriteInflight.delete(code);
    if (dirtyRoomCodes.delete(code)) {
      persistRoomsAsync(code);
    }
  }
}

function writeRoomToDisk(code) {
  const metaPath = safeRoomFile(ROOMS_DIR, code, '.json');
  const ctPath = safeRoomFile(BLOBS_DIR, code, '.ct');
  const mediaPath = safeRoomFile(BLOBS_DIR, code, '-media.json');
  if (!metaPath || !ctPath || !mediaPath) return;

  const state = rooms.get(code);
  if (!state) {
    unlinkQuiet(metaPath);
    unlinkQuiet(ctPath);
    unlinkQuiet(mediaPath);
    return;
  }

  try {
    ensureRoomDirs();
    const { meta, ctBlob, mediaBlobs } = splitRoomForDisk(code, state);
    if (ctBlob !== null) {
      atomicWriteStr(ctPath, ctBlob);
    } else {
      unlinkQuiet(ctPath);
    }
    if (mediaBlobs) {
      atomicWriteStr(mediaPath, JSON.stringify(mediaBlobs));
    } else {
      unlinkQuiet(mediaPath);
    }
    atomicWriteStr(metaPath, JSON.stringify(meta));
    return true;
  } catch {
    // Ignore ephemeral filesystem errors
    return false;
  }
}

function loadRoomsFromDisk() {
  ensureRoomDirs();
  // 1. Migrate legacy monolithic duova-rooms.json (plain object written by Object.fromEntries)
  if (fs.existsSync(ROOMS_FILE)) {
    try {
      const legacy = JSON.parse(fs.readFileSync(ROOMS_FILE, 'utf8'));
      if (legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
        let migratedAll = true;
        for (const [code, state] of Object.entries(legacy)) {
          const upper = String(code || '').toUpperCase();
          if (!ROOM_CODE_RE.test(upper) || !state || typeof state !== 'object') continue;
          rooms.set(upper, state);
          if (!writeRoomToDisk(upper)) {
            migratedAll = false;
          }
        }
        if (migratedAll) {
          unlinkQuiet(ROOMS_FILE);
        }
      }
    } catch {
      // Ignore corrupted legacy file on boot
    }
  }
  // 2. Load per-room metadata + attached blobs
  try {
    const entries = fs.readdirSync(ROOMS_DIR);
    for (const file of entries) {
      if (!file.endsWith('.json')) continue;
      const code = file.slice(0, -5).toUpperCase();
      if (!ROOM_CODE_RE.test(code)) continue;
      const fp = safeRoomFile(ROOMS_DIR, code, '.json');
      if (!fp) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(fp, 'utf8'));
        const restored = restoreRoomFromDisk(code, meta);
        if (restored) rooms.set(code, restored);
      } catch {
        // Skip unreadable room file
      }
    }
  } catch {
    // Ignore empty/unreadable rooms directory
  }
}

loadRoomsFromDisk();
loadJsonMap(AUTH_FILE, roomAuth);
loadJsonMap(PROFILES_FILE, profiles);
loadJsonMap(PUSH_FILE, pushSubs);
loadJsonMap(FCM_FILE, fcmSubs);
loadJsonMap(DELETED_FILE, deletedRooms);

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

export function getVapidReady() {
  return Boolean(vapidKeys);
}

export function persistRooms(onlyCode = '') {
  if (onlyCode) {
    const c = String(onlyCode).toUpperCase();
    const timer = roomWriteTimers.get(c);
    if (timer) {
      clearTimeout(timer);
      roomWriteTimers.delete(c);
    }
    dirtyRoomCodes.delete(c);
    writeRoomToDisk(c);
    return;
  }
  for (const [c, timer] of roomWriteTimers.entries()) {
    clearTimeout(timer);
    roomWriteTimers.delete(c);
    dirtyRoomCodes.add(c);
  }
  for (const c of [...dirtyRoomCodes]) {
    dirtyRoomCodes.delete(c);
    writeRoomToDisk(c);
  }
}

export function persistRoomsAsync(onlyCode = '') {
  const targets = onlyCode ? [String(onlyCode).toUpperCase()] : [...dirtyRoomCodes];
  for (const c of targets) {
    if (!ROOM_CODE_RE.test(c)) continue;
    dirtyRoomCodes.add(c);
    if (roomWriteTimers.has(c)) continue;
    const t = setTimeout(() => {
      roomWriteTimers.delete(c);
      if (dirtyRoomCodes.delete(c)) {
        writeRoomToDiskAsync(c).catch(() => {});
      }
    }, 180);
    t.unref?.();
    roomWriteTimers.set(c, t);
  }
}

export function persistAuth() {
  atomicWrite(AUTH_FILE, roomAuth);
}

export function persistAuthAsync() {
  scheduleAtomicWrite(AUTH_FILE, () => JSON.stringify(Object.fromEntries(roomAuth)));
}

export function persistPush() {
  atomicWrite(PUSH_FILE, pushSubs);
}

export function persistPushAsync() {
  scheduleAtomicWrite(PUSH_FILE, () => JSON.stringify(Object.fromEntries(pushSubs)));
}

export function persistFcm() {
  atomicWrite(FCM_FILE, fcmSubs);
}

export function persistFcmAsync() {
  scheduleAtomicWrite(FCM_FILE, () => JSON.stringify(Object.fromEntries(fcmSubs)));
}

const PUSH_OPTIONS = { urgency: 'high', TTL: 86400, timeout: 8000 };

export function getDeletedInfo(code) {
  const entry = deletedRooms.get(code);
  if (!entry) return null;
  if (typeof entry === 'number') return { ts: entry, reason: 'deleted' };
  if (typeof entry === 'object' && entry.ts) {
    return { ts: Number(entry.ts), reason: entry.reason === 'expired' ? 'expired' : 'deleted' };
  }
  return null;
}

export function deletedErrorPayload(code) {
  const info = getDeletedInfo(code);
  if (info?.reason === 'expired') {
    return { error: 'Ce duo a expiré par inactivité.', deleted: true, expired: true };
  }
  return { error: 'Ce duo a été supprimé.', deleted: true, expired: false };
}

export function persistDeleted() {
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

export function persistProfiles() {
  const now = Date.now();
  for (const [k, v] of profiles.entries()) {
    if (now - (v.ts || 0) > DAY_MS) {
      profiles.delete(k);
    }
  }
  atomicWrite(PROFILES_FILE, profiles);
}

export function normalizeTtlDays(val) {
  return Number.isInteger(val) && val >= 0 && val <= 365 ? val : DEFAULT_ROOM_TTL_DAYS;
}

export function ensureRoomMeta(code) {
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

export function getRoomExpiration(code) {
  const auth = roomAuth.get(code);
  const ttlDays = normalizeTtlDays(auth?.ttlDays);
  const lastActiveAt = Number.isFinite(auth?.lastActiveAt) && auth.lastActiveAt > 0 ? auth.lastActiveAt : Date.now();
  const expiresAt = ttlDays > 0 ? lastActiveAt + ttlDays * DAY_MS : null;
  return { ttlDays, lastActiveAt, expiresAt };
}

export function isRoomExpired(code) {
  const auth = roomAuth.get(code);
  if (!auth) return false;
  const ttlDays = normalizeTtlDays(auth.ttlDays);
  if (ttlDays <= 0) return false;
  const lastActiveAt = Number.isFinite(auth.lastActiveAt) && auth.lastActiveAt > 0 ? auth.lastActiveAt : Date.now();
  return Date.now() >= lastActiveAt + ttlDays * DAY_MS;
}

function touchRoomActivity(code, { save = true, async = false } = {}) {
  const { auth } = ensureRoomMeta(code);
  const now = Date.now();
  auth.lastActiveAt = now;
  const saveFn = async ? persistAuthAsync : persistAuth;
  if (save) {
    lastTouchSave.set(code, now);
    saveFn();
  } else {
    const prevSave = lastTouchSave.get(code) || 0;
    if (now - prevSave >= 60000) {
      lastTouchSave.set(code, now);
      saveFn();
    }
  }
}

export function broadcast(code, payload, excludePid = '') {
  const json = JSON.stringify(payload);
  const subs = listeners.get(code);
  if (subs && subs.size > 0) {
    const sseMsg = `data: ${json}\n\n`;
    for (const res of [...subs]) {
      if (res.writableEnded || res.destroyed) {
        subs.delete(res);
        continue;
      }
      if (excludePid && res._duovaPid === excludePid) {
        continue;
      }
      try {
        res.write(sseMsg);
      } catch {
        subs.delete(res);
      }
    }
    if (subs.size === 0) {
      listeners.delete(code);
    }
  }
  const wsSubs = wsListeners.get(code);
  if (wsSubs && wsSubs.size > 0) {
    for (const ws of [...wsSubs]) {
      if (ws.readyState !== 1) {
        if (ws.readyState >= 2) wsSubs.delete(ws);
        continue;
      }
      if (excludePid && ws._duovaPid === excludePid) {
        continue;
      }
      try {
        ws.send(json);
      } catch {
        wsSubs.delete(ws);
      }
    }
    if (wsSubs.size === 0) {
      wsListeners.delete(code);
    }
  }
}

export function kickBannedConnections(pid, ipOrRule) {
  for (const [code, subs] of listeners.entries()) {
    for (const res of [...subs]) {
      const matchPid = Boolean(pid && res._duovaPid === pid);
      const matchIp = Boolean(ipOrRule && res._duovaIp && ipMatchesRule(res._duovaIp, ipOrRule));
      if (!matchPid && !matchIp) continue;
      try {
        res.write('data: {"type":"banned"}\n\n');
        res.end();
      } catch {}
      subs.delete(res);
    }
    if (subs.size === 0) {
      listeners.delete(code);
    }
  }
  for (const [code, wsSubs] of wsListeners.entries()) {
    for (const ws of [...wsSubs]) {
      const matchPid = Boolean(pid && ws._duovaPid === pid);
      const matchIp = Boolean(ipOrRule && ws._duovaIp && ipMatchesRule(ws._duovaIp, ipOrRule));
      if (!matchPid && !matchIp) continue;
      try {
        ws.send('{"type":"banned"}');
        ws.close(4003, 'banned');
      } catch {}
      wsSubs.delete(ws);
    }
    if (wsSubs.size === 0) {
      wsListeners.delete(code);
    }
  }
  if (pid) {
    for (const [code, roomPres] of presenceState.entries()) {
      if (roomPres && Object.hasOwn(roomPres, pid)) {
        delete roomPres[pid];
        broadcast(code, { type: 'presence', pid, status: 'offline', ts: Date.now() });
      }
    }
  }
}

export function expireRoom(code) {
  if (!rooms.has(code)) return false;
  rooms.delete(code);
  roomAuth.delete(code);
  presenceState.delete(code);
  lastSeenState.delete(code);
  pushSubs.delete(code);
  fcmSubs.delete(code);
  lastTouchSave.delete(code);
  deletedRooms.set(code, { ts: Date.now(), reason: 'expired' });
  persistRooms(code);
  purgeRoomMessages(code);
  persistAuth();
  persistPush();
  persistFcm();
  persistDeleted();
  broadcast(code, { type: 'deleted', reason: 'expired' });
  recordServerEvent('room', 'room_expire', { roomCode: code });
  return true;
}

export function purgeExpiredRooms() {
  let purged = 0;
  for (const code of [...rooms.keys()]) {
    if (isRoomExpired(code)) {
      if (expireRoom(code)) purged++;
    }
  }
  return purged;
}

export function pruneRoomRuntimeCaches() {
  const now = Date.now();
  for (const [k, v] of sseTickets.entries()) {
    if (now >= v.exp) sseTickets.delete(k);
  }
  for (const [code, roomPres] of presenceState.entries()) {
    if (!rooms.has(code) || !roomPres || typeof roomPres !== 'object') {
      presenceState.delete(code);
      continue;
    }
    for (const [id, info] of Object.entries(roomPres)) {
      if (!info || now - (info.ts || 0) >= 45000) {
        delete roomPres[id];
      }
    }
    if (Object.keys(roomPres).length === 0) {
      presenceState.delete(code);
    }
  }
  const prevProfiles = profiles.size;
  persistProfiles();
  if (prevProfiles !== profiles.size) {
    recordServerEvent('system', 'profiles_pruned', { removed: prevProfiles - profiles.size });
  }
  persistDeleted();
}

export function getRoomRitual(code) {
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

export async function runRitualPushTick() {
  const fcmReady = isFcmConfigured();
  if (!vapidKeys && !fcmReady) return;
  const now = new Date();
  let authChanged = false;
  let pushChanged = false;
  let fcmChanged = false;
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

    const normalTitle = 'DUOVA · Carte du jour';
    const normalBody = 'La carte du jour est prête — réponds quand tu veux.';
    const normalPayload = JSON.stringify({
      title: normalTitle,
      body: normalBody,
      url: `/?join=${code}`,
      tag: `duova-ritual-${code}`,
      room: code,
      kind: 'ritual',
      discreet: false,
    });
    const discreetPayload = JSON.stringify({
      title: 'DUOVA',
      body: 'Nouveau message',
      url: `/?join=${code}`,
      tag: `duova-ritual-${code}`,
      room: code,
      kind: 'ritual',
      discreet: true,
    });

    const roomMap = vapidKeys ? pushSubs.get(code) : null;
    if (roomMap) {
      const deliveries = [];
      for (const [pid, list] of Object.entries(roomMap)) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          const targetSub = item?.sub || item;
          if (!targetSub?.endpoint || !isSafePushUrl(targetSub.endpoint)) continue;
          deliveries.push({ pid, item, targetSub });
        }
      }
      if (deliveries.length) {
        const results = await Promise.allSettled(
          deliveries.map((d) =>
            webpush.sendNotification(d.targetSub, d.item?.discreet ? discreetPayload : normalPayload, PUSH_OPTIONS)
          )
        );
        const deadEndpoints = new Set();
        results.forEach((r, idx) => {
          if (r.status === 'fulfilled') {
            pushStats.sent += 1;
          } else {
            const err = r.reason;
            if (err && (err.statusCode === 404 || err.statusCode === 410)) {
              pushStats.expiredCleaned += 1;
              deadEndpoints.add(`${deliveries[idx].pid}|${deliveries[idx].targetSub.endpoint}`);
              pushChanged = true;
            } else {
              pushStats.failed += 1;
            }
          }
        });
        if (deadEndpoints.size) {
          for (const [pid, list] of Object.entries(roomMap)) {
            if (!Array.isArray(list)) continue;
            roomMap[pid] = list.filter((item) => !deadEndpoints.has(`${pid}|${(item?.sub || item)?.endpoint || ''}`));
          }
        }
      }
    }

    const fcmMap = fcmReady ? fcmSubs.get(code) : null;
    if (fcmMap) {
      const fcmDeliveries = [];
      for (const [pid, list] of Object.entries(fcmMap)) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          if (!item?.token) continue;
          fcmDeliveries.push({
            pid,
            token: item.token,
            data: {
              roomCode: code,
              type: 'ritual',
              title: item.discreet ? 'DUOVA' : normalTitle,
              body: item.discreet ? 'Nouveau message' : normalBody,
              discreet: item.discreet ? '1' : '0',
              tag: `duova-ritual-${code}`,
            },
          });
        }
      }
      if (fcmDeliveries.length) {
        try {
          const fcmRes = await sendFcmMessages(fcmDeliveries);
          const deadTokens = new Set();
          fcmRes.forEach((r) => {
            if (r.ok) {
              pushStats.sent += 1;
            } else if (r.unregistered) {
              pushStats.expiredCleaned += 1;
              deadTokens.add(`${r.delivery.pid}|${r.delivery.token}`);
              fcmChanged = true;
            } else {
              pushStats.failed += 1;
            }
          });
          if (deadTokens.size) {
            for (const [pid, list] of Object.entries(fcmMap)) {
              if (!Array.isArray(list)) continue;
              fcmMap[pid] = list.filter((item) => !deadTokens.has(`${pid}|${item?.token || ''}`));
            }
          }
        } catch {
          pushStats.failed += fcmDeliveries.length;
        }
      }
    }
  }
  if (authChanged) persistAuthAsync();
  if (pushChanged) persistPushAsync();
  if (fcmChanged) persistFcmAsync();
}

const MAX_GROUP_PLAYERS = 10;

function normalizeMaxPlayers(rawVal, fallback = 2) {
  const fb = Number.isInteger(fallback) ? Math.min(MAX_GROUP_PLAYERS, Math.max(2, fallback)) : 2;
  const n = Number(rawVal);
  if (!Number.isInteger(n)) return fb;
  return Math.min(MAX_GROUP_PLAYERS, Math.max(2, n));
}

function isMemberAuthorized(code, current, creds) {
  const auth = roomAuth.get(code);
  if (auth && auth.members) {
    if (!creds.pid || !isValidSecret(creds.secret)) return false;
    const expected = auth.members[creds.pid];
    if (expected) {
      return safeEqualHex(sha256Hex(creds.secret), expected);
    }
    const inPlayers = Boolean(current && Array.isArray(current.players) && current.players.some((p) => p.id === creds.pid));
    if (inPlayers && auth.joinHash && creds.joinToken && creds.joinToken.length >= 16) {
      if (safeEqualHex(sha256Hex(creds.joinToken), auth.joinHash)) {
        auth.members[creds.pid] = sha256Hex(creds.secret);
        const cap = normalizeMaxPlayers(current.maxPlayers, 2);
        if (current.players.length >= cap && current.players.every((p) => Boolean(auth.members[p.id]))) {
          auth.joinHash = null;
          auth.codeWrap = null;
        }
        persistAuthAsync();
        return true;
      }
    }
    return false;
  }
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
    persistAuthAsync();
  }
  return true;
}

function isJoinAuthorized(code, current, creds) {
  const cap = normalizeMaxPlayers(current?.maxPlayers, 2);
  if (!current || !Array.isArray(current.players) || current.players.length >= cap) return false;
  const auth = roomAuth.get(code);
  if (!auth) return true;
  if (!auth.joinHash) return false;
  if (!creds.joinToken || creds.joinToken.length < 16) return false;
  return safeEqualHex(sha256Hex(creds.joinToken), auth.joinHash);
}

function sanitizeCodeWrap(raw) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    raw.v !== 1 ||
    typeof raw.iv !== 'string' ||
    raw.iv.length < 12 ||
    raw.iv.length > 64 ||
    !B64_RE.test(raw.iv) ||
    typeof raw.ct !== 'string' ||
    raw.ct.length < 16 ||
    raw.ct.length > 512 ||
    !B64_RE.test(raw.ct)
  ) {
    return null;
  }
  return { v: 1, iv: raw.iv, ct: raw.ct };
}

function pushSummary(msg) {
  if (msg.k === 'card') {
    const lbl = msg.type === 'action' ? 'Nouveau défi' : msg.type === 'prefer' ? 'Nouveau dilemme' : 'Nouvelle question';
    return `${lbl} : ${String(msg.t || '').slice(0, 90)}`;
  }
  if (msg.k === 'ludo') return 'C’est ton tour au Ludo !';
  if (msg.k === 'pool') return 'C’est ton tour au 8-Ball Pool !';
  if (msg.video) return msg.once ? 'Capsule vidéo éphémère reçue' : 'Capsule vidéo reçue';
  if (msg.img) return msg.once ? 'Photo éphémère reçue' : (msg.t ? `Photo : ${String(msg.t).slice(0, 80)}` : 'Photo reçue');
  if (msg.audio) return 'Message vocal reçu';
  return String(msg.t || '').slice(0, 110);
}

async function notifyPush(code, prevState, nextState) {
  const fcmReady = isFcmConfigured();
  if (!vapidKeys && !fcmReady) return;
  const roomMap = vapidKeys ? pushSubs.get(code) : null;
  const fcmMap = fcmReady ? fcmSubs.get(code) : null;
  if (!roomMap && !fcmMap) return;

  let senderId = '';
  let msgId = '';
  let msgKind = 'm';
  let normalBody = 'Nouveau message';

  if (nextState?.cipher) {
    const prevId = prevState?.cipher?.lastId || '';
    const nextId = nextState.cipher.lastId || '';
    if (!nextId || nextId === prevId || !nextState.cipher.lastBy) return;
    senderId = nextState.cipher.lastBy;
    msgId = nextId;
    const k = nextState.cipher.lastKind || 'm';
    msgKind = k;
    normalBody =
      k === 'quiz' ? 'Nouveau quiz « Qui me connaît ? »' :
      k === 'duel' ? 'Duel chrono lancé !' :
      k === 'mirror' ? 'Le Miroir t’attend' :
      k === 'blackcard' ? 'Carte Noire reçue' :
      k === 'capsule' ? 'Nouvelle capsule temporelle' :
      k === 'quest' ? 'Nouvelle quête IRL lancée' :
      k === 'ludo' ? 'C’est ton tour au Ludo !' :
      k === 'pool' ? 'C’est ton tour au 8-Ball Pool !' :
      k === 'card' ? 'Nouveau défi ou question reçu' :
      'Nouveau message reçu';
  } else {
    const prevIds = new Set((prevState?.msgs || []).map((m) => m.id));
    const newMsgs = (nextState?.msgs || []).filter((m) => !prevIds.has(m.id) && (m.k === 'm' || m.k === 'card' || m.k === 'ludo' || m.k === 'pool'));
    if (!newMsgs.length) return;
    const latest = newMsgs[newMsgs.length - 1];
    senderId = latest.by;
    msgId = String(latest.id || '');
    msgKind = String(latest.k || 'm');
    normalBody = pushSummary(latest);
  }

  const sender = (nextState.players || []).find((p) => p.id === senderId);
  const senderTitle = sender?.name || 'DUOVA';

  if (roomMap) {
    const normalPayload = JSON.stringify({
      title: senderTitle,
      body: normalBody,
      url: `/?join=${code}`,
      tag: `duova-room-${code}`,
      room: code,
      kind: msgKind,
      msgId,
      discreet: false,
    });
    const discreetPayload = JSON.stringify({
      title: 'DUOVA',
      body: 'Nouveau message',
      url: `/?join=${code}`,
      tag: `duova-room-${code}`,
      room: code,
      kind: msgKind,
      msgId,
      discreet: true,
    });

    const deliveries = [];
    for (const [pid, list] of Object.entries(roomMap)) {
      if (pid === senderId || !Array.isArray(list)) continue;
      for (const item of list) {
        const targetSub = item?.sub || item;
        if (!targetSub?.endpoint || !isSafePushUrl(targetSub.endpoint)) continue;
        deliveries.push({ pid, item, targetSub, payload: item?.discreet ? discreetPayload : normalPayload });
      }
    }
    if (deliveries.length) {
      const results = await Promise.allSettled(
        deliveries.map((d) => webpush.sendNotification(d.targetSub, d.payload, PUSH_OPTIONS))
      );
      const deadEndpoints = new Set();
      results.forEach((r, idx) => {
        if (r.status === 'fulfilled') {
          pushStats.sent += 1;
        } else {
          const err = r.reason;
          if (err && (err.statusCode === 404 || err.statusCode === 410)) {
            pushStats.expiredCleaned += 1;
            deadEndpoints.add(`${deliveries[idx].pid}|${deliveries[idx].targetSub.endpoint}`);
          } else {
            pushStats.failed += 1;
          }
        }
      });
      if (deadEndpoints.size) {
        for (const [pid, list] of Object.entries(roomMap)) {
          if (!Array.isArray(list)) continue;
          roomMap[pid] = list.filter((item) => !deadEndpoints.has(`${pid}|${(item?.sub || item)?.endpoint || ''}`));
        }
        persistPushAsync();
      }
    }
  }

  if (fcmMap) {
    const fcmDeliveries = [];
    for (const [pid, list] of Object.entries(fcmMap)) {
      if (pid === senderId || !Array.isArray(list)) continue;
      for (const item of list) {
        if (!item?.token) continue;
        fcmDeliveries.push({
          pid,
          token: item.token,
          data: {
            roomCode: code,
            type: 'message',
            kind: msgKind,
            msgId,
            senderId,
            title: item.discreet ? 'DUOVA' : senderTitle,
            body: item.discreet ? 'Nouveau message' : normalBody,
            discreet: item.discreet ? '1' : '0',
            tag: `duova-${code}`,
          },
        });
      }
    }
    if (fcmDeliveries.length) {
      try {
        const fcmRes = await sendFcmMessages(fcmDeliveries);
        const deadTokens = new Set();
        fcmRes.forEach((r) => {
          if (r.ok) {
            pushStats.sent += 1;
          } else if (r.unregistered) {
            pushStats.expiredCleaned += 1;
            deadTokens.add(`${r.delivery.pid}|${r.delivery.token}`);
          } else {
            pushStats.failed += 1;
          }
        });
        if (deadTokens.size) {
          for (const [pid, list] of Object.entries(fcmMap)) {
            if (!Array.isArray(list)) continue;
            fcmMap[pid] = list.filter((item) => !deadTokens.has(`${pid}|${item?.token || ''}`));
          }
          persistFcmAsync();
        }
      } catch {
        pushStats.failed += fcmDeliveries.length;
      }
    }
  }
}

export async function notifyDeltaPush(code, senderId, entry) {
  const fcmReady = isFcmConfigured();
  if (!vapidKeys && !fcmReady) return;
  const roomMap = vapidKeys ? pushSubs.get(code) : null;
  const fcmMap = fcmReady ? fcmSubs.get(code) : null;
  if (!roomMap && !fcmMap) return;
  const state = rooms.get(code);
  if (!state) return;

  const msgId = String(entry?.id || '');
  const msgKind = String(entry?.kind || 'm');
  const sender = (state.players || []).find((p) => p.id === senderId);
  const senderTitle = sender?.name || 'DUOVA';
  const normalBody =
    msgKind === 'img' ? 'Photo reçue' :
    msgKind === 'video' ? 'Capsule vidéo reçue' :
    msgKind === 'audio' ? 'Message vocal reçu' :
    msgKind === 'card' ? 'Nouveau défi ou question reçu' :
    msgKind === 'ludo' ? 'C’est ton tour au Ludo !' :
    msgKind === 'pool' ? 'C’est ton tour au 8-Ball Pool !' :
    'Nouveau message reçu';

  if (roomMap) {
    const normalPayload = JSON.stringify({
      title: senderTitle,
      body: normalBody,
      url: `/?join=${code}`,
      tag: `duova-room-${code}`,
      room: code,
      kind: msgKind,
      msgId,
      discreet: false,
    });
    const discreetPayload = JSON.stringify({
      title: 'DUOVA',
      body: 'Nouveau message',
      url: `/?join=${code}`,
      tag: `duova-room-${code}`,
      room: code,
      kind: msgKind,
      msgId,
      discreet: true,
    });

    const deliveries = [];
    for (const [pid, list] of Object.entries(roomMap)) {
      if (pid === senderId || !Array.isArray(list)) continue;
      for (const item of list) {
        const targetSub = item?.sub || item;
        if (!targetSub?.endpoint || !isSafePushUrl(targetSub.endpoint)) continue;
        deliveries.push({ pid, item, targetSub, payload: item?.discreet ? discreetPayload : normalPayload });
      }
    }
    if (deliveries.length) {
      const results = await Promise.allSettled(
        deliveries.map((d) => webpush.sendNotification(d.targetSub, d.payload, PUSH_OPTIONS))
      );
      const deadEndpoints = new Set();
      results.forEach((r, idx) => {
        if (r.status === 'fulfilled') {
          pushStats.sent += 1;
        } else {
          const err = r.reason;
          if (err && (err.statusCode === 404 || err.statusCode === 410)) {
            pushStats.expiredCleaned += 1;
            deadEndpoints.add(`${deliveries[idx].pid}|${deliveries[idx].targetSub.endpoint}`);
          } else {
            pushStats.failed += 1;
            recordServerEvent('system', 'push_fail', { roomCode: code, statusCode: Number(err?.statusCode) || 0 });
          }
        }
      });
      if (deadEndpoints.size) {
        for (const [pid, list] of Object.entries(roomMap)) {
          if (!Array.isArray(list)) continue;
          roomMap[pid] = list.filter((item) => !deadEndpoints.has(`${pid}|${(item?.sub || item)?.endpoint || ''}`));
        }
        persistPushAsync();
      }
    }
  }

  if (fcmMap) {
    const fcmDeliveries = [];
    for (const [pid, list] of Object.entries(fcmMap)) {
      if (pid === senderId || !Array.isArray(list)) continue;
      for (const item of list) {
        if (!item?.token) continue;
        fcmDeliveries.push({
          pid,
          token: item.token,
          data: {
            roomCode: code,
            type: 'message',
            kind: msgKind,
            msgId,
            senderId,
            title: item.discreet ? 'DUOVA' : senderTitle,
            body: item.discreet ? 'Nouveau message' : normalBody,
            discreet: item.discreet ? '1' : '0',
            tag: `duova-${code}`,
          },
        });
      }
    }
    if (fcmDeliveries.length) {
      try {
        const fcmRes = await sendFcmMessages(fcmDeliveries);
        const deadTokens = new Set();
        fcmRes.forEach((r) => {
          if (r.ok) {
            pushStats.sent += 1;
          } else if (r.unregistered) {
            pushStats.expiredCleaned += 1;
            deadTokens.add(`${r.delivery.pid}|${r.delivery.token}`);
          } else {
            pushStats.failed += 1;
          }
        });
        if (deadTokens.size) {
          for (const [pid, list] of Object.entries(fcmMap)) {
            if (!Array.isArray(list)) continue;
            fcmMap[pid] = list.filter((item) => !deadTokens.has(`${pid}|${item?.token || ''}`));
          }
          persistFcmAsync();
        }
      } catch {
        pushStats.failed += fcmDeliveries.length;
      }
    }
  }
}

export function sanitizeRoomState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!Number.isInteger(raw.rev) || raw.rev < 0 || raw.rev > 1e9) return null;
  if (!Array.isArray(raw.players) || raw.players.length < 1 || raw.players.length > MAX_GROUP_PLAYERS) return null;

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
  const maxPlayers = Math.max(
    players.length,
    normalizeMaxPlayers(raw.maxPlayers, players.length > 2 ? Math.min(MAX_GROUP_PLAYERS, players.length) : 2)
  );

  if (raw.cipher !== undefined) {
    const c = raw.cipher;
    if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
    if (c.v !== 1) return null;
    if (typeof c.iv !== 'string' || c.iv.length < 12 || c.iv.length > 64 || !B64_RE.test(c.iv)) return null;
    if (typeof c.ct !== 'string' || c.ct.length < 16 || c.ct.length > 24 * 1024 * 1024 || !B64_RE.test(c.ct)) return null;
    const cipher = { v: 1, iv: c.iv, ct: c.ct };
    if (typeof c.lastId === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(c.lastId)) cipher.lastId = c.lastId;
    if (typeof c.lastBy === 'string' && ID_RE.test(c.lastBy)) cipher.lastBy = c.lastBy;
    if (['m', 'card', 'quiz', 'duel', 'mirror', 'blackcard', 'capsule', 'quest', 'ludo', 'pool'].includes(c.lastKind)) cipher.lastKind = c.lastKind;
    return {
      rev: raw.rev,
      players,
      maxPlayers,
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
    for (const [pid, pr] of Object.entries(raw.profiles).slice(0, MAX_GROUP_PLAYERS)) {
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
    maxPlayers,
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
    pool: raw.pool && typeof raw.pool === 'object' && !Array.isArray(raw.pool) ? raw.pool : undefined,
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

export function getFreshPresence(code) {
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

export function initRoomsMeta() {
  let bootMetaChanged = false;
  for (const code of rooms.keys()) {
    if (ensureRoomMeta(code).changed) bootMetaChanged = true;
  }
  if (bootMetaChanged) persistAuth();
  purgeExpiredRooms();
}

export function registerRoomRoutes(app) {
  app.get('/api/push/key', (_req, res) => {
    const fcmConfigured = isFcmConfigured();
    if (!vapidKeys && !fcmConfigured) return res.status(503).json({ error: 'Push indisponible.' });
    return res.json({ publicKey: vapidKeys?.publicKey || '', fcmConfigured });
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
    persistPushAsync();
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
      persistPushAsync();
    }
    return res.json({ ok: true });
  });

  app.post('/api/rooms/:code/push/test', rateLimit('push-test', 12, 60000), async (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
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
    if (!isMemberAuthorized(code, current, creds)) {
      return res.status(403).json({ error: 'Accès refusé.' });
    }
    if (!vapidKeys) {
      return res.status(503).json({ error: 'Push web indisponible.' });
    }
    const roomMap = pushSubs.get(code);
    const list = roomMap && Array.isArray(roomMap[creds.pid]) ? roomMap[creds.pid] : [];
    const valid = list.map((item) => item?.sub || item).filter((s) => s?.endpoint && isSafePushUrl(s.endpoint));
    if (!valid.length) {
      return res.json({ ok: false, sent: 0, failed: 0, cleaned: 0, error: 'Aucun abonnement enregistré.' });
    }
    const payload = JSON.stringify({
      title: 'DUOVA',
      body: 'Les notifications web fonctionnent bien.',
      url: `/?join=${code}`,
      tag: 'duova-test',
      room: code,
      kind: 'sys',
      isTest: true,
      discreet: false,
    });
    const results = await Promise.allSettled(
      valid.map((targetSub) => webpush.sendNotification(targetSub, payload, PUSH_OPTIONS))
    );
    let sent = 0;
    let failed = 0;
    const dead = new Set();
    results.forEach((r, idx) => {
      if (r.status === 'fulfilled') {
        sent += 1;
        pushStats.sent += 1;
      } else {
        const err = r.reason;
        if (err && (err.statusCode === 404 || err.statusCode === 410)) {
          dead.add(valid[idx].endpoint);
          pushStats.expiredCleaned += 1;
        } else {
          failed += 1;
          pushStats.failed += 1;
        }
      }
    });
    if (dead.size && roomMap) {
      roomMap[creds.pid] = list.filter((item) => !dead.has((item?.sub || item)?.endpoint || ''));
      persistPushAsync();
    }
    return res.json({ ok: sent > 0, sent, failed, cleaned: dead.size });
  });

  app.post('/api/rooms/:code/fcm', rateLimit('fcm', 40, 60000), (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    const { pid, token, discreet } = req.body || {};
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
    const cleanToken = typeof token === 'string' ? token.trim() : '';
    if (cleanToken.length < 20 || cleanToken.length > 512 || !/^[A-Za-z0-9:._-]+$/.test(cleanToken)) {
      return res.status(400).json({ error: 'Token FCM invalide.' });
    }
    let roomMap = fcmSubs.get(code);
    if (!roomMap) {
      roomMap = {};
      fcmSubs.set(code, roomMap);
    }
    const list = Array.isArray(roomMap[pid]) ? roomMap[pid] : [];
    const filtered = list.filter((s) => s?.token !== cleanToken);
    filtered.push({ token: cleanToken, discreet: !!discreet, updatedAt: Date.now() });
    roomMap[pid] = filtered.slice(-5);
    persistFcmAsync();
    recordServerEvent('system', 'fcm_register', { roomCode: code, pid, discreet: Boolean(discreet) });
    return res.json({ ok: true, fcmConfigured: isFcmConfigured() });
  });

  app.delete('/api/rooms/:code/fcm', (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    const { pid, token } = req.body || {};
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
    const roomMap = fcmSubs.get(code);
    if (roomMap && pid && Array.isArray(roomMap[pid])) {
      const cleanToken = typeof token === 'string' ? token.trim() : '';
      roomMap[pid] = cleanToken ? roomMap[pid].filter((s) => s?.token !== cleanToken) : [];
      persistFcmAsync();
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
    const maxP = normalizeMaxPlayers(state.maxPlayers, 2);
    const memberCount = Array.isArray(state.players) ? state.players.length : 0;
    const isGroup = maxP > 2;
    const creds = readCallerCreds(req);
    if (isMemberAuthorized(code, state, creds)) {
      const other = (state.players || []).find((p) => p.id !== creds.pid) || state.players?.[0];
      return res.json({ status: 'member', inviterName: String(other?.name || '').slice(0, 30), code, maxPlayers: maxP, memberCount, isGroup });
    }
    if (memberCount >= maxP) {
      return res.status(409).json({
        status: 'full',
        maxPlayers: maxP,
        memberCount,
        isGroup,
        error: isGroup ? `Ce groupe est déjà complet (${maxP}/${maxP}).` : 'Ce duo est déjà complet.',
      });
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
      maxPlayers: maxP,
      memberCount,
      isGroup,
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
    const isMem = isMemberAuthorized(code, state, creds);
    if (!isMem && !isJoinAuthorized(code, state, creds)) {
      return res.status(403).json({ error: 'Lien secret requis pour accéder à ce duo.' });
    }
    if (isMem && creds?.pid) {
      recordLastSeen(code, creds.pid, Date.now());
    }
    const auth = roomAuth.get(code);
    const cap = normalizeMaxPlayers(state.maxPlayers, 2);
    const needsCodeWrap = Boolean(isMem && auth?.joinHash && !auth?.codeWrap && (state.players?.length || 0) < cap);
    const sinceRevRaw = req.query?.sinceRev;
    if (sinceRevRaw !== undefined && sinceRevRaw !== '') {
      const sinceRev = Number(sinceRevRaw);
      if (Number.isInteger(sinceRev) && sinceRev >= 0 && sinceRev === (state.rev || 0)) {
        return res.json({
          notModified: true,
          rev: state.rev || 0,
          msgSeq: getRoomMsgSeq(code),
          readSeq: getRoomReadSeq(code),
          presence: getFreshPresence(code),
          lastSeen: getLastSeenMap(code),
          expiration: getRoomExpiration(code),
          ritual: getRoomRitual(code),
          ...(needsCodeWrap ? { needsCodeWrap: true } : {}),
        });
      }
    }
    return res.json({
      state,
      msgSeq: getRoomMsgSeq(code),
      readSeq: getRoomReadSeq(code),
      presence: getFreshPresence(code),
      lastSeen: getLastSeenMap(code),
      expiration: getRoomExpiration(code),
      ritual: getRoomRitual(code),
      ...(needsCodeWrap ? { needsCodeWrap: true } : {}),
      ...(isMem && auth?.codeWrap ? { codeWrap: auth.codeWrap } : {}),
    });
  });

  app.post('/api/rooms/:code/code-wrap', rateLimit('code-wrap', 30, 60000), (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code)) {
      return res.status(400).json({ error: 'Code invalide.' });
    }
    const current = rooms.get(code);
    if (!current) {
      if (deletedRooms.has(code)) return res.status(410).json(deletedErrorPayload(code));
      return res.status(404).json({ error: 'Salon introuvable.' });
    }
    if (isRoomExpired(code)) {
      expireRoom(code);
      return res.status(410).json(deletedErrorPayload(code));
    }
    const creds = readCallerCreds(req);
    if (!isMemberAuthorized(code, current, creds)) {
      return res.status(403).json({ error: 'Accès refusé.' });
    }
    const codeWrap = sanitizeCodeWrap(req.body?.codeWrap);
    if (!codeWrap) {
      return res.status(400).json({ error: 'Enveloppe de code invalide.' });
    }
    const auth = roomAuth.get(code);
    const cap = normalizeMaxPlayers(current.maxPlayers, 2);
    if (auth && auth.joinHash && (current.players?.length || 0) < cap && !auth.codeWrap) {
      auth.codeWrap = codeWrap;
      persistAuthAsync();
    }
    return res.json({ ok: true });
  });

  app.post('/api/rooms/:code/claim-code', rateLimit('code-claim', 15, 300000), (req, res) => {
    const ip = getClientIp(req);
    const blockStatus = getIpBlockStatus('code-join', ip);
    if (blockStatus) return sendIpBlocked(res, blockStatus);

    const code = String(req.params.code || '').toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code)) {
      return res.status(400).json({ error: 'Code à 5 caractères invalide.' });
    }
    const current = rooms.get(code);
    if (!current) {
      if (deletedRooms.has(code)) {
        return res.status(410).json(deletedErrorPayload(code));
      }
      const failStatus = recordIpFailure('code-join', ip);
      if (failStatus.blocked) return sendIpBlocked(res, failStatus);
      return res.status(404).json({ error: 'Salon introuvable.' });
    }
    if (isRoomExpired(code)) {
      expireRoom(code);
      return res.status(410).json(deletedErrorPayload(code));
    }
    const maxP = normalizeMaxPlayers(current.maxPlayers, 2);
    const memberCount = Array.isArray(current.players) ? current.players.length : 0;
    if (memberCount >= maxP) {
      return res.status(409).json({
        status: 'full',
        error: maxP > 2 ? `Ce groupe est déjà complet (${maxP}/${maxP}).` : 'Ce duo est déjà complet.',
      });
    }
    const auth = roomAuth.get(code);
    if (!auth?.joinHash || !auth?.codeWrap) {
      return res.status(403).json({ error: 'Lien secret complet requis pour ce salon.' });
    }
    clearIpFailures('code-join', ip);
    return res.json({ ok: true, codeWrap: auth.codeWrap });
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
    const codeWrap = joinHash ? sanitizeCodeWrap(req.body?.codeWrap) : null;
    roomAuth.set(code, {
      members: { [creds.pid]: sha256Hex(creds.secret) },
      joinHash,
      ...(codeWrap ? { codeWrap } : {}),
      ttlDays: DEFAULT_ROOM_TTL_DAYS,
      lastActiveAt: Date.now(),
    });
    rooms.set(code, state);
    persistAuthAsync();
    persistRoomsAsync(code);
    persistDeleted();
    touchVisitor(req, req.duovaGeo, { pid: creds.pid, name: state.players[0]?.name || '', roomCode: code });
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
      touchRoomActivity(code, { save: false, async: true });
      if ((state.rev || 0) > (existing.rev || 0)) {
        rooms.set(code, state);
        persistRoomsAsync(code);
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
    persistAuthAsync();
    persistRoomsAsync(code);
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

    const maxP = normalizeMaxPlayers(current.maxPlayers, 2);
    state.maxPlayers = Math.max(state.players.length, maxP);

    if (!isMember) {
      const canJoin = isJoinAuthorized(code, current, creds);
      const addingSelfOnly =
        current.players.length < maxP &&
        state.players.length === current.players.length + 1 &&
        state.players.some((p) => p.id === creds.pid) &&
        !current.players.some((p) => p.id === creds.pid);
      if (!canJoin || !addingSelfOnly) {
        return res.status(403).json({ error: maxP > 2 ? 'Accès non autorisé à ce groupe.' : 'Accès non autorisé à ce duo.' });
      }
      if ((current.rev || 0) !== rev) {
        return res.status(409).json({ conflict: true, rev: current.rev || 0, state: current });
      }
      const nextMembers = { ...(auth?.members || {}) };
      nextMembers[creds.pid] = sha256Hex(creds.secret);
      const isNowFull = state.players.length >= maxP;
      const nextJoinHash = isNowFull
        ? null
        : (auth?.joinHash || (creds.joinToken && creds.joinToken.length >= 16 ? sha256Hex(creds.joinToken) : null));
      const nextCodeWrap = isNowFull ? null : (auth?.codeWrap || null);
      roomAuth.set(code, {
        members: nextMembers,
        joinHash: nextJoinHash,
        ...(nextCodeWrap ? { codeWrap: nextCodeWrap } : {}),
        ttlDays: normalizeTtlDays(auth?.ttlDays),
        lastActiveAt: Date.now(),
      });
      persistAuthAsync();
    } else {
      if ((current.rev || 0) !== rev) {
        return res.status(409).json({ conflict: true, rev: current.rev || 0, state: current });
      }
      if (state.players.length > current.players.length) {
        return res.status(403).json({ error: 'Seul le membre invité peut s’ajouter lui-même.' });
      }
      touchRoomActivity(code, { save: false, async: true });
    }

    rooms.set(code, state);
    const expiration = getRoomExpiration(code);
    broadcast(code, { type: 'state', state }, creds.pid);
    notifyPush(code, current, state).catch(() => {});
    persistRoomsAsync(code);
    const callerPlayer = state.players.find((p) => p.id === creds.pid);
    touchVisitor(req, req.duovaGeo, { pid: creds.pid, name: callerPlayer?.name || '', roomCode: code });
    if (!isMember) {
      recordServerEvent('room', 'room_join', { roomCode: code, pid: creds.pid });
    }
    return res.json({ ok: true, rev: state.rev, expiration });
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
    lastSeenState.delete(code);
    pushSubs.delete(code);
    fcmSubs.delete(code);
    lastTouchSave.delete(code);
    deletedRooms.set(code, { ts: Date.now(), reason: 'deleted' });
    persistRooms(code);
    purgeRoomMessages(code);
    persistAuth();
    persistPush();
    persistFcm();
    persistDeleted();
    broadcast(code, { type: 'deleted', reason: 'deleted' });
    recordServerEvent('room', 'room_delete', { roomCode: code, pid: creds.pid });
    return res.json({ ok: true });
  });

  app.delete('/api/account', rateLimit('acct-del', 10, 60000), (req, res) => {
    const creds = readCallerCreds(req);
    if (!creds.pid || !isValidSecret(creds.secret)) {
      return res.status(401).json({ error: 'Identifiants requis.' });
    }
    const secretHash = sha256Hex(creds.secret);
    const transferCode = String(req.body?.transferCode || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6);
    const transferAuth = String(req.body?.transferAuth || '').trim();
    const destroyDuos = req.body?.destroyAllRooms !== false;

    let deletedCount = 0;
    let leftCount = 0;
    let dirtyRooms = false;
    let dirtyAuth = false;
    let dirtyPush = false;
    let dirtyFcm = false;
    let dirtyDeleted = false;
    let dirtyProfiles = false;

    for (const [code, current] of [...rooms.entries()]) {
      const auth = roomAuth.get(code);
      const expected = auth?.members?.[creds.pid];
      if (!expected || !safeEqualHex(secretHash, expected)) continue;

      const pm = pushSubs.get(code);
      if (pm && pm[creds.pid]) {
        delete pm[creds.pid];
        dirtyPush = true;
      }
      const fm = fcmSubs.get(code);
      if (fm && fm[creds.pid]) {
        delete fm[creds.pid];
        dirtyFcm = true;
      }
      const pres = presenceState.get(code);
      if (pres && pres[creds.pid]) {
        delete pres[creds.pid];
      }

      const isGrp = normalizeMaxPlayers(current.maxPlayers, 2) > 2;
      const remainingPlayers = Array.isArray(current.players)
        ? current.players.filter((p) => p && p.id !== creds.pid)
        : [];

      if (remainingPlayers.length === 0 || (!isGrp && destroyDuos)) {
        rooms.delete(code);
        roomAuth.delete(code);
        presenceState.delete(code);
        pushSubs.delete(code);
        fcmSubs.delete(code);
        lastTouchSave.delete(code);
        deletedRooms.set(code, { ts: Date.now(), reason: 'deleted' });
        dirtyRoomCodes.add(code);
        broadcast(code, { type: 'deleted', reason: 'deleted' });
        dirtyRooms = dirtyAuth = dirtyPush = dirtyFcm = dirtyDeleted = true;
        deletedCount++;
      } else {
        current.players = remainingPlayers;
        if (current.profiles && typeof current.profiles === 'object') delete current.profiles[creds.pid];
        if (current.limits && typeof current.limits === 'object') delete current.limits[creds.pid];
        if (current.piquantConsent && typeof current.piquantConsent === 'object') delete current.piquantConsent[creds.pid];
        if (auth?.members) {
          delete auth.members[creds.pid];
          dirtyAuth = true;
        }
        current.rev = (Number(current.rev) || 0) + 1;
        rooms.set(code, current);
        dirtyRoomCodes.add(code);
        broadcast(code, { type: 'state', rev: current.rev });
        dirtyRooms = true;
        leftCount++;
      }
    }

    for (const [tok, tInfo] of [...sseTickets.entries()]) {
      if (tInfo && tInfo.pid === creds.pid) sseTickets.delete(tok);
    }

    if (/^[A-Z0-9]{6}$/.test(transferCode) && transferAuth) {
      const entry = profiles.get(transferCode);
      if (entry && entry.auth && safeEqualHex(sha256Hex(transferAuth), entry.auth)) {
        profiles.delete(transferCode);
        dirtyProfiles = true;
      }
    }

    if (dirtyRooms) persistRooms();
    if (dirtyAuth) persistAuth();
    if (dirtyPush) persistPush();
    if (dirtyFcm) persistFcm();
    if (dirtyDeleted) persistDeleted();
    if (dirtyProfiles) persistProfiles();

    recordServerEvent('auth', 'account_delete', { pid: creds.pid, deletedCount, leftCount });
    return res.json({ ok: true, deletedCount, leftCount });
  });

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
    recordLastSeen(code, pid, ts);
    let roomPres = presenceState.get(code);
    if (!roomPres) {
      roomPres = {};
      presenceState.set(code, roomPres);
    }
    if (safeStatus === 'pulse') {
      touchRoomActivity(code, { save: false });
      roomPres[pid] = { status: roomPres[pid]?.status && roomPres[pid].status !== 'offline' ? roomPres[pid].status : 'online', ts };
      broadcast(code, { type: 'pulse', pid, ts });
      return res.json({ ok: true, presence: getFreshPresence(code), lastSeen: getLastSeenMap(code) });
    }
    if (safeStatus === 'offline') {
      delete roomPres[pid];
    } else {
      touchRoomActivity(code, { save: false });
      roomPres[pid] = { status: safeStatus, ts };
    }
    broadcast(code, { type: 'presence', pid, status: safeStatus, ts, lastSeen: ts });
    return res.json({ ok: true, presence: getFreshPresence(code), lastSeen: getLastSeenMap(code) });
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
    res.write('retry: 30000\nevent: ping\ndata: {}\n\n');

    if (entry.pid) recordLastSeen(code, entry.pid, Date.now());
    const freshSnap = getFreshPresence(code);
    const lastSeenSnap = getLastSeenMap(code);
    res.write(`data: ${JSON.stringify({ type: 'presence_snapshot', map: freshSnap, lastSeen: lastSeenSnap })}\n\n`);

    let subs = listeners.get(code);
    if (!subs) {
      subs = new Set();
      listeners.set(code, subs);
    }
    res._duovaPid = entry.pid || '';
    res._duovaIp = getClientIp(req);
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

  const lastCallPushAt = new Map();
  let rtcConfigCache = { at: 0, iceServers: null };

  function countOtherActiveSockets(code, excludePid) {
    const pids = new Set();
    const sseSubs = listeners.get(code);
    if (sseSubs) {
      for (const res of sseSubs) {
        if (res && !res.writableEnded && !res.destroyed && res._duovaPid && res._duovaPid !== excludePid) {
          pids.add(res._duovaPid);
        }
      }
    }
    const wsSubs = wsListeners.get(code);
    if (wsSubs) {
      for (const ws of wsSubs) {
        if (ws && ws.readyState === 1 && ws._duovaPid && ws._duovaPid !== excludePid) {
          pids.add(ws._duovaPid);
        }
      }
    }
    return pids.size;
  }

  async function notifyCallPush(code, roomState, callerPid) {
    const now = Date.now();
    const prev = lastCallPushAt.get(code) || 0;
    if (now - prev < 12000) return;
    lastCallPushAt.set(code, now);

    const caller = (roomState?.players || []).find((p) => p && p.id === callerPid);
    const callerTitle = caller?.name || 'DUOVA';
    const normalPayload = JSON.stringify({
      title: callerTitle,
      body: 'Appel vocal entrant · Touche pour répondre',
      url: `/?join=${code}`,
      tag: `duova-call-${code}`,
      room: code,
      kind: 'call',
      discreet: false,
    });
    const discreetPayload = JSON.stringify({
      title: 'DUOVA',
      body: 'Appel vocal entrant',
      url: `/?join=${code}`,
      tag: `duova-call-${code}`,
      room: code,
      kind: 'call',
      discreet: true,
    });

    const roomMap = vapidKeys ? pushSubs.get(code) : null;
    if (roomMap) {
      const deliveries = [];
      for (const [pid, list] of Object.entries(roomMap)) {
        if (pid === callerPid || !Array.isArray(list)) continue;
        for (const item of list) {
          const targetSub = item?.sub || item;
          if (!targetSub?.endpoint || !isSafePushUrl(targetSub.endpoint)) continue;
          deliveries.push({ pid, targetSub, payload: item?.discreet ? discreetPayload : normalPayload });
        }
      }
      if (deliveries.length) {
        const results = await Promise.allSettled(
          deliveries.map((d) => webpush.sendNotification(d.targetSub, d.payload, PUSH_OPTIONS))
        );
        let changed = false;
        const dead = new Set();
        results.forEach((r, idx) => {
          if (r.status === 'fulfilled') pushStats.sent += 1;
          else if (r.reason && (r.reason.statusCode === 404 || r.reason.statusCode === 410)) {
            pushStats.expiredCleaned += 1;
            dead.add(`${deliveries[idx].pid}|${deliveries[idx].targetSub.endpoint}`);
            changed = true;
          } else pushStats.failed += 1;
        });
        if (changed && dead.size) {
          for (const [pid, list] of Object.entries(roomMap)) {
            if (!Array.isArray(list)) continue;
            roomMap[pid] = list.filter((item) => !dead.has(`${pid}|${(item?.sub || item)?.endpoint || ''}`));
          }
          persistPushAsync();
        }
      }
    }

    const fcmMap = fcmReady ? fcmSubs.get(code) : null;
    if (fcmMap) {
      const fcmDeliveries = [];
      for (const [pid, list] of Object.entries(fcmMap)) {
        if (pid === callerPid || !Array.isArray(list)) continue;
        for (const item of list) {
          if (!item?.token) continue;
          fcmDeliveries.push({
            pid,
            token: item.token,
            data: {
              roomCode: code,
              type: 'call',
              title: item.discreet ? 'DUOVA' : callerTitle,
              body: item.discreet ? 'Appel vocal entrant' : 'Appel vocal entrant · Touche pour répondre',
              discreet: item.discreet ? '1' : '0',
              tag: `duova-call-${code}`,
            },
          });
        }
      }
      if (fcmDeliveries.length) {
        try {
          const fcmRes = await sendFcmMessages(fcmDeliveries);
          let fcmChanged = false;
          const deadTokens = new Set();
          fcmRes.forEach((r) => {
            if (r.ok) pushStats.sent += 1;
            else if (r.unregistered) {
              pushStats.expiredCleaned += 1;
              deadTokens.add(`${r.delivery.pid}|${r.delivery.token}`);
              fcmChanged = true;
            } else pushStats.failed += 1;
          });
          if (fcmChanged && deadTokens.size) {
            for (const [pid, list] of Object.entries(fcmMap)) {
              if (!Array.isArray(list)) continue;
              fcmMap[pid] = list.filter((item) => !deadTokens.has(`${pid}|${item?.token || ''}`));
            }
            persistFcmAsync();
          }
        } catch {
          pushStats.failed += fcmDeliveries.length;
        }
      }
    }
  }

  async function resolveRtcIceServers() {
    const base = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ];
    const now = Date.now();
    if (rtcConfigCache.iceServers && now - rtcConfigCache.at < 30 * 60 * 1000) {
      return rtcConfigCache.iceServers;
    }
    const list = [...base];
    const rawTurn = String(process.env.TURN_URLS || process.env.TURN_URL || '').trim();
    if (rawTurn) {
      const urls = rawTurn.split(',').map((u) => u.trim()).filter((u) => /^turns?:/i.test(u));
      if (urls.length) {
        const entry = { urls };
        if (process.env.TURN_USERNAME) entry.username = String(process.env.TURN_USERNAME);
        if (process.env.TURN_CREDENTIAL) entry.credential = String(process.env.TURN_CREDENTIAL);
        list.push(entry);
      }
    }
    const meteredApp = String(process.env.METERED_APP_NAME || '').trim().replace(/[^a-zA-Z0-9-]/g, '');
    const meteredKey = String(process.env.METERED_API_KEY || '').trim();
    if (meteredApp && meteredKey) {
      try {
        const ctrl = new AbortController();
        const tmo = setTimeout(() => ctrl.abort(), 3500);
        const r = await fetch(
          `https://${meteredApp}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredKey)}`,
          { signal: ctrl.signal }
        );
        clearTimeout(tmo);
        if (r.ok) {
          const data = await r.json();
          if (Array.isArray(data)) {
            for (const s of data) {
              if (s && s.urls) list.push(s);
            }
          }
        }
      } catch {}
    }
    rtcConfigCache = { at: now, iceServers: list };
    return list;
  }

  app.get('/api/rtc-config', rateLimit('rtc-cfg', 60, 60000), async (_req, res) => {
    const iceServers = await resolveRtcIceServers();
    const hasTurn = iceServers.some((s) => {
      const u = Array.isArray(s?.urls) ? s.urls : [s?.urls || ''];
      return u.some((x) => /^turns?:/i.test(String(x)));
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ iceServers, hasTurn });
  });

  app.post('/api/rooms/:code/signal', rateLimit('signal', 240, 60000), (req, res) => {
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
    const kind = String(req.body?.kind || '').trim();
    if (!['call', 'watch', 'react'].includes(kind)) {
      return res.status(400).json({ error: 'Type de signal invalide.' });
    }
    const env = req.body?.env;
    if (
      !env ||
      typeof env !== 'object' ||
      env.v !== 1 ||
      typeof env.iv !== 'string' ||
      env.iv.length < 12 ||
      env.iv.length > 64 ||
      !B64_RE.test(env.iv) ||
      typeof env.ct !== 'string' ||
      env.ct.length < 8 ||
      env.ct.length > 32768 ||
      !B64_RE.test(env.ct)
    ) {
      return res.status(400).json({ error: 'Signal chiffré invalide.' });
    }
    const rawSid = String(req.body?.sid || '').trim();
    const sid = /^[a-zA-Z0-9_-]{4,64}$/.test(rawSid) ? rawSid : '';
    const fromPid = String(creds.pid || '').slice(0, 64);
    const delivered = countOtherActiveSockets(code, fromPid);
    broadcast(code, {
      type: 'signal',
      kind,
      from: fromPid,
      env: { v: 1, iv: env.iv, ct: env.ct },
      ts: Date.now(),
      ...(sid ? { sid } : {}),
    });
    if (kind === 'call' && req.body?.notify === 'call') {
      notifyCallPush(code, current, fromPid).catch(() => {});
    }
    return res.status(200).json({ ok: true, delivered });
  });

  // ── Médias Watch Party chiffrés E2EE (vidéo/audio choisis sur le téléphone) ──
  const WP_DIR = path.join(BLOBS_DIR, 'wp');
  const WP_MAX_BYTES = 40 * 1024 * 1024;
  const WP_CHUNKED_MAX_BYTES = 120 * 1024 * 1024;
  const WP_CHUNK_MAX_BYTES = 8 * 1024 * 1024;
  const WP_MAX_CHUNKS = 32;
  const WP_TTL_MS = 2 * 60 * 60 * 1000;
  const WP_ID_RE = /^[a-f0-9]{24}$/;
  const WP_MIMES = new Set([
    'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp',
    'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/aac',
  ]);
  const wpRoomFiles = new Map(); // code -> { id, mime, ts, chunked?, chunks? }
  const wpPendingUploads = new Map(); // id -> { code, mime, totalChunks, received: Set, totalBytes, ts }
  const wpMetaCache = new Map(); // key -> { data, exp }
  const wpEnsureDir = () => { try { fs.mkdirSync(WP_DIR, { recursive: true }); } catch {} };
  const wpFilePath = (id) => {
    const p = path.resolve(WP_DIR, `${id}.enc`);
    return p.startsWith(path.resolve(WP_DIR) + path.sep) ? p : null;
  };
  const wpUnlink = (id) => {
    if (!WP_ID_RE.test(id)) return;
    const fp = wpFilePath(id);
    if (fp) { try { fs.unlinkSync(fp); } catch {} }
  };
  const wpPruneExpired = () => {
    const now = Date.now();
    for (const [c, meta] of wpRoomFiles.entries()) {
      if (now - meta.ts > WP_TTL_MS) {
        wpUnlink(meta.id);
        wpRoomFiles.delete(c);
      }
    }
    for (const [uid, p] of wpPendingUploads.entries()) {
      if (now - p.ts > 30 * 60 * 1000) wpPendingUploads.delete(uid);
    }
    try {
      wpEnsureDir();
      for (const f of fs.readdirSync(WP_DIR)) {
        if (!f.endsWith('.enc') && !f.endsWith('.part')) continue;
        const fp = path.join(WP_DIR, f);
        try {
          if (now - fs.statSync(fp).mtimeMs > WP_TTL_MS) fs.unlinkSync(fp);
        } catch {}
      }
    } catch {}
  };
  setInterval(wpPruneExpired, 30 * 60 * 1000).unref?.();

  app.post('/api/rooms/:code/watch-media', rateLimit('wp-upload', 20, 60000), (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code)) return res.status(400).json({ error: 'Code invalide.' });
    const current = rooms.get(code);
    if (!current) {
      if (deletedRooms.has(code)) return res.status(410).json(deletedErrorPayload(code));
      return res.status(404).json({ error: 'Duo introuvable.' });
    }
    if (isRoomExpired(code)) {
      expireRoom(code);
      return res.status(410).json(deletedErrorPayload(code));
    }
    const creds = readCallerCreds(req);
    if (!isMemberAuthorized(code, current, creds)) return res.status(403).json({ error: 'Accès refusé.' });

    const mime = String(req.get('x-duova-mime') || '').split(';')[0].trim().toLowerCase();
    if (!WP_MIMES.has(mime)) return res.status(400).json({ error: 'Format vidéo/audio non pris en charge.' });

    wpEnsureDir();
    wpPruneExpired();
    const id = crypto.randomBytes(12).toString('hex');
    const fp = wpFilePath(id);
    if (!fp) return res.status(500).json({ error: 'Erreur de stockage.' });

    let total = 0;
    let aborted = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (aborted) return;
      total += chunk.length;
      if (total > WP_MAX_BYTES) {
        aborted = true;
        chunks.length = 0;
        res.status(413).json({ error: 'Vidéo trop volumineuse (max 40 Mo).' });
        try { req.destroy(); } catch {}
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      if (total < 32) return res.status(400).json({ error: 'Fichier chiffré invalide.' });
      try {
        const prev = wpRoomFiles.get(code);
        if (prev && prev.id !== id) wpUnlink(prev.id);
        fs.writeFileSync(fp, Buffer.concat(chunks, total));
        wpRoomFiles.set(code, { id, mime, ts: Date.now() });
        return res.status(201).json({ id, size: total, mime });
      } catch {
        wpUnlink(id);
        return res.status(500).json({ error: 'Impossible de sauvegarder la vidéo.' });
      }
    });
    req.on('error', () => { aborted = true; chunks.length = 0; });
  });

  app.get('/api/rooms/:code/watch-media/:id', rateLimit('wp-download', 60, 60000), (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    const id = String(req.params.id || '').toLowerCase();
    if (!/^[A-Z0-9]{5}$/.test(code) || !WP_ID_RE.test(id)) return res.status(400).json({ error: 'Requête invalide.' });
    const current = rooms.get(code);
    if (!current) return res.status(404).json({ error: 'Duo introuvable.' });
    const creds = readCallerCreds(req);
    if (!isMemberAuthorized(code, current, creds)) return res.status(403).json({ error: 'Accès refusé.' });
    const meta = wpRoomFiles.get(code);
    if (!meta || meta.id !== id) return res.status(404).json({ error: 'Média expiré ou introuvable.' });
    const fp = wpFilePath(id);
    if (!fp || !fs.existsSync(fp)) return res.status(404).json({ error: 'Média expiré.' });
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Duova-Mime', meta.mime);
    if (meta.chunked) {
      res.setHeader('X-Duova-Chunked', '1');
      res.setHeader('X-Duova-Chunks', String(meta.chunks || 0));
    }
    return fs.createReadStream(fp).pipe(res);
  });

  // Upload chiffré par morceaux (jusqu'à 120 Mo sans saturation RAM)
  app.post('/api/rooms/:code/watch-media/init', rateLimit('wp-upload-init', 20, 60000), (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code)) return res.status(400).json({ error: 'Code invalide.' });
    const current = rooms.get(code);
    if (!current) {
      if (deletedRooms.has(code)) return res.status(410).json(deletedErrorPayload(code));
      return res.status(404).json({ error: 'Duo introuvable.' });
    }
    if (isRoomExpired(code)) {
      expireRoom(code);
      return res.status(410).json(deletedErrorPayload(code));
    }
    const creds = readCallerCreds(req);
    if (!isMemberAuthorized(code, current, creds)) return res.status(403).json({ error: 'Accès refusé.' });
    const mime = String(req.body?.mime || '').split(';')[0].trim().toLowerCase();
    const totalChunks = Math.floor(Number(req.body?.totalChunks) || 0);
    const totalSize = Math.floor(Number(req.body?.totalSize) || 0);
    if (!WP_MIMES.has(mime)) return res.status(400).json({ error: 'Format vidéo/audio non pris en charge.' });
    if (totalChunks < 1 || totalChunks > WP_MAX_CHUNKS) return res.status(400).json({ error: 'Nombre de morceaux invalide.' });
    if (totalSize < 1 || totalSize > WP_CHUNKED_MAX_BYTES) return res.status(413).json({ error: 'Vidéo trop volumineuse (max 120 Mo).' });
    wpEnsureDir();
    wpPruneExpired();
    const id = crypto.randomBytes(12).toString('hex');
    wpPendingUploads.set(id, { code, mime, totalChunks, chunks: new Array(totalChunks).fill(null), totalBytes: 0, ts: Date.now() });
    return res.status(201).json({ id, maxBytes: WP_CHUNKED_MAX_BYTES, chunkMax: WP_CHUNK_MAX_BYTES });
  });

  app.put('/api/rooms/:code/watch-media/:id/chunk/:idx', rateLimit('wp-upload-chunk', 120, 60000), (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    const id = String(req.params.id || '').toLowerCase();
    const idx = Math.floor(Number(req.params.idx));
    if (!/^[A-Z0-9]{5}$/.test(code) || !WP_ID_RE.test(id) || !Number.isInteger(idx) || idx < 0 || idx >= WP_MAX_CHUNKS) {
      return res.status(400).json({ error: 'Requête invalide.' });
    }
    const current = rooms.get(code);
    if (!current) return res.status(404).json({ error: 'Duo introuvable.' });
    const creds = readCallerCreds(req);
    if (!isMemberAuthorized(code, current, creds)) return res.status(403).json({ error: 'Accès refusé.' });
    const pending = wpPendingUploads.get(id);
    if (!pending || pending.code !== code || idx >= pending.totalChunks) {
      return res.status(404).json({ error: 'Envoi introuvable ou expiré.' });
    }
    let size = 0;
    let aborted = false;
    const bufs = [];
    req.on('data', (c) => {
      if (aborted) return;
      size += c.length;
      if (size > WP_CHUNK_MAX_BYTES || pending.totalBytes + size > WP_CHUNKED_MAX_BYTES + 1024 * 1024) {
        aborted = true;
        bufs.length = 0;
        res.status(413).json({ error: 'Morceau trop volumineux.' });
        try { req.destroy(); } catch {}
        return;
      }
      bufs.push(c);
    });
    req.on('end', () => {
      if (aborted) return;
      if (size < 16) return res.status(400).json({ error: 'Morceau chiffré invalide.' });
      try {
        const partPath = path.resolve(WP_DIR, `${id}.${idx}.part`);
        if (!partPath.startsWith(path.resolve(WP_DIR) + path.sep)) return res.status(500).json({ error: 'Chemin invalide.' });
        fs.writeFileSync(partPath, Buffer.concat(bufs, size));
        const prevSz = pending.chunks[idx] || 0;
        pending.chunks[idx] = size;
        pending.totalBytes += (size - prevSz);
        pending.ts = Date.now();
        return res.status(200).json({ ok: true, idx, size });
      } catch {
        return res.status(500).json({ error: 'Erreur d’écriture du morceau.' });
      }
    });
    req.on('error', () => { aborted = true; bufs.length = 0; });
  });

  app.post('/api/rooms/:code/watch-media/:id/complete', rateLimit('wp-upload-done', 20, 60000), (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    const id = String(req.params.id || '').toLowerCase();
    if (!/^[A-Z0-9]{5}$/.test(code) || !WP_ID_RE.test(id)) return res.status(400).json({ error: 'Requête invalide.' });
    const current = rooms.get(code);
    if (!current) return res.status(404).json({ error: 'Duo introuvable.' });
    const creds = readCallerCreds(req);
    if (!isMemberAuthorized(code, current, creds)) return res.status(403).json({ error: 'Accès refusé.' });
    const pending = wpPendingUploads.get(id);
    if (!pending || pending.code !== code) return res.status(404).json({ error: 'Envoi introuvable.' });
    for (let i = 0; i < pending.totalChunks; i += 1) {
      if (!pending.chunks[i]) return res.status(400).json({ error: `Morceau ${i + 1} manquant.` });
    }
    const fp = wpFilePath(id);
    if (!fp) return res.status(500).json({ error: 'Erreur de stockage.' });
    const partPaths = [];
    try {
      const prev = wpRoomFiles.get(code);
      if (prev && prev.id !== id) wpUnlink(prev.id);
      const fd = fs.openSync(fp, 'w');
      let totalWritten = 0;
      const lenBuf = Buffer.allocUnsafe(4);
      try {
        for (let i = 0; i < pending.totalChunks; i += 1) {
          const pp = path.resolve(WP_DIR, `${id}.${i}.part`);
          partPaths.push(pp);
          const data = fs.readFileSync(pp);
          lenBuf.writeUInt32BE(data.length, 0);
          fs.writeSync(fd, lenBuf);
          fs.writeSync(fd, data);
          totalWritten += 4 + data.length;
        }
      } finally {
        fs.closeSync(fd);
      }
      for (const pp of partPaths) { try { fs.unlinkSync(pp); } catch {} }
      wpPendingUploads.delete(id);
      wpRoomFiles.set(code, { id, mime: pending.mime, ts: Date.now(), chunked: true, chunks: pending.totalChunks });
      return res.status(201).json({ id, size: totalWritten, mime: pending.mime, chunked: true, chunks: pending.totalChunks });
    } catch {
      for (const pp of partPaths) { try { fs.unlinkSync(pp); } catch {} }
      wpPendingUploads.delete(id);
      wpUnlink(id);
      return res.status(500).json({ error: 'Impossible d’assembler la vidéo.' });
    }
  });

  // Métadonnées sûres (titre + miniature) via oEmbed sans SSRF
  app.get('/api/watch/meta', rateLimit('wp-meta', 45, 60000), async (req, res) => {
    const provider = String(req.query?.provider || '').toLowerCase();
    const id = String(req.query?.id || '').trim();
    let cacheKey = '';
    let oembedUrl = '';
    let fallbackThumb = '';
    if (provider === 'youtube' && /^[A-Za-z0-9_-]{11}$/.test(id)) {
      cacheKey = `yt:${id}`;
      oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`;
      fallbackThumb = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    } else if (provider === 'vimeo' && /^\d{5,12}$/.test(id)) {
      cacheKey = `vm:${id}`;
      oembedUrl = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(`https://vimeo.com/${id}`)}`;
    } else if (provider === 'dailymotion' && /^[A-Za-z0-9]{5,12}$/.test(id)) {
      cacheKey = `dm:${id}`;
      oembedUrl = `https://www.dailymotion.com/services/oembed?url=${encodeURIComponent(`https://www.dailymotion.com/video/${id}`)}&format=json`;
    } else {
      return res.status(400).json({ error: 'Source non prise en charge.' });
    }
    const cached = wpMetaCache.get(cacheKey);
    if (cached && Date.now() < cached.exp) return res.json(cached.data);
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3500);
      const r = await fetch(oembedUrl, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
      clearTimeout(timer);
      if (!r.ok) return res.json({ title: '', thumb: fallbackThumb });
      const j = await r.json();
      const title = String(j?.title || '').trim().slice(0, 64);
      const rawThumb = String(j?.thumbnail_url || '').trim();
      const safeThumb = /^https:\/\/(i\.ytimg\.com|i\.vimeocdn\.com|[a-z0-9-]+\.dmcdn\.net|static-cdn\.jtvnw\.net)\//i.test(rawThumb)
        ? rawThumb
        : fallbackThumb;
      const out = { title, thumb: safeThumb };
      if (wpMetaCache.size > 400) {
        const firstKey = wpMetaCache.keys().next().value;
        if (firstKey) wpMetaCache.delete(firstKey);
      }
      wpMetaCache.set(cacheKey, { data: out, exp: Date.now() + 2 * 60 * 60 * 1000 });
      return res.json(out);
    } catch {
      return res.json({ title: '', thumb: fallbackThumb });
    }
  });

  app.delete('/api/rooms/:code/watch-media/:id', rateLimit('wp-del', 40, 60000), (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    const id = String(req.params.id || '').toLowerCase();
    if (!/^[A-Z0-9]{5}$/.test(code) || !WP_ID_RE.test(id)) return res.status(400).json({ error: 'Requête invalide.' });
    const current = rooms.get(code);
    if (!current) return res.status(404).json({ error: 'Duo introuvable.' });
    const creds = readCallerCreds(req);
    if (!isMemberAuthorized(code, current, creds)) return res.status(403).json({ error: 'Accès refusé.' });
    const meta = wpRoomFiles.get(code);
    if (meta && meta.id === id) {
      wpUnlink(id);
      wpRoomFiles.delete(code);
    }
    return res.status(200).json({ ok: true });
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
    const expired = !entry || Date.now() - (entry.ts || 0) > DAY_MS || !entry.blob;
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
    touchVisitorFromTelemetry(req, req.body).catch(() => {});
    const result = ingestClientTelemetry(req.body);
    return res.status(202).json({ ok: true, ...result });
  });

  registerMessageRoutes(app, {
    rooms,
    deletedRooms,
    isRoomExpired,
    expireRoom,
    isMemberAuthorized,
    touchRoomActivity,
    recordLastSeen,
    broadcast,
    notifyDeltaPush,
  });
}

function normalizeWsHost(rawHost, proto) {
  let h = String(rawHost || '').trim().toLowerCase();
  if (!h) return '';
  if (h.startsWith('"') && h.endsWith('"')) h = h.slice(1, -1).trim();
  const p = String(proto || '').split(',')[0].trim().toLowerCase();
  if ((p === 'https' || p === 'wss') && h.endsWith(':443')) h = h.slice(0, -4);
  else if ((p === 'http' || p === 'ws') && h.endsWith(':80')) h = h.slice(0, -3);
  return h;
}

function isWsSameOrigin(req) {
  const origin = req.headers?.origin;
  if (!origin) return true;
  try {
    const originUrl = new URL(String(origin));
    const originProto = originUrl.protocol.replace(/:$/, '').toLowerCase();
    const originHost = normalizeWsHost(originUrl.host, originProto);
    const reqProto = String(req.headers?.['x-forwarded-proto'] || originProto).split(',')[0].trim().toLowerCase();
    const fwdHost = /host="?([^";,\s]+)/i.exec(String(req.headers?.forwarded || ''))?.[1] || '';
    const xFwdHost = String(req.headers?.['x-forwarded-host'] || '').split(',')[0].trim();
    const directHost = String(req.headers?.host || '').split(',')[0].trim();
    const candidates = [xFwdHost, fwdHost, directHost]
      .map((h) => normalizeWsHost(h, reqProto))
      .filter(Boolean);
    if (candidates.includes(originHost)) return true;
    const originHostname = originUrl.hostname.toLowerCase();
    const normXFwd = normalizeWsHost(xFwdHost, reqProto);
    if (normXFwd && !normXFwd.includes(':') && originHostname === normXFwd && (!reqProto || originProto === reqProto)) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function denyWsUpgrade(socket, statusLine) {
  try {
    socket.write(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\n\r\n`);
  } catch {}
  try { socket.destroy(); } catch {}
}

export function attachWebSocketServer(httpServer) {
  if (!httpServer) return null;
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 128 * 1024,
    perMessageDeflate: false,
  });

  httpServer.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url || '/', `http://${req.headers?.host || 'localhost'}`);
    } catch {
      return denyWsUpgrade(socket, '400 Bad Request');
    }
    if (url.pathname !== '/api/ws') {
      return denyWsUpgrade(socket, '404 Not Found');
    }
    if (!isWsSameOrigin(req)) {
      return denyWsUpgrade(socket, '403 Forbidden');
    }
    const code = String(url.searchParams.get('code') || '').toUpperCase();
    const ticket = String(url.searchParams.get('t') || '');
    if (!ROOM_CODE_RE.test(code) || !ticket) {
      return denyWsUpgrade(socket, '401 Unauthorized');
    }
    const entry = sseTickets.get(ticket);
    sseTickets.delete(ticket);
    if (!entry || entry.code !== code || Date.now() >= entry.exp) {
      return denyWsUpgrade(socket, '401 Unauthorized');
    }
    const state = rooms.get(code);
    if (!state) {
      return denyWsUpgrade(socket, deletedRooms.has(code) ? '410 Gone' : '404 Not Found');
    }
    if (isRoomExpired(code)) {
      expireRoom(code);
      return denyWsUpgrade(socket, '410 Gone');
    }
    const ip = getClientIp(req);
    const pid = String(entry.pid || '');
    if (!isIpWhitelisted(ip) && (findMatchingIpBan(ip) || (pid && securityState.bannedUsers?.[pid]))) {
      return denyWsUpgrade(socket, '403 Forbidden');
    }
    const isCurrentMember = (state.players || []).some((p) => p.id === pid);
    if (!isCurrentMember) {
      return denyWsUpgrade(socket, '403 Forbidden');
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      ws._duovaCode = code;
      ws._duovaPid = pid;
      ws._duovaIp = ip;
      ws._isAlive = true;
      ws._sendTimes = [];
      wss.emit('connection', ws, req);
    });
  });

  const allowWsAction = (ws, maxCount, windowMs) => {
    const now = Date.now();
    const arr = ws._sendTimes || (ws._sendTimes = []);
    while (arr.length && now - arr[0] > windowMs) arr.shift();
    if (arr.length >= maxCount) return false;
    arr.push(now);
    return true;
  };

  const sendSafe = (ws, obj) => {
    if (ws.readyState !== 1) return;
    try { ws.send(JSON.stringify(obj)); } catch {}
  };

  wss.on('connection', (ws) => {
    const code = ws._duovaCode;
    const pid = ws._duovaPid;

    let subs = wsListeners.get(code);
    if (!subs) {
      subs = new Set();
      wsListeners.set(code, subs);
    }
    subs.add(ws);

    recordLastSeen(code, pid, Date.now());
    sendSafe(ws, { type: 'presence_snapshot', map: getFreshPresence(code), lastSeen: getLastSeenMap(code) });
    sendSafe(ws, { type: 'ws:ready', seq: getRoomMsgSeq(code), readSeq: getRoomReadSeq(code), lastSeen: getLastSeenMap(code) });

    ws.on('pong', () => {
      ws._isAlive = true;
    });

    ws.on('message', (rawBuf) => {
      ws._isAlive = true;
      let msg;
      try {
        msg = JSON.parse(String(rawBuf));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      const type = String(msg.type || '');

      if (type === 'ping') {
        sendSafe(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      if (!rooms.has(code)) {
        if (deletedRooms.has(code)) {
          sendSafe(ws, { type: 'deleted' });
          try { ws.close(4010, 'room_gone'); } catch {}
        } else {
          sendSafe(ws, { type: 'room_missing' });
          try { ws.close(4004, 'room_missing'); } catch {}
        }
        return;
      }
      if (isRoomExpired(code)) {
        expireRoom(code);
        sendSafe(ws, { type: 'deleted', reason: 'expired' });
        try { ws.close(4010, 'room_gone'); } catch {}
        return;
      }

      if (type === 'presence') {
        if (!allowWsAction(ws, 40, 10000)) return;
        const allowed = new Set(['online', 'typing', 'recording', 'offline', 'pulse']);
        const safeStatus = allowed.has(msg.status) ? msg.status : 'online';
        const ts = Date.now();
        recordLastSeen(code, pid, ts);
        let roomPres = presenceState.get(code);
        if (!roomPres) {
          roomPres = {};
          presenceState.set(code, roomPres);
        }
        if (safeStatus === 'pulse') {
          touchRoomActivity(code, { save: false });
          roomPres[pid] = { status: roomPres[pid]?.status && roomPres[pid].status !== 'offline' ? roomPres[pid].status : 'online', ts };
          broadcast(code, { type: 'pulse', pid, ts });
          return;
        }
        if (safeStatus === 'offline') {
          delete roomPres[pid];
        } else {
          touchRoomActivity(code, { save: false });
          roomPres[pid] = { status: safeStatus, ts };
        }
        broadcast(code, { type: 'presence', pid, status: safeStatus, ts, lastSeen: ts });
        return;
      }

      if (type === 'msg:send') {
        if (!allowWsAction(ws, 60, 10000)) {
          sendSafe(ws, { type: 'msg:ack', id: String(msg.id || ''), ok: false, error: 'Trop de messages, patiente un instant.' });
          return;
        }
        const result = appendDeltaMessage({
          code,
          pid,
          id: msg.id,
          ts: Number(msg.ts),
          cipher: msg.cipher,
          mediaIds: msg.mediaIds,
          kind: msg.kind,
        });
        if (result.error) {
          sendSafe(ws, { type: 'msg:ack', id: String(msg.id || ''), ok: false, error: result.error });
          return;
        }
        recordLastSeen(code, pid, Date.now());
        touchRoomActivity(code, { save: false, async: true });
        sendSafe(ws, {
          type: 'msg:ack',
          ok: true,
          id: result.entry.id,
          seq: result.entry.seq,
          ts: result.entry.ts,
          duplicate: Boolean(result.duplicate),
        });
        if (!result.duplicate) {
          broadcast(code, { type: 'msg:new', entry: result.entry }, pid);
          notifyDeltaPush(code, pid, result.entry).catch(() => {});
        }
        return;
      }

      if (type === 'msg:read') {
        if (!allowWsAction(ws, 60, 10000)) return;
        const result = markDeltaRead({ code, pid, seq: msg.seq });
        if (result.ok && result.changed) {
          recordLastSeen(code, pid, Date.now());
          broadcast(code, { type: 'msg:read', pid: result.pid, seq: result.seq }, pid);
        }
        return;
      }

      if (type === 'msg:del') {
        if (!allowWsAction(ws, 30, 10000)) {
          sendSafe(ws, { type: 'msg:del:ack', id: String(msg.id || ''), ok: false, error: 'Trop de requêtes.' });
          return;
        }
        const result = deleteDeltaMessage({ code, pid, id: msg.id });
        if (result.error) {
          sendSafe(ws, { type: 'msg:del:ack', id: String(msg.id || ''), ok: false, error: result.error });
          return;
        }
        sendSafe(ws, {
          type: 'msg:del:ack',
          ok: true,
          id: result.id,
          seq: result.seq,
          duplicate: Boolean(result.duplicate),
        });
        if (!result.duplicate) {
          broadcast(code, { type: 'msg:del', id: result.id, seq: result.seq }, pid);
        }
      }
    });

    const cleanup = () => {
      const set = wsListeners.get(code);
      if (set) {
        set.delete(ws);
        if (set.size === 0) wsListeners.delete(code);
      }
      const hasOtherConn = Boolean(set && [...set].some((other) => other._duovaPid === pid && other.readyState === 1));
      if (!hasOtherConn && rooms.has(code)) {
        const ts = Date.now();
        recordLastSeen(code, pid, ts);
        const roomPres = presenceState.get(code);
        if (roomPres && roomPres[pid]) {
          delete roomPres[pid];
        }
        broadcast(code, { type: 'presence', pid, status: 'offline', ts, lastSeen: ts }, pid);
      }
    };
    ws.on('close', cleanup);
    ws.on('error', cleanup);
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws._isAlive === false) {
        try { ws.terminate(); } catch {}
        continue;
      }
      ws._isAlive = false;
      try { ws.ping(); } catch {}
    }
  }, 20000);
  heartbeat.unref?.();

  wss.on('close', () => clearInterval(heartbeat));
  return wss;
}
