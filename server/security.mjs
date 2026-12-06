import fs from 'fs';
import net from 'net';
import crypto from 'crypto';
import {
  IPBANS_FILE,
  ADMIN_AUTH_FILE,
  ADMIN_SESSION_SECRET,
  ADMIN_TOKEN_TTL_MS,
  TRANSFER_FAIL_WINDOW_MS,
  TRANSFER_MAX_FAILS,
  TRANSFER_BLOCK_DURATIONS_MS,
  ADMIN_MAX_FAILS,
  ADMIN_BLOCK_DURATIONS_MS,
  TRANSFER_STRIKE_DECAY_MS,
  SAFE_IMG_RE,
  SAFE_VID_RE,
  SAFE_AUD_RE,
  loadJsonMap,
  atomicWrite,
} from './config.mjs';
import { recordServerEvent } from './telemetry.mjs';

export const ipBans = new Map();
loadJsonMap(IPBANS_FILE, ipBans);

const rateBuckets = new Map();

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

export function getAdminClaimedAuth() {
  return adminClaimedAuth;
}

export function setAdminClaimedAuth(nextAuth) {
  adminClaimedAuth = nextAuth;
}

export function isAdminConfigured() {
  const envCode = String(process.env.ADMIN_PASSCODE || '').trim();
  return Boolean(envCode || (adminClaimedAuth && adminClaimedAuth.hash));
}

export function verifyAdminPasscode(passcode) {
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

export function issueAdminToken() {
  const now = Date.now();
  const payload = Buffer.from(
    JSON.stringify({ iat: now, exp: now + ADMIN_TOKEN_TTL_MS, jti: crypto.randomBytes(8).toString('hex') }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', ADMIN_SESSION_SECRET).update(payload).digest('base64url');
  return { token: `${payload}.${sig}`, expiresAt: now + ADMIN_TOKEN_TTL_MS };
}

export function verifyAdminToken(token) {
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

export function requireAdmin(req, res, next) {
  const auth = String(req.get('authorization') || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!verifyAdminToken(token)) {
    return res.status(401).json({ error: 'Authentification console requise.' });
  }
  return next();
}

export function getClientIp(req) {
  let raw = String(req.ip || req.socket?.remoteAddress || '').trim();
  if (raw.startsWith('::ffff:')) raw = raw.slice(7);
  return raw || 'unknown';
}

export function formatBlockDuration(ms) {
  const sec = Math.max(1, Math.ceil(ms / 1000));
  if (sec < 60) return `${sec} s`;
  const min = Math.ceil(sec / 60);
  if (min < 60) return `${min} min`;
  const hrs = Math.ceil(min / 60);
  return `${hrs} h`;
}

export function persistIpBans() {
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

export function getIpBlockStatus(scope, ip) {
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

export function recordIpFailure(scope, ip) {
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

export function clearIpFailures(scope, ip) {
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

export function sendIpBlocked(res, status) {
  res.setHeader('Retry-After', String(status.retryAfterSec));
  return res.status(429).json({
    error: `Trop de tentatives. Adresse IP bloquée pendant ${formatBlockDuration(status.remainingMs)}.`,
    blocked: true,
    retryAfterSec: status.retryAfterSec,
  });
}

export function pruneRateBuckets() {
  const now = Date.now();
  for (const [k, v] of rateBuckets.entries()) {
    if (now >= v.reset) rateBuckets.delete(k);
  }
}

export function rateLimit(name, max, windowMs) {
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
      pruneRateBuckets();
    }
    return next();
  };
}

export function verifySameOrigin(req, res, next) {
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

export function setAppCsp(res, nonce) {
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

export function sha256Hex(val) {
  return crypto.createHash('sha256').update(String(val || ''), 'utf8').digest('hex');
}

export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || a.length === 0) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

export function readCallerCreds(req) {
  const pid = String(req.get('x-duova-pid') || '').trim();
  const secret = String(req.get('x-duova-secret') || '').trim();
  const joinToken = String(req.get('x-duova-join') || '').trim();
  return { pid, secret, joinToken };
}

export function isValidSecret(secret) {
  return typeof secret === 'string' && secret.length >= 24 && secret.length <= 256;
}

export function isSafeDataUrl(val, kind) {
  if (typeof val !== 'string') return false;
  if (kind === 'img') return SAFE_IMG_RE.test(val);
  if (kind === 'video') return SAFE_VID_RE.test(val);
  if (kind === 'audio') return SAFE_AUD_RE.test(val);
  return false;
}

export function isSafePushUrl(rawUrl) {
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

export function isValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}
