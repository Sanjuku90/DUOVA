// Utilitaires cryptographiques E2EE, PIN (PBKDF2) et transfert chiffré — DUOVA
'use strict';

const b64uEnc = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const b64uDec = (s) => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
};

const b64Enc = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
};

const b64Dec = (s) => {
  const raw = atob(s);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};

const randBytes = (n) => {
  const a = new Uint8Array(n);
  try {
    if (window.crypto?.getRandomValues) return window.crypto.getRandomValues(a);
  } catch {}
  for (let i = 0; i < n; i++) a[i] = Math.floor(Math.random() * 256);
  return a;
};

const genUuid = () => {
  try {
    if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
  } catch {}
  return ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, (c) =>
    (c ^ (randBytes(1)[0] & (15 >> (c / 4)))).toString(16)
  );
};

const _joinTokCache = new Map();
const _e2eeKeyCache = new Map();

async function deriveJoinToken(rkey) {
  if (!rkey || !window.crypto?.subtle) return '';
  let cached = _joinTokCache.get(rkey);
  if (cached) return cached;
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('duova-join:' + rkey));
  cached = b64uEnc(d);
  if (_joinTokCache.size > 64) _joinTokCache.clear();
  _joinTokCache.set(rkey, cached);
  return cached;
}

async function deriveE2eeKey(rkey) {
  let cached = _e2eeKeyCache.get(rkey);
  if (cached) return cached;
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('duova-e2ee:' + rkey));
  cached = await crypto.subtle.importKey('raw', d, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  if (_e2eeKeyCache.size > 64) _e2eeKeyCache.clear();
  _e2eeKeyCache.set(rkey, cached);
  return cached;
}

async function encryptRoomState(g, rkey) {
  if (!rkey || !window.crypto?.subtle) return g;
  const key = await deriveE2eeKey(rkey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const maxPlayers = Math.min(10, Math.max(g.players?.length || 2, Number(g.maxPlayers) || 2));
  const payload = {
    maxPlayers,
    tz: g.tz,
    msgs: g.msgs,
    game: g.game,
    streak: g.streak,
    custom: g.custom,
    seen: g.seen,
    stats: g.stats,
    moments: g.moments,
    history: g.history,
    wishlist: g.wishlist,
    dates: g.dates,
    goals: g.goals,
    appearance: g.appearance,
    ludo: g.ludo,
    pool: g.pool,
    relation: g.relation,
    duoName: g.duoName,
    defaultAmbiance: g.defaultAmbiance,
    piquantConsent: g.piquantConsent,
    limits: g.limits,
    favorites: g.favorites,
    ritual: g.ritual,
    daily: g.daily,
    entity: g.entity,
    season: g.season,
    bets: g.bets,
    capsules: g.capsules,
    memories: g.memories,
    weather: g.weather,
    blackCard: g.blackCard,
    profiles: g.profiles,
    deltaReacts: g.deltaReacts && typeof g.deltaReacts === 'object' ? g.deltaReacts : undefined,
    keyGen: Number(g.keyGen) || 0,
    keyRotatedAt: Number(g.keyRotatedAt) || 0,
    keyRotateDays: Number(g.keyRotateDays) || 0,
    keyRotation: g.keyRotation || undefined,
    watchParty: g.watchParty || undefined,
  };
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(JSON.stringify(payload))
  );
  const last = [...(g.msgs || [])]
    .reverse()
    .find((m) =>
      ['m', 'card', 'quiz', 'decide', 'ludo', 'pool', 'mirror', 'blackcard', 'capsule', 'quest'].includes(m.k)
    );
  const lastKind = !last
    ? undefined
    : last.k === 'm'
      ? 'm'
      : last.k === 'card'
        ? last.duel
          ? 'duel'
          : 'card'
        : last.k === 'decide'
          ? 'card'
          : last.k;
  return {
    rev: g.rev || 0,
    players: g.players,
    maxPlayers,
    host: g.host,
    cipher: {
      v: 1,
      iv: b64Enc(iv),
      ct: b64Enc(ct),
      ...(Number(g.keyGen) > 0 ? { kg: Number(g.keyGen) } : {}),
      ...(last
        ? {
            lastId: String(last.id || '').slice(0, 32),
            lastBy: String(last.by || '').slice(0, 64),
            lastKind,
          }
        : {}),
    },
  };
}

async function decryptRoomState(s, rkey) {
  if (!s || !s.cipher) return s;
  if (!rkey) throw new Error('Lien secret requis pour déchiffrer ce duo.');
  const key = await deriveE2eeKey(rkey);
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64Dec(s.cipher.iv) },
    key,
    b64Dec(s.cipher.ct)
  );
  const dec = JSON.parse(new TextDecoder().decode(pt));
  const raw = { rev: s.rev || 0, players: s.players || [], maxPlayers: s.maxPlayers || dec.maxPlayers || 2, host: s.host, ...dec };
  return typeof ensureShape === 'function' ? ensureShape(raw) : raw;
}

function pinHash(p) {
  let h = 2166136261;
  const s = 'duova:' + p;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16);
}

async function makePinHash(p) {
  if (!window.crypto?.subtle) return pinHash(p);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('duova:' + p), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    key,
    256
  );
  const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  return 'pbkdf2$' + hex(salt) + '$' + hex(bits);
}

async function checkPinHash(p, stored) {
  if (!stored) return false;
  if (stored.startsWith('pbkdf2$') && window.crypto?.subtle) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    const salt = Uint8Array.from((parts[1].match(/.{2}/g) || []).map((h) => parseInt(h, 16)));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('duova:' + p), 'PBKDF2', false, [
      'deriveBits',
    ]);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
      key,
      256
    );
    const got = [...new Uint8Array(bits)].map((x) => x.toString(16).padStart(2, '0')).join('');
    return got === parts[2];
  }
  return pinHash(p) === stored;
}

async function deriveTransferAuth(pass) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode('duova-tr-auth:' + pass), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: new TextEncoder().encode('duova-tr-auth-v1'), iterations: 100000, hash: 'SHA-256' },
    base,
    256
  );
  return b64Enc(new Uint8Array(bits));
}

async function encryptTransferBundle(pass, dataObj) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode('duova-tr:' + pass), 'PBKDF2', false, [
    'deriveKey',
  ]);
  const aes = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aes,
    new TextEncoder().encode(JSON.stringify(dataObj))
  );
  const auth = await deriveTransferAuth(pass);
  return { blob: { v: 1, salt: b64Enc(salt), iv: b64Enc(iv), ct: b64Enc(ct) }, auth };
}

async function decryptTransferBundle(pass, blob) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode('duova-tr:' + pass), 'PBKDF2', false, [
    'deriveKey',
  ]);
  const aes = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: b64Dec(blob.salt), iterations: 100000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64Dec(blob.iv) }, aes, b64Dec(blob.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}

async function deriveCodeWrapKey(code) {
  const norm = String(code || '').trim().toUpperCase();
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('duova-code-wrap:' + norm));
  return crypto.subtle.importKey('raw', d, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function wrapRoomKeyForCode(code, rkey) {
  if (!code || !rkey || !window.crypto?.subtle) return null;
  const aes = await deriveCodeWrapKey(code);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aes,
    new TextEncoder().encode(JSON.stringify({ k: rkey }))
  );
  return { v: 1, iv: b64Enc(iv), ct: b64Enc(ct) };
}

async function unwrapRoomKeyForCode(code, wrapped) {
  if (!code || !wrapped || wrapped.v !== 1 || !wrapped.iv || !wrapped.ct || !window.crypto?.subtle) return '';
  const aes = await deriveCodeWrapKey(code);
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64Dec(wrapped.iv) },
    aes,
    b64Dec(wrapped.ct)
  );
  const dec = JSON.parse(new TextDecoder().decode(pt));
  return typeof dec?.k === 'string' ? dec.k : '';
}

const BACKUP_KDF_ITER = 310000;

async function encryptBackupFile(password, dataObj) {
  const pass = String(password || '');
  if (pass.length < 6) {
    throw new Error('Choisis un mot de passe d’au moins 6 caractères.');
  }
  if (!window.crypto?.subtle) {
    throw new Error('Chiffrement indisponible dans ce navigateur.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode('duova-backup-v1:' + pass),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aes = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: BACKUP_KDF_ITER, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aes,
    new TextEncoder().encode(JSON.stringify(dataObj))
  );
  return {
    app: 'duova-backup',
    v: 1,
    kdf: 'PBKDF2-SHA256',
    iter: BACKUP_KDF_ITER,
    createdAt: Date.now(),
    salt: b64Enc(salt),
    iv: b64Enc(iv),
    ct: b64Enc(ct),
  };
}

async function decryptBackupFile(password, fileObj) {
  const pass = String(password || '');
  if (!pass) {
    throw new Error('Entre le mot de passe de la sauvegarde.');
  }
  if (!window.crypto?.subtle) {
    throw new Error('Déchiffrement indisponible dans ce navigateur.');
  }
  if (
    !fileObj ||
    typeof fileObj !== 'object' ||
    fileObj.app !== 'duova-backup' ||
    fileObj.v !== 1 ||
    typeof fileObj.salt !== 'string' ||
    typeof fileObj.iv !== 'string' ||
    typeof fileObj.ct !== 'string'
  ) {
    throw new Error('Fichier de sauvegarde DUOVA invalide.');
  }
  const rawIter = Number(fileObj.iter) || BACKUP_KDF_ITER;
  const iterations = Math.min(1000000, Math.max(100000, Math.floor(rawIter)));
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode('duova-backup-v1:' + pass),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aes = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: b64Dec(fileObj.salt), iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64Dec(fileObj.iv) },
      aes,
      b64Dec(fileObj.ct)
    );
    return JSON.parse(new TextDecoder().decode(pt));
  } catch {
    throw new Error('Mot de passe incorrect ou fichier endommagé.');
  }
}

async function encryptSignalPayload(obj, rkey) {
  if (!rkey || !window.crypto?.subtle) {
    throw new Error('Chiffrement indisponible.');
  }
  const key = await deriveE2eeKey(rkey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(JSON.stringify(obj))
  );
  return { v: 1, iv: b64Enc(iv), ct: b64Enc(ct) };
}

async function decryptSignalPayload(env, rkey) {
  if (!env || env.v !== 1 || !rkey || !window.crypto?.subtle) return null;
  try {
    const key = await deriveE2eeKey(rkey);
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64Dec(env.iv) },
      key,
      b64Dec(env.ct)
    );
    return JSON.parse(new TextDecoder().decode(pt));
  } catch {
    return null;
  }
}

async function hashKeyEpoch(rkey) {
  if (!rkey || !window.crypto?.subtle) return '';
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('duova-epoch:' + rkey));
  return [...new Uint8Array(d)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function computeSafetyNumber(code, rkey, players, keyGen = 0) {
  if (!code || !rkey || !window.crypto?.subtle) return null;
  const pids = (Array.isArray(players) ? players : [])
    .map((p) => (typeof p === 'string' ? p : String(p?.id || '')))
    .filter(Boolean)
    .sort()
    .join(',');
  const material = `duova-safety-v1|${String(code).toUpperCase()}|${pids}|${Number(keyGen) || 0}|${rkey}`;
  const enc = new TextEncoder();
  const h1 = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('a:' + material)));
  const h2 = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('b:' + material)));
  const bytes = new Uint8Array(64);
  bytes.set(h1, 0);
  bytes.set(h2, 32);
  // 12 groupes de 5 chiffres (60 chiffres au total, style Signal / WhatsApp)
  const groups = [];
  for (let i = 0; i < 12; i++) {
    const off = i * 5;
    const val =
      ((bytes[off] << 24) >>> 0) +
      (bytes[off + 1] << 16) +
      (bytes[off + 2] << 8) +
      bytes[off + 3];
    const num = ((val % 100000) + 100000) % 100000;
    groups.push(String(num).padStart(5, '0'));
  }
  const digestHex = [...h1].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
  return {
    digits: groups.join(' '),
    groups,
    digest: digestHex,
    keyGen: Number(keyGen) || 0,
    qr: `DUOVA-SN1:${String(code).toUpperCase()}:${Number(keyGen) || 0}:${digestHex}`,
  };
}

async function encryptMessageDelta(msgObj, rkey) {
  if (!rkey || !window.crypto?.subtle) {
    throw new Error('Chiffrement indisponible.');
  }
  const key = await deriveE2eeKey(rkey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(JSON.stringify(msgObj))
  );
  return { v: 1, iv: b64Enc(iv), ct: b64Enc(ct) };
}

async function decryptMessageDelta(cipher, rkey) {
  if (!cipher || cipher.v !== 1 || !cipher.iv || !cipher.ct || !rkey || !window.crypto?.subtle) {
    return null;
  }
  try {
    const key = await deriveE2eeKey(rkey);
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64Dec(cipher.iv) },
      key,
      b64Dec(cipher.ct)
    );
    return JSON.parse(new TextDecoder().decode(pt));
  } catch {
    return null;
  }
}

async function encryptMediaBlob(dataUrl, rkey) {
  if (!rkey || !window.crypto?.subtle) {
    throw new Error('Chiffrement média indisponible.');
  }
  const raw = String(dataUrl || '');
  const match = /^data:([^;,]+(?:;[^,]+)*?)(;base64)?,(.*)$/i.exec(raw);
  if (!match) throw new Error('Format média invalide.');
  const mime = (match[1] || 'application/octet-stream').trim();
  const isB64 = Boolean(match[2]);
  const bytes = isB64
    ? b64Dec(match[3])
    : new TextEncoder().encode(decodeURIComponent(match[3] || ''));
  const key = await deriveE2eeKey(rkey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
  return { mime, iv: b64Enc(iv), ct: b64Enc(ct) };
}

async function decryptMediaBlob(env, rkey) {
  if (!env || !env.iv || !env.ct || !env.mime || !rkey || !window.crypto?.subtle) {
    return null;
  }
  try {
    const key = await deriveE2eeKey(rkey);
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64Dec(env.iv) },
      key,
      b64Dec(env.ct)
    );
    return `data:${env.mime};base64,${b64Enc(pt)}`;
  } catch {
    return null;
  }
}


