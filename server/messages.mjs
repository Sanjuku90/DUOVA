import fs from 'fs';
import path from 'path';
import {
  DATA_DIR,
  ROOMS_DIR,
  B64_RE,
  ID_RE,
} from './config.mjs';
import { rateLimit, readCallerCreds } from './security.mjs';

export const MEDIA_DIR = path.join(DATA_DIR, 'media');
const ROOM_CODE_RE = /^[A-Z0-9]{5}$/;
const MAX_DELTA_ENTRIES = 5000;
const MAX_DELETED_TOMBSTONES = 2000;
const MAX_MSG_CT_BYTES = 64 * 1024;
const MAX_MEDIA_CT_BYTES = 18 * 1024 * 1024;
const SAFE_MEDIA_MIME_RE = /^(image|video|audio)\/[a-z0-9.+-]{1,40}(?:;[a-z0-9_.=,"' /-]{1,80})*$/i;

// roomCode -> { seq: number, entries: Array, deleted: Array<{id, seq, ts}>, byId: Map<id, entry> }
const msgLogs = new Map();
const logSaveTimers = new Map();
const logWriteInflight = new Map();
const logDirty = new Set();

function ensureDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {}
}

function safeLogPath(code) {
  const c = String(code || '').toUpperCase();
  if (!ROOM_CODE_RE.test(c)) return null;
  const base = path.resolve(ROOMS_DIR);
  const target = path.resolve(base, `${c}-msgs.json`);
  if (!target.startsWith(base + path.sep)) return null;
  return target;
}

function safeRoomMediaDir(code) {
  const c = String(code || '').toUpperCase();
  if (!ROOM_CODE_RE.test(c)) return null;
  const base = path.resolve(MEDIA_DIR);
  const target = path.resolve(base, c);
  if (!target.startsWith(base + path.sep)) return null;
  return target;
}

function safeMediaFilePath(code, mediaId) {
  const dir = safeRoomMediaDir(code);
  const id = String(mediaId || '').trim();
  if (!dir || !ID_RE.test(id)) return null;
  const target = path.resolve(dir, `${id}.json`);
  if (!target.startsWith(dir + path.sep)) return null;
  return target;
}

function loadLog(code) {
  const c = String(code || '').toUpperCase();
  const existing = msgLogs.get(c);
  if (existing) return existing;

  const store = { seq: 0, entries: [], deleted: [], byId: new Map(), readSeq: {}, lastSeen: {} };
  const fp = safeLogPath(c);
  if (fp && fs.existsSync(fp)) {
    try {
      const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
      if (raw && typeof raw === 'object') {
        store.seq = Number.isInteger(raw.seq) && raw.seq >= 0 ? raw.seq : 0;
        if (raw.readSeq && typeof raw.readSeq === 'object' && !Array.isArray(raw.readSeq)) {
          for (const [pid, val] of Object.entries(raw.readSeq)) {
            if (ID_RE.test(pid) && Number.isInteger(val) && val >= 0) {
              store.readSeq[pid] = val;
            }
          }
        }
        if (raw.lastSeen && typeof raw.lastSeen === 'object' && !Array.isArray(raw.lastSeen)) {
          for (const [pid, val] of Object.entries(raw.lastSeen)) {
            const n = Number(val);
            if (ID_RE.test(pid) && Number.isFinite(n) && n > 0) {
              store.lastSeen[pid] = Math.floor(n);
            }
          }
        }
        if (Array.isArray(raw.entries)) {
          for (const e of raw.entries) {
            if (!e || typeof e !== 'object' || !ID_RE.test(String(e.id || ''))) continue;
            store.entries.push(e);
            store.byId.set(e.id, e);
            if (Number.isInteger(e.seq) && e.seq > store.seq) store.seq = e.seq;
            if (e.by && ID_RE.test(String(e.by)) && Number.isFinite(Number(e.ts)) && Number(e.ts) > 0) {
              const t = Math.floor(Number(e.ts));
              if (t > (store.lastSeen[e.by] || 0)) store.lastSeen[e.by] = t;
            }
          }
        }
        if (Array.isArray(raw.deleted)) {
          for (const d of raw.deleted) {
            if (!d || typeof d !== 'object' || !ID_RE.test(String(d.id || ''))) continue;
            store.deleted.push(d);
            if (Number.isInteger(d.seq) && d.seq > store.seq) store.seq = d.seq;
          }
        }
      }
    } catch {
      // Ignore unreadable message log on boot
    }
  }
  msgLogs.set(c, store);
  return store;
}

async function flushLogAsync(code) {
  const c = String(code || '').toUpperCase();
  if (logWriteInflight.has(c)) {
    logDirty.add(c);
    return;
  }
  const fp = safeLogPath(c);
  const store = msgLogs.get(c);
  if (!fp || !store) return;

  const task = (async () => {
    try {
      ensureDir(ROOMS_DIR);
      const payload = JSON.stringify({
        seq: store.seq,
        readSeq: store.readSeq || {},
        lastSeen: store.lastSeen || {},
        entries: store.entries,
        deleted: store.deleted,
      });
      const tmp = `${fp}.${process.pid}.${Date.now()}.async.tmp`;
      await fs.promises.writeFile(tmp, payload, { mode: 0o600 });
      await fs.promises.rename(tmp, fp);
    } catch (err) {
      console.warn(`[messages] Failed to flush log for ${c}:`, err?.message || err);
    }
  })();

  logWriteInflight.set(c, task);
  try {
    await task;
  } finally {
    logWriteInflight.delete(c);
    if (logDirty.delete(c)) {
      scheduleLogSave(c);
    }
  }
}

function scheduleLogSave(code) {
  const c = String(code || '').toUpperCase();
  if (!ROOM_CODE_RE.test(c)) return;
  if (logSaveTimers.has(c)) {
    logDirty.add(c);
    return;
  }
  const t = setTimeout(() => {
    logSaveTimers.delete(c);
    flushLogAsync(c).catch(() => {});
  }, 150);
  t.unref?.();
  logSaveTimers.set(c, t);
}

export function persistMessageLogs() {
  for (const [c, timer] of logSaveTimers.entries()) {
    clearTimeout(timer);
    logSaveTimers.delete(c);
    logDirty.add(c);
  }
  for (const [c, store] of msgLogs.entries()) {
    if (!logDirty.has(c) && !store._dirty) continue;
    const fp = safeLogPath(c);
    if (!fp) continue;
    try {
      ensureDir(ROOMS_DIR);
      const tmp = `${fp}.${process.pid}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify({ seq: store.seq, readSeq: store.readSeq || {}, lastSeen: store.lastSeen || {}, entries: store.entries, deleted: store.deleted }),
        { mode: 0o600 }
      );
      fs.renameSync(tmp, fp);
    } catch (err) {
      console.warn(`[messages] Failed to persist log for ${c}:`, err?.message || err);
    }
    logDirty.delete(c);
    store._dirty = false;
  }
}

export function purgeRoomMessages(code) {
  const c = String(code || '').toUpperCase();
  const t = logSaveTimers.get(c);
  if (t) {
    clearTimeout(t);
    logSaveTimers.delete(c);
  }
  logDirty.delete(c);
  msgLogs.delete(c);
  const fp = safeLogPath(c);
  if (fp) {
    fs.promises.unlink(fp).catch(() => {});
  }
  const mediaDir = safeRoomMediaDir(c);
  if (mediaDir) {
    fs.promises.rm(mediaDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function sanitizeDeltaCipher(cipher) {
  if (!cipher || typeof cipher !== 'object' || Array.isArray(cipher)) return null;
  if (cipher.v !== 1) return null;
  if (typeof cipher.iv !== 'string' || cipher.iv.length < 12 || cipher.iv.length > 64 || !B64_RE.test(cipher.iv)) {
    return null;
  }
  if (typeof cipher.ct !== 'string' || cipher.ct.length < 16 || cipher.ct.length > MAX_MSG_CT_BYTES || !B64_RE.test(cipher.ct)) {
    return null;
  }
  return { v: 1, iv: cipher.iv, ct: cipher.ct };
}

export function appendDeltaMessage({ code, pid, id, ts, cipher, mediaIds, kind }) {
  const c = String(code || '').toUpperCase();
  const cleanId = String(id || '').trim();
  const cleanPid = String(pid || '').trim();
  if (!ROOM_CODE_RE.test(c) || !ID_RE.test(cleanId) || !ID_RE.test(cleanPid)) {
    return { error: 'Identifiant de message invalide.' };
  }
  const cleanCipher = sanitizeDeltaCipher(cipher);
  if (!cleanCipher) {
    return { error: 'Message chiffré invalide ou trop volumineux.' };
  }

  const store = loadLog(c);
  const existing = store.byId.get(cleanId);
  if (existing) {
    return { ok: true, duplicate: true, entry: existing };
  }

  const cleanMediaIds = Array.isArray(mediaIds)
    ? [...new Set(mediaIds.map((m) => String(m || '').trim()).filter((m) => ID_RE.test(m)))].slice(0, 4)
    : [];

  const safeTs = Number.isFinite(ts) && ts > 0 && ts < Date.now() + 5 * 60 * 1000 ? Math.floor(ts) : Date.now();
  const entry = {
    seq: ++store.seq,
    id: cleanId,
    by: cleanPid,
    ts: safeTs,
    cipher: cleanCipher,
    ...(cleanMediaIds.length ? { mediaIds: cleanMediaIds } : {}),
    ...(typeof kind === 'string' && /^[a-z]{1,16}$/.test(kind) ? { kind } : {}),
  };

  store.entries.push(entry);
  store.byId.set(entry.id, entry);
  if (!store.lastSeen) store.lastSeen = {};
  if (safeTs > (store.lastSeen[cleanPid] || 0)) store.lastSeen[cleanPid] = safeTs;
  if (store.entries.length > MAX_DELTA_ENTRIES) {
    const removed = store.entries.splice(0, store.entries.length - MAX_DELTA_ENTRIES);
    for (const r of removed) {
      store.byId.delete(r.id);
    }
  }
  store._dirty = true;
  scheduleLogSave(c);

  return { ok: true, duplicate: false, entry };
}

export function deleteDeltaMessage({ code, pid, id }) {
  const c = String(code || '').toUpperCase();
  const cleanId = String(id || '').trim();
  const cleanPid = String(pid || '').trim();
  if (!ROOM_CODE_RE.test(c) || !ID_RE.test(cleanId)) {
    return { error: 'Requête invalide.', status: 400 };
  }
  const store = loadLog(c);
  const existing = store.byId.get(cleanId);
  if (!existing) {
    // Idempotent delete: check if already tombstoned
    const tomb = store.deleted.find((d) => d.id === cleanId);
    if (tomb) return { ok: true, id: cleanId, seq: tomb.seq, duplicate: true };
    return { error: 'Message introuvable.', status: 404 };
  }
  if (existing.by !== cleanPid) {
    return { error: 'Action non autorisée.', status: 403 };
  }

  store.byId.delete(cleanId);
  store.entries = store.entries.filter((e) => e.id !== cleanId);
  const delEntry = { id: cleanId, seq: ++store.seq, ts: Date.now() };
  store.deleted.push(delEntry);
  if (store.deleted.length > MAX_DELETED_TOMBSTONES) {
    store.deleted.splice(0, store.deleted.length - MAX_DELETED_TOMBSTONES);
  }
  store._dirty = true;
  scheduleLogSave(c);

  if (Array.isArray(existing.mediaIds)) {
    for (const mid of existing.mediaIds) {
      const fp = safeMediaFilePath(c, mid);
      if (fp) fs.promises.unlink(fp).catch(() => {});
    }
  }

  return { ok: true, id: cleanId, seq: delEntry.seq, duplicate: false };
}

export function getDeltaMessages(code, afterSeq = 0, limit = 200) {
  const c = String(code || '').toUpperCase();
  const store = loadLog(c);
  const since = Number.isInteger(afterSeq) && afterSeq >= 0 ? afterSeq : 0;
  const max = Math.min(500, Math.max(1, Number(limit) || 200));

  const filtered = store.entries
    .filter((e) => (Number(e.seq) || 0) > since)
    .sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
  const entries = filtered.slice(0, max);
  const hasMore = filtered.length > max;

  const deleted = store.deleted
    .filter((d) => (Number(d.seq) || 0) > since)
    .sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
  return {
    seq: store.seq,
    readSeq: { ...(store.readSeq || {}) },
    lastSeen: { ...(store.lastSeen || {}) },
    entries,
    deleted,
    hasMore,
  };
}

export function getRoomMsgSeq(code) {
  const c = String(code || '').toUpperCase();
  return loadLog(c).seq;
}

export function getRoomReadSeq(code) {
  const c = String(code || '').toUpperCase();
  return { ...(loadLog(c).readSeq || {}) };
}

export function getRoomLastSeen(code) {
  const c = String(code || '').toUpperCase();
  return { ...(loadLog(c).lastSeen || {}) };
}

export function recordRoomLastSeen(code, pid, ts = Date.now()) {
  const c = String(code || '').toUpperCase();
  const cleanPid = String(pid || '').trim();
  const safeTs = Number.isFinite(Number(ts)) && Number(ts) > 0 ? Math.floor(Number(ts)) : Date.now();
  if (!ROOM_CODE_RE.test(c) || !ID_RE.test(cleanPid)) return;
  const store = loadLog(c);
  if (!store.lastSeen) store.lastSeen = {};
  const prev = Number(store.lastSeen[cleanPid]) || 0;
  if (safeTs <= prev) return;
  store.lastSeen[cleanPid] = safeTs;
  store._dirty = true;
  // Throttle disk writes for frequent presence heartbeats (only save if >= 15s newer or first time)
  if (!prev || safeTs - prev >= 15000) {
    scheduleLogSave(c);
  }
}

export function markDeltaRead({ code, pid, seq }) {
  const c = String(code || '').toUpperCase();
  const cleanPid = String(pid || '').trim();
  if (!ROOM_CODE_RE.test(c) || !ID_RE.test(cleanPid)) {
    return { error: 'Requête invalide.' };
  }
  const store = loadLog(c);
  const rawSeq = Number(seq);
  const safeSeq = Number.isFinite(rawSeq) ? Math.max(0, Math.min(store.seq, Math.floor(rawSeq))) : store.seq;
  if (!store.readSeq) store.readSeq = {};
  const prev = Number(store.readSeq[cleanPid]) || 0;
  if (safeSeq <= prev) {
    return { ok: true, pid: cleanPid, seq: prev, changed: false };
  }
  store.readSeq[cleanPid] = safeSeq;
  if (!store.lastSeen) store.lastSeen = {};
  const now = Date.now();
  if (now > (store.lastSeen[cleanPid] || 0)) store.lastSeen[cleanPid] = now;
  store._dirty = true;
  scheduleLogSave(c);
  return { ok: true, pid: cleanPid, seq: safeSeq, changed: true };
}

export async function saveEncryptedMedia(code, pid, { id, mime, iv, ct, kind }) {
  const c = String(code || '').toUpperCase();
  const cleanId = String(id || '').trim();
  const cleanMime = String(mime || '').trim().slice(0, 120);
  if (!ROOM_CODE_RE.test(c) || !ID_RE.test(cleanId)) {
    return { error: 'Identifiant média invalide.', status: 400 };
  }
  if (!SAFE_MEDIA_MIME_RE.test(cleanMime)) {
    return { error: 'Type de média non autorisé.', status: 400 };
  }
  if (typeof iv !== 'string' || iv.length < 12 || iv.length > 64 || !B64_RE.test(iv)) {
    return { error: 'IV de chiffrement invalide.', status: 400 };
  }
  if (typeof ct !== 'string' || ct.length < 16 || ct.length > MAX_MEDIA_CT_BYTES || !B64_RE.test(ct)) {
    return { error: 'Média chiffré invalide ou trop volumineux.', status: 413 };
  }
  const dir = safeRoomMediaDir(c);
  const fp = safeMediaFilePath(c, cleanId);
  if (!dir || !fp) {
    return { error: 'Chemin média invalide.', status: 400 };
  }
  await fs.promises.mkdir(dir, { recursive: true });
  const record = {
    id: cleanId,
    by: String(pid || '').slice(0, 64),
    mime: cleanMime,
    kind: typeof kind === 'string' && /^(img|video|audio)$/.test(kind) ? kind : '',
    iv,
    ct,
    ts: Date.now(),
  };
  const tmp = `${fp}.${process.pid}.${Date.now()}.async.tmp`;
  await fs.promises.writeFile(tmp, JSON.stringify(record), { mode: 0o600 });
  await fs.promises.rename(tmp, fp);
  return { ok: true, id: cleanId, sizeBytes: ct.length };
}

export async function readEncryptedMedia(code, mediaId) {
  const fp = safeMediaFilePath(code, mediaId);
  if (!fp) return null;
  try {
    const raw = await fs.promises.readFile(fp, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function registerMessageRoutes(app, roomsStore) {
  const authorizeMember = (req, res, code) => {
    if (!ROOM_CODE_RE.test(code)) {
      res.status(400).json({ error: 'Code invalide.' });
      return null;
    }
    const state = roomsStore.rooms.get(code);
    if (!state) {
      if (roomsStore.deletedRooms.has(code)) {
        res.status(410).json({ error: 'Ce salon a été supprimé.', deleted: true });
      } else {
        res.status(404).json({ error: 'Salon introuvable.' });
      }
      return null;
    }
    if (roomsStore.isRoomExpired?.(code)) {
      roomsStore.expireRoom?.(code);
      res.status(410).json({ error: 'Ce salon a expiré.', deleted: true, expired: true });
      return null;
    }
    const creds = readCallerCreds(req);
    if (!roomsStore.isMemberAuthorized(code, state, creds)) {
      res.status(403).json({ error: 'Accès non autorisé.' });
      return null;
    }
    return { state, creds };
  };

  app.get('/api/rooms/:code/messages', rateLimit('msg-get', 360, 60000), (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    const auth = authorizeMember(req, res, code);
    if (!auth) return;
    const afterSeq = req.query?.afterSeq !== undefined ? Number(req.query.afterSeq) : 0;
    const limit = req.query?.limit !== undefined ? Number(req.query.limit) : 150;
    return res.json(getDeltaMessages(code, afterSeq, limit));
  });

  app.post('/api/rooms/:code/messages', rateLimit('msg-send', 300, 60000), (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    const auth = authorizeMember(req, res, code);
    if (!auth) return;
    const { creds } = auth;
    const result = appendDeltaMessage({
      code,
      pid: creds.pid,
      id: req.body?.id,
      ts: Number(req.body?.ts),
      cipher: req.body?.cipher,
      mediaIds: req.body?.mediaIds,
      kind: req.body?.kind,
    });
    if (result.error) {
      return res.status(400).json({ error: result.error });
    }
    roomsStore.recordLastSeen?.(code, creds.pid, Date.now());
    roomsStore.touchRoomActivity?.(code, { save: false, async: true });
    if (!result.duplicate) {
      roomsStore.broadcast(code, { type: 'msg:new', entry: result.entry }, creds.pid);
      roomsStore.notifyDeltaPush?.(code, creds.pid, result.entry).catch(() => {});
    }
    return res.status(result.duplicate ? 200 : 201).json({
      ok: true,
      duplicate: Boolean(result.duplicate),
      seq: result.entry.seq,
      id: result.entry.id,
      ts: result.entry.ts,
    });
  });

  app.delete('/api/rooms/:code/messages/:id', rateLimit('msg-del', 120, 60000), (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    const auth = authorizeMember(req, res, code);
    if (!auth) return;
    const { creds } = auth;
    const result = deleteDeltaMessage({ code, pid: creds.pid, id: req.params.id });
    if (result.error) {
      return res.status(result.status || 400).json({ error: result.error });
    }
    if (!result.duplicate) {
      roomsStore.broadcast(code, { type: 'msg:del', id: result.id, seq: result.seq }, creds.pid);
    }
    return res.json({ ok: true, id: result.id, seq: result.seq });
  });

  app.post('/api/rooms/:code/messages/read', rateLimit('msg-read', 300, 60000), (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    const auth = authorizeMember(req, res, code);
    if (!auth) return;
    const { creds } = auth;
    const result = markDeltaRead({ code, pid: creds.pid, seq: req.body?.seq });
    if (result.error) {
      return res.status(400).json({ error: result.error });
    }
    roomsStore.recordLastSeen?.(code, creds.pid, Date.now());
    if (result.changed) {
      roomsStore.broadcast(code, { type: 'msg:read', pid: result.pid, seq: result.seq }, creds.pid);
    }
    return res.json(result);
  });

  app.post('/api/rooms/:code/media', rateLimit('media-up', 60, 60000), async (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    const auth = authorizeMember(req, res, code);
    if (!auth) return;
    const result = await saveEncryptedMedia(code, auth.creds.pid, {
      id: req.body?.id,
      mime: req.body?.mime,
      iv: req.body?.iv,
      ct: req.body?.ct,
      kind: req.body?.kind,
    });
    if (result.error) {
      return res.status(result.status || 400).json({ error: result.error });
    }
    roomsStore.recordLastSeen?.(code, auth.creds.pid, Date.now());
    roomsStore.touchRoomActivity?.(code, { save: false, async: true });
    return res.status(201).json({ ok: true, id: result.id, sizeBytes: result.sizeBytes });
  });

  app.get('/api/rooms/:code/media/:id', rateLimit('media-dl', 240, 60000), async (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    const auth = authorizeMember(req, res, code);
    if (!auth) return;
    const rec = await readEncryptedMedia(code, req.params.id);
    if (!rec) {
      return res.status(404).json({ error: 'Média introuvable.' });
    }
    res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
    return res.json({
      id: rec.id,
      mime: rec.mime,
      kind: rec.kind || '',
      iv: rec.iv,
      ct: rec.ct,
      ts: rec.ts,
    });
  });
}
