import fs from 'fs';
import net from 'net';
import crypto from 'crypto';
import {
  IPBANS_FILE,
  SECURITY_FILE,
  ADMIN_AUTH_FILE,
  ADMIN_PATH,
  ADMIN_API_BASE,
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
  atomicWriteObj,
  scheduleAtomicWrite,
} from './config.mjs';
import { recordServerEvent } from './telemetry.mjs';
import {
  normalizeIp,
  isPrivateIp,
  isValidIpOrCidr,
  ipMatchesRule,
  getCountryName,
  resolveGeoContext,
} from './geo.mjs';

export const ipBans = new Map();
loadJsonMap(IPBANS_FILE, ipBans);

const rateBuckets = new Map();

function createDefaultSecurityState() {
  return {
    bannedUsers: {},
    manualIpBans: {},
    whitelistedIps: [],
    countryPolicy: {
      mode: 'blocklist', // 'blocklist' | 'allowlist'
      bannedCountries: {},
      allowedCountries: [],
    },
    vpnPolicy: {
      mode: 'autoban', // 'autoban' | 'block' | 'off'
      blockVpn: true,
      blockProxy: true,
      blockTor: true,
      blockHosting: false,
      autoBanBypass: true,
      blockSpoofedHeaders: true,
    },
    visitors: {},
    blockedLog: [],
  };
}

export const securityState = createDefaultSecurityState();

try {
  if (fs.existsSync(SECURITY_FILE)) {
    const saved = JSON.parse(fs.readFileSync(SECURITY_FILE, 'utf8'));
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      if (saved.bannedUsers && typeof saved.bannedUsers === 'object' && !Array.isArray(saved.bannedUsers)) {
        securityState.bannedUsers = saved.bannedUsers;
      }
      if (saved.manualIpBans && typeof saved.manualIpBans === 'object' && !Array.isArray(saved.manualIpBans)) {
        const cleanedBans = {};
        for (const [k, rule] of Object.entries(saved.manualIpBans)) {
          const reason = String(rule?.reason || '');
          const isLegacyXffFalsePositive =
            rule?.kind === 'vpn' &&
            /Chaîne proxy multi-sauts|En-tête X-Forwarded-For falsifié/i.test(reason) &&
            !/Tor|NordVPN|ExpressVPN|Surfshark|Proton|Mullvad|Proxy anonyme|Proxy Via|Header Tor|Header VPN|Header Proxy/i.test(reason);
          if (!isLegacyXffFalsePositive) cleanedBans[k] = rule;
        }
        securityState.manualIpBans = cleanedBans;
      }
      if (Array.isArray(saved.whitelistedIps)) {
        securityState.whitelistedIps = saved.whitelistedIps.filter((w) => w && isValidIpOrCidr(w.target));
      }
      if (saved.countryPolicy && typeof saved.countryPolicy === 'object') {
        securityState.countryPolicy.mode = saved.countryPolicy.mode === 'allowlist' ? 'allowlist' : 'blocklist';
        if (saved.countryPolicy.bannedCountries && typeof saved.countryPolicy.bannedCountries === 'object') {
          securityState.countryPolicy.bannedCountries = saved.countryPolicy.bannedCountries;
        }
        if (Array.isArray(saved.countryPolicy.allowedCountries)) {
          securityState.countryPolicy.allowedCountries = saved.countryPolicy.allowedCountries
            .map((c) => String(c || '').trim().toUpperCase())
            .filter((c) => /^[A-Z]{2}$/.test(c));
        }
      }
      if (saved.vpnPolicy && typeof saved.vpnPolicy === 'object') {
        const p = saved.vpnPolicy;
        securityState.vpnPolicy = {
          mode: ['autoban', 'block', 'off'].includes(p.mode) ? p.mode : 'autoban',
          blockVpn: p.blockVpn !== false,
          blockProxy: p.blockProxy !== false,
          blockTor: p.blockTor !== false,
          blockHosting: Boolean(p.blockHosting),
          autoBanBypass: p.autoBanBypass !== false,
          blockSpoofedHeaders: p.blockSpoofedHeaders !== false,
        };
      }
      if (saved.visitors && typeof saved.visitors === 'object' && !Array.isArray(saved.visitors)) {
        securityState.visitors = saved.visitors;
      }
      if (Array.isArray(saved.blockedLog)) {
        securityState.blockedLog = saved.blockedLog.slice(0, 400);
      }
    }
  }
} catch {
  // Ignore corrupted security cache on boot
}

export function persistSecurityNow() {
  pruneSecurityState();
  atomicWriteObj(SECURITY_FILE, securityState);
}

export function scheduleSecuritySave() {
  pruneSecurityState();
  scheduleAtomicWrite(SECURITY_FILE, () => JSON.stringify(securityState), 350);
}

function pruneSecurityState() {
  const now = Date.now();
  for (const [key, rule] of Object.entries(securityState.manualIpBans)) {
    if (!rule || (rule.expiresAt && rule.expiresAt <= now)) {
      delete securityState.manualIpBans[key];
    }
  }
  const visitorEntries = Object.entries(securityState.visitors);
  if (visitorEntries.length > 2000) {
    visitorEntries.sort((a, b) => (a[1]?.lastSeen || 0) - (b[1]?.lastSeen || 0));
    const toRemove = visitorEntries.length - 1600;
    for (let i = 0; i < toRemove; i++) {
      const [k, v] = visitorEntries[i];
      if (!v?.banned) delete securityState.visitors[k];
    }
  }
  if (securityState.blockedLog.length > 400) {
    securityState.blockedLog.length = 400;
  }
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
  if (process.env.DUOVA_ALLOW_TEST_GEO === '1') {
    const testIp = req.get('x-test-ip');
    if (testIp) return normalizeIp(testIp);
  }
  return normalizeIp(req.ip || req.socket?.remoteAddress || '');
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

function normalizeOriginHost(rawHost, proto) {
  let h = String(rawHost || '').trim().toLowerCase();
  if (!h) return '';
  if (h.startsWith('"') && h.endsWith('"')) h = h.slice(1, -1).trim();
  const p = String(proto || '').split(',')[0].trim().toLowerCase();
  if ((p === 'https' || p === 'wss') && h.endsWith(':443')) h = h.slice(0, -4);
  else if ((p === 'http' || p === 'ws') && h.endsWith(':80')) h = h.slice(0, -3);
  return h;
}

export function verifySameOrigin(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const origin = req.get('origin');
  if (!origin) return next();
  try {
    const originUrl = new URL(origin);
    const originProto = originUrl.protocol.replace(/:$/, '').toLowerCase();
    const originHost = normalizeOriginHost(originUrl.host, originProto);
    const reqProto = String(req.get('x-forwarded-proto') || req.protocol || originProto).split(',')[0].trim().toLowerCase();
    const fwdHost = /host="?([^";,\s]+)/i.exec(String(req.get('forwarded') || ''))?.[1] || '';
    const xFwdHost = String(req.get('x-forwarded-host') || '').split(',')[0].trim();
    const directHost = String(req.get('host') || '').split(',')[0].trim();
    const candidates = [xFwdHost, fwdHost, directHost]
      .map((h) => normalizeOriginHost(h, reqProto))
      .filter(Boolean);
    if (candidates.includes(originHost)) return next();
    const originHostname = originUrl.hostname.toLowerCase();
    const normXFwd = normalizeOriginHost(xFwdHost, reqProto);
    if (normXFwd && !normXFwd.includes(':') && originHostname === normXFwd && (!reqProto || originProto === reqProto)) {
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
      `script-src 'self' 'nonce-${nonce}' https://cdn.jsdelivr.net/npm/html2canvas-pro@2.0.4/dist/html2canvas-pro.min.js https://www.gstatic.com https://apis.google.com`,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob: https://fonts.gstatic.com https://*.googleusercontent.com https://i.ytimg.com https://i.vimeocdn.com https://*.dmcdn.net https://static-cdn.jtvnw.net",
      "media-src 'self' data: blob: https:",
      "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://www.youtube-nocookie.com https://www.youtube.com https://player.vimeo.com https://www.dailymotion.com https://geo.dailymotion.com https://player.twitch.tv https://clips.twitch.tv",
      "connect-src 'self' https: wss: blob:",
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

// =========================================================================
// Access Control, GeoIP Filtering, User Bans, Anti-VPN & Anti-Bypass Engine
// =========================================================================

function clipText(val, max = 160) {
  if (val === null || val === undefined) return '';
  return String(val).slice(0, max);
}

function isProtoUnsafeKey(key) {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

export function isIpWhitelisted(ip) {
  if (!ip || ip === 'unknown') return false;
  return securityState.whitelistedIps.some((entry) => entry && ipMatchesRule(ip, entry.target));
}

export function findMatchingIpBan(ip) {
  if (!ip || ip === 'unknown') return null;
  const now = Date.now();
  for (const [key, rule] of Object.entries(securityState.manualIpBans)) {
    if (!rule) continue;
    if (rule.expiresAt && rule.expiresAt <= now) {
      delete securityState.manualIpBans[key];
      continue;
    }
    if (ipMatchesRule(ip, rule.target || key)) {
      return rule;
    }
  }
  return null;
}

function getOrCreateVisitor(pid, ip) {
  const cleanPid = clipText(pid || '', 64).trim();
  const cleanIp = normalizeIp(ip || '');
  const now = Date.now();

  if (cleanPid && !isProtoUnsafeKey(cleanPid)) {
    let rec = Object.hasOwn(securityState.visitors, cleanPid) ? securityState.visitors[cleanPid] : null;
    const anonKey = cleanIp && cleanIp !== 'unknown' ? `ip:${cleanIp}` : '';
    const anonRec = anonKey && Object.hasOwn(securityState.visitors, anonKey) ? securityState.visitors[anonKey] : null;

    if (!rec) {
      rec = {
        id: cleanPid,
        pid: cleanPid,
        name: anonRec?.name || '',
        ips: anonRec?.ips ? [...anonRec.ips] : [],
        countries: anonRec?.countries ? [...anonRec.countries] : [],
        lastIp: cleanIp,
        lastCountryCode: anonRec?.lastCountryCode || '',
        lastCountryName: anonRec?.lastCountryName || '',
        lastCity: anonRec?.lastCity || '',
        lastIsp: anonRec?.lastIsp || '',
        lastAsn: anonRec?.lastAsn || '',
        isVpn: Boolean(anonRec?.isVpn),
        isProxy: Boolean(anonRec?.isProxy),
        isTor: Boolean(anonRec?.isTor),
        isHosting: Boolean(anonRec?.isHosting),
        vpnReason: anonRec?.vpnReason || '',
        device: anonRec?.device || { mode: 'browser', model: '', os: '' },
        roomCodes: anonRec?.roomCodes ? [...anonRec.roomCodes] : [],
        firstSeen: anonRec?.firstSeen || now,
        lastSeen: now,
        requestsCount: anonRec?.requestsCount || 0,
        blockedCount: anonRec?.blockedCount || 0,
        bypassAttempts: anonRec?.bypassAttempts || 0,
        evadedFromCountry: anonRec?.evadedFromCountry || '',
        evadedFromIp: anonRec?.evadedFromIp || '',
        blockedCountryAt: anonRec?.blockedCountryAt || 0,
        linkedBannedIp: anonRec?.linkedBannedIp || '',
      };
      securityState.visitors[cleanPid] = rec;
    } else if (anonRec) {
      if (!rec.blockedCountryAt && anonRec.blockedCountryAt) {
        rec.blockedCountryAt = anonRec.blockedCountryAt;
        rec.evadedFromCountry = anonRec.evadedFromCountry;
        rec.evadedFromIp = anonRec.evadedFromIp;
      }
      if (!rec.linkedBannedIp && anonRec.linkedBannedIp) {
        rec.linkedBannedIp = anonRec.linkedBannedIp;
      }
    }
    if (anonKey && Object.hasOwn(securityState.visitors, anonKey)) {
      delete securityState.visitors[anonKey];
    }
    return rec;
  }

  const key = `ip:${cleanIp}`;
  if (isProtoUnsafeKey(key)) return null;
  let anon = Object.hasOwn(securityState.visitors, key) ? securityState.visitors[key] : null;
  if (!anon) {
    anon = {
      id: key,
      pid: '',
      name: '',
      ips: cleanIp && cleanIp !== 'unknown' ? [cleanIp] : [],
      countries: [],
      lastIp: cleanIp,
      lastCountryCode: '',
      lastCountryName: '',
      lastCity: '',
      lastIsp: '',
      lastAsn: '',
      isVpn: false,
      isProxy: false,
      isTor: false,
      isHosting: false,
      vpnReason: '',
      device: { mode: 'browser', model: '', os: '' },
      roomCodes: [],
      firstSeen: now,
      lastSeen: now,
      requestsCount: 0,
      blockedCount: 0,
      bypassAttempts: 0,
      evadedFromCountry: '',
      evadedFromIp: '',
      blockedCountryAt: 0,
      linkedBannedIp: '',
    };
    securityState.visitors[key] = anon;
  }
  return anon;
}

export function touchVisitor(req, geo, extra = {}) {
  const pid = clipText(extra.pid || req?.get?.('x-duova-pid') || '', 64).trim();
  const ip = normalizeIp(geo?.ip || getClientIp(req));
  const v = getOrCreateVisitor(pid, ip);
  if (!v) return null;

  const now = Date.now();
  v.lastSeen = now;
  v.requestsCount = (v.requestsCount || 0) + 1;

  if (ip && ip !== 'unknown') {
    v.lastIp = ip;
    if (!Array.isArray(v.ips)) v.ips = [];
    if (!v.ips.includes(ip)) {
      v.ips.unshift(ip);
      if (v.ips.length > 15) v.ips.length = 15;
    }
  }

  if (geo) {
    if (geo.countryCode && geo.countryCode !== 'LOCAL') {
      v.lastCountryCode = geo.countryCode;
      v.lastCountryName = geo.countryName || getCountryName(geo.countryCode);
      if (!Array.isArray(v.countries)) v.countries = [];
      if (!v.countries.includes(geo.countryCode)) {
        v.countries.unshift(geo.countryCode);
        if (v.countries.length > 12) v.countries.length = 12;
      }
    } else if (!v.lastCountryCode && geo.countryCode) {
      v.lastCountryCode = geo.countryCode;
      v.lastCountryName = geo.countryName || 'Réseau local';
    }
    if (geo.city) v.lastCity = clipText(geo.city, 64);
    if (geo.isp || geo.org) v.lastIsp = clipText(geo.org || geo.isp, 90);
    if (geo.as) v.lastAsn = clipText(geo.as, 48);
    if (geo.isVpn) v.isVpn = true;
    if (geo.isProxy) v.isProxy = true;
    if (geo.isTor) v.isTor = true;
    if (geo.isHosting) v.isHosting = true;
    if (geo.vpnReason) v.vpnReason = clipText(geo.vpnReason, 120);
  }

  if (extra.name) v.name = clipText(extra.name, 36);
  if (extra.roomCode && /^[A-Z0-9]{5}$/.test(extra.roomCode)) {
    if (!Array.isArray(v.roomCodes)) v.roomCodes = [];
    if (!v.roomCodes.includes(extra.roomCode)) {
      v.roomCodes.unshift(extra.roomCode);
      if (v.roomCodes.length > 15) v.roomCodes.length = 15;
    }
  }
  if (extra.isApk || req?.get?.('x-duova-apk') === '1') {
    v.device = { ...(v.device || {}), mode: 'apk' };
  }
  if (extra.device && typeof extra.device === 'object') {
    v.device = {
      mode: extra.device.displayMode || v.device?.mode || 'browser',
      model: clipText(extra.device.model || v.device?.model || '', 64),
      os: clipText(extra.device.os || v.device?.os || '', 40),
    };
  }

  scheduleSecuritySave();
  return v;
}

export async function touchVisitorFromTelemetry(req, body) {
  if (!body || typeof body !== 'object') return;
  const ip = getClientIp(req);
  const geo = req.duovaGeo || (await resolveGeoContext(req, ip));
  const pid = clipText(body.pid || req.get('x-duova-pid') || '', 64).trim();
  const roomCode = clipText(body.app?.roomCode || '', 10).toUpperCase();
  touchVisitor(req, geo, {
    pid,
    roomCode,
    device: body.device,
    isApk: body.device?.displayMode === 'apk',
  });
}

function recordBlockedAttempt({ req, geo, pid, kind, reason, detail, autoBanned }) {
  const now = Date.now();
  const v = getOrCreateVisitor(pid, geo?.ip);
  if (v) {
    v.lastSeen = now;
    v.blockedCount = (v.blockedCount || 0) + 1;
    if (kind === 'bypass' || kind === 'country_bypass') {
      v.bypassAttempts = (v.bypassAttempts || 0) + 1;
    }
    if (geo?.ip && geo.ip !== 'unknown') {
      v.lastIp = geo.ip;
      if (!Array.isArray(v.ips)) v.ips = [];
      if (!v.ips.includes(geo.ip)) {
        v.ips.unshift(geo.ip);
        if (v.ips.length > 15) v.ips.length = 15;
      }
    }
    if (geo?.countryCode && geo.countryCode !== 'LOCAL') {
      v.lastCountryCode = geo.countryCode;
      v.lastCountryName = geo.countryName || getCountryName(geo.countryCode);
    }
    if (geo?.isp || geo?.org) v.lastIsp = clipText(geo.org || geo.isp, 90);
    if (geo?.isVpn) v.isVpn = true;
    if (geo?.isProxy) v.isProxy = true;
    if (geo?.isTor) v.isTor = true;
    if (geo?.isHosting) v.isHosting = true;
    if (geo?.vpnReason) v.vpnReason = clipText(geo.vpnReason, 120);
  }

  const entry = {
    id: crypto.randomBytes(6).toString('hex'),
    ts: now,
    ip: geo?.ip || 'unknown',
    countryCode: geo?.countryCode || '',
    countryName: geo?.countryName || '',
    isp: clipText(geo?.org || geo?.isp || '', 80),
    pid: clipText(pid || '', 64),
    name: clipText(v?.name || securityState.bannedUsers[pid]?.name || '', 36),
    kind: clipText(kind, 24),
    reason: clipText(reason, 140),
    detail: clipText(detail || geo?.vpnReason || '', 160),
    path: clipText(req?.originalUrl || req?.url || '/', 80),
    ua: clipText(req?.get?.('user-agent') || '', 120),
    autoBanned: Boolean(autoBanned),
  };

  securityState.blockedLog.unshift(entry);
  if (securityState.blockedLog.length > 400) {
    securityState.blockedLog.length = 400;
  }
  scheduleSecuritySave();
  recordServerEvent('auth', `access_blocked_${kind}`, {
    severity: kind === 'bypass' || kind === 'country_bypass' || kind === 'vpn' ? 'warn' : 'info',
    pid: entry.pid,
    countryCode: entry.countryCode,
    ip: entry.ip,
    autoBanned: entry.autoBanned,
  });
}

export function banUser(pid, { name = '', reason = 'Banni par l’administrateur', kind = 'manual', banIp = false, ip = '', roomsStore = null } = {}) {
  const cleanPid = clipText(String(pid || '').trim(), 64);
  if (!cleanPid || isProtoUnsafeKey(cleanPid)) return null;
  const visitor = Object.hasOwn(securityState.visitors, cleanPid) ? securityState.visitors[cleanPid] : null;
  const effectiveIp = normalizeIp(ip || visitor?.lastIp || '');
  const now = Date.now();
  const ips = [];
  if (effectiveIp && effectiveIp !== 'unknown') ips.push(effectiveIp);
  for (const vip of visitor?.ips || []) {
    if (vip && !ips.includes(vip)) ips.push(vip);
  }

  const entry = {
    pid: cleanPid,
    name: clipText(name || visitor?.name || '', 36),
    reason: clipText(reason || 'Banni par l’administrateur', 140),
    kind: clipText(kind || 'manual', 24),
    bannedAt: now,
    lastIp: effectiveIp !== 'unknown' ? effectiveIp : '',
    lastCountryCode: visitor?.lastCountryCode || '',
    ips: ips.slice(0, 15),
  };
  securityState.bannedUsers[cleanPid] = entry;

  if (banIp) {
    for (const targetIp of ips) {
      if (targetIp && targetIp !== 'unknown' && !isPrivateIp(targetIp) && !isIpWhitelisted(targetIp)) {
        banIpRule(targetIp, {
          reason: `IP liée à l’utilisateur banni (${entry.name || cleanPid.slice(0, 8)})`,
          kind: kind === 'country_bypass' ? 'country_bypass' : 'manual',
          countryCode: visitor?.lastCountryCode || '',
          isp: visitor?.lastIsp || '',
          roomsStore,
        });
      }
    }
  }

  roomsStore?.kickBannedConnections?.(cleanPid, banIp ? effectiveIp : '');
  persistSecurityNow();
  recordServerEvent('auth', 'admin_ban_user', { severity: 'warn', pid: cleanPid, banIp: Boolean(banIp) });
  return entry;
}

export function unbanUser(pid) {
  const cleanPid = clipText(String(pid || '').trim(), 64);
  if (!cleanPid || isProtoUnsafeKey(cleanPid) || !Object.hasOwn(securityState.bannedUsers, cleanPid)) return false;
  delete securityState.bannedUsers[cleanPid];
  const v = Object.hasOwn(securityState.visitors, cleanPid) ? securityState.visitors[cleanPid] : null;
  if (v) {
    v.blockedCountryAt = 0;
    v.evadedFromCountry = '';
    v.evadedFromIp = '';
    v.linkedBannedIp = '';
  }
  persistSecurityNow();
  recordServerEvent('auth', 'admin_unban_user', { pid: cleanPid });
  return true;
}

export function banIpRule(target, { reason = 'IP bannie par l’administrateur', kind = 'manual', countryCode = '', isp = '', expiresAt = null, roomsStore = null } = {}) {
  const cleanTarget = String(target || '').trim();
  if (!cleanTarget || !isValidIpOrCidr(cleanTarget) || isProtoUnsafeKey(cleanTarget)) return null;
  const normalizedTarget = cleanTarget.includes('/')
    ? `${normalizeIp(cleanTarget.split('/')[0])}/${cleanTarget.split('/')[1]}`
    : normalizeIp(cleanTarget);

  const existing = Object.hasOwn(securityState.manualIpBans, normalizedTarget) ? securityState.manualIpBans[normalizedTarget] : null;
  const entry = {
    id: existing?.id || crypto.createHash('sha1').update(normalizedTarget).digest('hex').slice(0, 12),
    target: normalizedTarget,
    reason: clipText(reason || 'IP bannie', 140),
    kind: ['manual', 'vpn', 'bypass', 'country_bypass'].includes(kind) ? kind : 'manual',
    countryCode: clipText(countryCode || existing?.countryCode || '', 8).toUpperCase(),
    isp: clipText(isp || existing?.isp || '', 80),
    createdAt: existing?.createdAt || Date.now(),
    expiresAt: Number.isFinite(expiresAt) && expiresAt > Date.now() ? expiresAt : null,
    hits: existing?.hits || 0,
  };
  securityState.manualIpBans[normalizedTarget] = entry;
  roomsStore?.kickBannedConnections?.('', normalizedTarget);
  persistSecurityNow();
  return entry;
}

export function unbanIpRule(targetOrId) {
  const raw = String(targetOrId || '').trim();
  if (!raw) return false;
  if (!isProtoUnsafeKey(raw) && Object.hasOwn(securityState.manualIpBans, raw)) {
    delete securityState.manualIpBans[raw];
    persistSecurityNow();
    return true;
  }
  for (const [k, rule] of Object.entries(securityState.manualIpBans)) {
    if (rule && (rule.id === raw || rule.target === raw)) {
      delete securityState.manualIpBans[k];
      persistSecurityNow();
      return true;
    }
  }
  return false;
}

export function addWhitelistedIp(target, note = '') {
  const clean = String(target || '').trim();
  if (!clean || !isValidIpOrCidr(clean)) return null;
  const normalized = clean.includes('/')
    ? `${normalizeIp(clean.split('/')[0])}/${clean.split('/')[1]}`
    : normalizeIp(clean);
  securityState.whitelistedIps = securityState.whitelistedIps.filter((w) => w.target !== normalized);
  const entry = { target: normalized, note: clipText(note, 80), createdAt: Date.now() };
  securityState.whitelistedIps.unshift(entry);
  if (Object.hasOwn(securityState.manualIpBans, normalized)) {
    delete securityState.manualIpBans[normalized];
  }
  persistSecurityNow();
  return entry;
}

export function removeWhitelistedIp(target) {
  const clean = String(target || '').trim();
  const prev = securityState.whitelistedIps.length;
  securityState.whitelistedIps = securityState.whitelistedIps.filter((w) => w.target !== clean);
  if (securityState.whitelistedIps.length === prev) return false;
  persistSecurityNow();
  return true;
}

export function banCountry(code, reason = 'Pays bloqué par l’administrateur') {
  const cc = String(code || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc) && cc !== 'T1') return null;
  if (isProtoUnsafeKey(cc)) return null;
  const entry = {
    code: cc,
    name: getCountryName(cc),
    reason: clipText(reason || 'Pays bloqué par l’administrateur', 140),
    createdAt: Date.now(),
  };
  securityState.countryPolicy.bannedCountries[cc] = entry;
  persistSecurityNow();
  recordServerEvent('auth', 'admin_ban_country', { severity: 'warn', countryCode: cc });
  return entry;
}

export function unbanCountry(code) {
  const cc = String(code || '').trim().toUpperCase();
  if (!cc || isProtoUnsafeKey(cc) || !Object.hasOwn(securityState.countryPolicy.bannedCountries, cc)) return false;
  delete securityState.countryPolicy.bannedCountries[cc];
  persistSecurityNow();
  recordServerEvent('auth', 'admin_unban_country', { countryCode: cc });
  return true;
}

export function updateCountryPolicy({ mode, allowedCountries } = {}) {
  if (mode === 'blocklist' || mode === 'allowlist') {
    securityState.countryPolicy.mode = mode;
  }
  if (Array.isArray(allowedCountries)) {
    securityState.countryPolicy.allowedCountries = [...new Set(
      allowedCountries
        .map((c) => String(c || '').trim().toUpperCase())
        .filter((c) => /^[A-Z]{2}$/.test(c))
    )];
  }
  persistSecurityNow();
  return securityState.countryPolicy;
}

export function updateVpnPolicy(patch = {}) {
  const vp = securityState.vpnPolicy;
  if (['autoban', 'block', 'off'].includes(patch.mode)) vp.mode = patch.mode;
  if (patch.blockVpn !== undefined) vp.blockVpn = Boolean(patch.blockVpn);
  if (patch.blockProxy !== undefined) vp.blockProxy = Boolean(patch.blockProxy);
  if (patch.blockTor !== undefined) vp.blockTor = Boolean(patch.blockTor);
  if (patch.blockHosting !== undefined) vp.blockHosting = Boolean(patch.blockHosting);
  if (patch.autoBanBypass !== undefined) vp.autoBanBypass = Boolean(patch.autoBanBypass);
  if (patch.blockSpoofedHeaders !== undefined) vp.blockSpoofedHeaders = Boolean(patch.blockSpoofedHeaders);
  persistSecurityNow();
  return vp;
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function sendAccessDenied(req, res, { kind, message, detail = '', countryCode = '', autoBanned = false }) {
  const fullPath = req.originalUrl || req.url || '';
  if (fullPath.startsWith('/api/')) {
    return res.status(403).json({
      error: message,
      blocked: true,
      accessBlocked: true,
      kind,
      countryCode,
      autoBanned,
    });
  }
  const subtitle = detail ? `<p class="sub">${escapeHtml(detail)}</p>` : '';
  const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Accès restreint — DUOVA</title>
<style>
  :root{color-scheme:light dark;--bg:#0d0d10;--card:#17171c;--txt:#f4f2ed;--mut:#9e998f;--ko:#eb675d;--bdr:rgba(255,255,255,.12)}
  @media(prefers-color-scheme:light){:root{--bg:#f4f1ec;--card:#fff;--txt:#1c1916;--mut:#635c53;--ko:#b83830;--bdr:rgba(28,25,22,.12)}}
  *{box-sizing:border-box}html,body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:20px;background:var(--bg);color:var(--txt);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
  .box{max-width:440px;width:100%;background:var(--card);border:1px solid var(--bdr);border-radius:18px;padding:28px 24px;text-align:center;box-shadow:0 20px 44px -18px rgba(0,0,0,.45)}
  .badge{display:inline-block;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:700;background:rgba(235,103,93,.15);color:var(--ko);margin-bottom:14px}
  h1{margin:0 0 10px;font-size:21px;line-height:1.25}
  p{margin:0;color:var(--mut);font-size:14px;line-height:1.5}
  .sub{margin-top:10px;font-size:12.5px;opacity:.85}
</style>
</head>
<body>
<main class="box" role="main">
  <span class="badge">Accès bloqué</span>
  <h1>Accès à DUOVA refusé</h1>
  <p>${escapeHtml(message)}</p>
  ${subtitle}
</main>
</body>
</html>`;
  return res.status(403).type('html').send(html);
}

function isProtectedPath(rawPath) {
  const p = String(rawPath || '/').split('?')[0];
  if (p === '/healthz' || p === '/api/version') return false;
  if (ADMIN_PATH && (p === ADMIN_PATH || p.startsWith(`${ADMIN_PATH}/`))) return false;
  if (ADMIN_API_BASE && (p === ADMIN_API_BASE || p.startsWith(`${ADMIN_API_BASE}/`))) return false;
  if (p.startsWith('/api/')) return true;
  if (p === '/' || p === '/ludo' || p === '/ludo/' || p === '/pool' || p === '/pool/' || p === '/download' || p === '/download/' || p === '/apk' || p === '/apk/') return true;
  // Extensionless paths fall back to serveApp in server.js
  if (!/\.[a-z0-9]{1,8}$/i.test(p)) return true;
  return false;
}

export function enforceAccessControl(getRoomsStore) {
  return async (req, res, next) => {
    const reqPath = req.path || req.originalUrl || '/';
    if (!isProtectedPath(reqPath)) return next();

    const ip = getClientIp(req);
    const geo = await resolveGeoContext(req, ip, { skipNetwork: true });
    req.duovaGeo = geo;

    const pid = clipText(req.get('x-duova-pid') || req.body?.pid || '', 64).trim();
    const isApk = req.get('x-duova-apk') === '1' || /DuovaNative/i.test(req.get('user-agent') || '');
    const whitelisted = isIpWhitelisted(geo.ip);
    const vp = securityState.vpnPolicy;
    const cp = securityState.countryPolicy;
    const roomsStore = typeof getRoomsStore === 'function' ? getRoomsStore() : null;

    // 1. Check banned user (always enforced even if IP is whitelisted or changed)
    if (pid && !isProtoUnsafeKey(pid) && Object.hasOwn(securityState.bannedUsers, pid)) {
      const ban = securityState.bannedUsers[pid];
      const knownIps = Array.isArray(ban.ips) ? ban.ips : (ban.lastIp ? [ban.lastIp] : []);
      const isNewBypassIp = Boolean(geo.ip && geo.ip !== 'unknown' && knownIps.length > 0 && !knownIps.includes(geo.ip));
      let autoBanned = false;
      if (isNewBypassIp && vp.autoBanBypass && !whitelisted && !geo.isPrivate && !findMatchingIpBan(geo.ip)) {
        banIpRule(geo.ip, {
          reason: `Contournement IP par utilisateur banni (${ban.name || pid.slice(0, 8)})`,
          kind: 'bypass',
          countryCode: geo.countryCode,
          isp: geo.org || geo.isp,
          roomsStore,
        });
        autoBanned = true;
      }
      recordBlockedAttempt({
        req,
        geo,
        pid,
        kind: autoBanned ? 'bypass' : 'banned_user',
        reason: ban.reason || 'Compte restreint par l’administrateur.',
        autoBanned,
      });
      return sendAccessDenied(req, res, {
        kind: autoBanned ? 'bypass' : 'banned_user',
        message: 'Ton accès à DUOVA a été restreint par l’administrateur.',
        countryCode: geo.countryCode,
        autoBanned,
      });
    }

    // 2. Check banned IP / CIDR rule (unless whitelisted)
    const matchedIpBan = !whitelisted ? findMatchingIpBan(geo.ip) : null;
    if (matchedIpBan) {
      matchedIpBan.hits = (matchedIpBan.hits || 0) + 1;
      if (pid && !isProtoUnsafeKey(pid)) {
        const v = getOrCreateVisitor(pid, geo.ip);
        if (v) v.linkedBannedIp = matchedIpBan.target;
      }
      const kind =
        matchedIpBan.kind === 'vpn' ? 'vpn' :
        matchedIpBan.kind === 'bypass' || matchedIpBan.kind === 'country_bypass' ? 'bypass' :
        'blocked_ip';
      recordBlockedAttempt({
        req,
        geo,
        pid,
        kind,
        reason: matchedIpBan.reason || 'Adresse IP bloquée.',
        detail: matchedIpBan.target,
      });
      return sendAccessDenied(req, res, {
        kind,
        message: kind === 'vpn'
          ? 'Connexion refusée : l’accès via VPN, proxy ou contournement est bloqué.'
          : 'Cette adresse IP n’est pas autorisée à accéder à DUOVA.',
        countryCode: geo.countryCode,
      });
    }

    // 3. Anti-bypass check: previously blocked country/IP user returning via new IP/country/VPN
    if (!whitelisted && vp.autoBanBypass && pid && !isProtoUnsafeKey(pid) && Object.hasOwn(securityState.visitors, pid)) {
      const v = securityState.visitors[pid];
      const now = Date.now();
      const recentCountryBlock = v.blockedCountryAt && (now - v.blockedCountryAt < 72 * 3600000);
      const switchedFromBannedCountry = Boolean(
        recentCountryBlock &&
        v.evadedFromCountry &&
        !geo.isPrivate &&
        ((geo.countryCode && geo.countryCode !== v.evadedFromCountry) || (v.evadedFromIp && geo.ip !== v.evadedFromIp))
      );
      const switchedFromBannedIp = Boolean(
        v.linkedBannedIp &&
        !geo.isPrivate &&
        geo.ip !== v.linkedBannedIp
      );

      if (switchedFromBannedCountry || switchedFromBannedIp) {
        const reason = switchedFromBannedCountry
          ? `Contournement géo-blocage (${v.evadedFromCountry} → ${geo.countryCode || geo.ip})`
          : `Contournement d’une IP bannie (${v.linkedBannedIp} → ${geo.ip})`;
        if (!geo.isPrivate && geo.ip !== 'unknown') {
          banIpRule(geo.ip, {
            reason,
            kind: switchedFromBannedCountry ? 'country_bypass' : 'bypass',
            countryCode: geo.countryCode,
            isp: geo.org || geo.isp,
            roomsStore,
          });
        }
        banUser(pid, {
          name: v.name,
          reason,
          kind: switchedFromBannedCountry ? 'country_bypass' : 'bypass',
          banIp: false,
          ip: geo.ip,
          roomsStore,
        });
        recordBlockedAttempt({
          req,
          geo,
          pid,
          kind: switchedFromBannedCountry ? 'country_bypass' : 'bypass',
          reason,
          autoBanned: true,
        });
        return sendAccessDenied(req, res, {
          kind: 'bypass',
          message: 'Tentative de contournement détectée : accès bloqué automatiquement.',
          countryCode: geo.countryCode,
          autoBanned: true,
        });
      }
    }

    // 4. Country Filter / Country Ban (Blocklist or Allowlist)
    if (!whitelisted && !geo.isPrivate && geo.countryCode && geo.countryCode !== 'LOCAL') {
      const cc = geo.countryCode;
      let countryBlocked = false;
      let countryReason = '';
      if (cp.mode === 'allowlist' && cp.allowedCountries.length > 0 && !cp.allowedCountries.includes(cc)) {
        countryBlocked = true;
        countryReason = `Pays non autorisé (${getCountryName(cc)} · ${cc})`;
      } else if (Object.hasOwn(cp.bannedCountries, cc)) {
        countryBlocked = true;
        countryReason = cp.bannedCountries[cc].reason || `Pays banni (${getCountryName(cc)} · ${cc})`;
      }
      if (countryBlocked) {
        const v = getOrCreateVisitor(pid, geo.ip);
        if (v) {
          v.blockedCountryAt = Date.now();
          v.evadedFromCountry = cc;
          v.evadedFromIp = geo.ip;
        }
        recordBlockedAttempt({
          req,
          geo,
          pid,
          kind: 'blocked_country',
          reason: countryReason,
          detail: `${getCountryName(cc)} (${cc})`,
        });
        return sendAccessDenied(req, res, {
          kind: 'blocked_country',
          message: `L’accès depuis votre pays (${getCountryName(cc)}) n’est pas autorisé.`,
          countryCode: cc,
        });
      }
    }

    // 5. Anti-VPN / Proxy / Tor / Datacenter / Spoofed Proxy Headers
    if (!whitelisted && vp.mode !== 'off') {
      const reasons = [];
      if (!geo.isPrivate) {
        if (vp.blockTor && geo.isTor) reasons.push('Réseau Tor');
        if (vp.blockVpn && geo.isVpn) reasons.push(geo.vpnReason || 'VPN détecté');
        if (vp.blockProxy && geo.isProxy) reasons.push('Proxy anonyme');
        if (vp.blockHosting && geo.isHosting) reasons.push('Serveur Datacenter / Cloud');
      }
      if (vp.blockSpoofedHeaders && geo.headerSignals?.suspicious) {
        reasons.push(...geo.headerSignals.signals);
      }

      if (reasons.length > 0) {
        const detail = [...new Set(reasons)].join(' · ');
        const shouldBanIp = vp.mode === 'autoban' && !geo.isPrivate && geo.ip !== 'unknown';
        if (shouldBanIp) {
          banIpRule(geo.ip, {
            reason: `Contournement VPN/Proxy (${detail})`,
            kind: 'vpn',
            countryCode: geo.countryCode,
            isp: geo.org || geo.isp,
            roomsStore,
          });
        }
        recordBlockedAttempt({
          req,
          geo,
          pid,
          kind: 'vpn',
          reason: 'Accès via VPN, proxy ou contournement bloqué.',
          detail,
          autoBanned: shouldBanIp,
        });
        return sendAccessDenied(req, res, {
          kind: 'vpn',
          message: 'Les connexions via VPN, proxy ou réseau d’anonymisation sont interdites sur DUOVA.',
          detail: shouldBanIp ? 'Votre adresse IP a été bloquée automatiquement.' : '',
          countryCode: geo.countryCode,
          autoBanned: shouldBanIp,
        });
      }
    }

    // Allowed: record/update visitor profile
    touchVisitor(req, geo, { pid, isApk });
    return next();
  };
}
