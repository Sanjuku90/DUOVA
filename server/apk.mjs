import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import zlib from 'zlib';
import express from 'express';
import { Readable } from 'stream';
import {
  ROOT_DIR,
  DATA_DIR,
  PUBLIC_DIR,
  APP_BUILD_ID,
  APK_CACHE_FILE,
  APK_CONFIG_FILE,
  GRADLE_APP_PATH,
} from './config.mjs';

const DEFAULT_REPO = 'Sanjuku90/DUOVA';
const CACHE_TTL_MS = 3 * 60 * 1000;
const FORCE_REFRESH_COOLDOWN_MS = 15 * 1000;
const MAX_ARCHIVE_BYTES = 120 * 1024 * 1024;
const ARTIFACT_CACHE_APK = path.join(DATA_DIR, 'duova-artifact-cache.apk');
const ARTIFACT_CACHE_META = path.join(DATA_DIR, 'duova-artifact-cache.json');

let memCache = null;
let memCacheAt = 0;
let lastForceAt = 0;
let inflightFetch = null;
let inflightWarm = null;

function getRepoSlug() {
  const raw = String(process.env.APK_GITHUB_REPO || DEFAULT_REPO).trim();
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(raw) ? raw : DEFAULT_REPO;
}

function loadApkConfig() {
  try {
    if (!fs.existsSync(APK_CONFIG_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(APK_CONFIG_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveApkConfig(cfg) {
  try {
    const tmp = `${APK_CONFIG_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cfg), { mode: 0o600 });
    fs.renameSync(tmp, APK_CONFIG_FILE);
  } catch {}
}

function getUpstreamToken(cfg = loadApkConfig()) {
  return String(process.env.GITHUB_TOKEN || cfg.upstreamToken || '').trim();
}

function readGradleVersion() {
  let versionCode = 1;
  let versionName = '1.0.0';
  try {
    if (fs.existsSync(GRADLE_APP_PATH)) {
      const txt = fs.readFileSync(GRADLE_APP_PATH, 'utf8');
      const vc = txt.match(/versionCode\s*=\s*(\d+)/);
      const vn = txt.match(/versionName\s*=\s*"([^"]+)"/);
      if (vc) versionCode = Number(vc[1]) || 1;
      if (vn) versionName = String(vn[1] || '1.0.0').trim();
    }
  } catch {
    // Keep defaults
  }
  return { versionCode, versionName };
}

function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  const mb = n / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1).replace('.', ',')} Mo`;
  const kb = n / 1024;
  return `${Math.round(kb)} Ko`;
}

function computeFileSha256(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    return crypto.createHash('sha256').update(buf).digest('hex');
  } catch {
    return '';
  }
}

export function extractApkFromZipBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22 || buf.length > MAX_ARCHIVE_BYTES) {
    return null;
  }
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) {
    return null;
  }

  let eocdOffset = -1;
  const minOff = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOff; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return null;

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > buf.length) return null;

  const entries = [];
  let cursor = cdOffset;
  for (let i = 0; i < totalEntries && cursor + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) break;
    const method = buf.readUInt16LE(cursor + 10);
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.toString('utf8', cursor + 46, cursor + 46 + nameLen);
    entries.push({ name, method, compSize, uncompSize, localOffset });
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  if (entries.some((e) => e.name === 'AndroidManifest.xml')) {
    return { kind: 'apk', buffer: buf, fileName: 'DUOVA.apk' };
  }

  const apkEntries = entries.filter(
    (e) =>
      !e.name.startsWith('__MACOSX/') &&
      !e.name.endsWith('/') &&
      e.name.toLowerCase().endsWith('.apk') &&
      e.uncompSize > 1024 &&
      e.uncompSize <= MAX_ARCHIVE_BYTES
  );
  if (!apkEntries.length) return null;

  const picked =
    apkEntries.find((e) => path.basename(e.name).toLowerCase() === 'duova.apk') ||
    apkEntries[0];

  const lo = picked.localOffset;
  if (lo + 30 > buf.length || buf.readUInt32LE(lo) !== 0x04034b50) return null;
  const lNameLen = buf.readUInt16LE(lo + 26);
  const lExtraLen = buf.readUInt16LE(lo + 28);
  const dataStart = lo + 30 + lNameLen + lExtraLen;
  const dataEnd = dataStart + picked.compSize;
  if (dataEnd > buf.length) return null;

  const compressed = buf.subarray(dataStart, dataEnd);
  let out = null;
  if (picked.method === 0) {
    out = Buffer.from(compressed);
  } else if (picked.method === 8) {
    out = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_ARCHIVE_BYTES });
  } else {
    return null;
  }

  if (!out || out.length < 1024 || out[0] !== 0x50 || out[1] !== 0x4b) {
    return null;
  }

  return { kind: 'extracted', buffer: out, fileName: path.basename(picked.name) || 'DUOVA.apk' };
}

function extractMetaFromBody(body, fallbackCode, fallbackName, tag) {
  const text = String(body || '');
  let versionCode = fallbackCode;
  let versionName = fallbackName;
  let sha256 = '';
  let commitSha = '';

  const markerMatch = text.match(/<!--\s*duova:([^>]+)-->/i);
  if (markerMatch) {
    const pairs = markerMatch[1].split(';');
    for (const pair of pairs) {
      const [k, v] = pair.split('=').map((s) => String(s || '').trim());
      if (k === 'versionCode' && /^\d+$/.test(v)) versionCode = Number(v);
      if (k === 'versionName' && v) versionName = v;
      if (k === 'sha256' && /^[a-f0-9]{64}$/i.test(v)) sha256 = v.toLowerCase();
      if (k === 'commit' && /^[a-f0-9]{7,40}$/i.test(v)) commitSha = v.slice(0, 7);
    }
  }

  if (!sha256) {
    const shaMatch = text.match(/\b([a-f0-9]{64})\b/i);
    if (shaMatch) sha256 = shaMatch[1].toLowerCase();
  }

  if (tag && tag !== 'latest' && versionName === fallbackName) {
    const cleaned = String(tag).replace(/^v/i, '').trim();
    if (/^\d+\.\d+/.test(cleaned)) versionName = cleaned;
  }

  const cleanNotes = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\r/g, '')
    .trim()
    .slice(0, 1400);

  return { versionCode, versionName, sha256, commitSha, cleanNotes };
}

function scanDirectoryForApkOrZip(dir, depth = 0) {
  if (depth > 2) return null;
  try {
    if (!fs.existsSync(dir)) return null;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files = entries.filter((e) => e.isFile()).map((e) => e.name);

    const directApk =
      files.find((n) => n.toLowerCase() === 'duova.apk') ||
      files.find((n) => n.toLowerCase().endsWith('.apk') && n !== path.basename(ARTIFACT_CACHE_APK));
    if (directApk) {
      const full = path.join(dir, directApk);
      const st = fs.statSync(full);
      if (st.size > 1024) {
        return { path: full, sizeBytes: st.size, mtimeMs: st.mtimeMs };
      }
    }

    const zipFiles = files.filter((n) => n.toLowerCase().endsWith('.zip'));
    for (const zname of zipFiles) {
      const zpath = path.join(dir, zname);
      const st = fs.statSync(zpath);
      if (st.size < 1024 || st.size > MAX_ARCHIVE_BYTES) continue;
      try {
        const raw = fs.readFileSync(zpath);
        const extracted = extractApkFromZipBuffer(raw);
        if (extracted && extracted.buffer) {
          const dest = path.join(DATA_DIR, 'DUOVA.apk');
          const tmp = `${dest}.${process.pid}.tmp`;
          fs.writeFileSync(tmp, extracted.buffer, { mode: 0o600 });
          fs.renameSync(tmp, dest);
          const dstStat = fs.statSync(dest);
          return { path: dest, sizeBytes: dstStat.size, mtimeMs: dstStat.mtimeMs };
        }
      } catch {
        // Ignore non-APK zips
      }
    }

    if (depth < 2) {
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (
          entry.name.startsWith('.') ||
          entry.name === 'node_modules' ||
          entry.name === 'test' ||
          entry.name === 'scripts' ||
          entry.name === 'console'
        ) {
          continue;
        }
        const nested = scanDirectoryForApkOrZip(path.join(dir, entry.name), depth + 1);
        if (nested) return nested;
      }
    }
  } catch {
    // Ignore unreadable dirs
  }
  return null;
}

function findLocalApk() {
  const directCandidates = [
    path.join(DATA_DIR, 'DUOVA.apk'),
    path.join(ROOT_DIR, 'DUOVA.apk'),
    '/var/data/DUOVA.apk',
  ];
  for (const fp of directCandidates) {
    try {
      if (fs.existsSync(fp)) {
        const st = fs.statSync(fp);
        if (st.isFile() && st.size > 1024) {
          return { path: fp, sizeBytes: st.size, mtimeMs: st.mtimeMs };
        }
      }
    } catch {}
  }

  const searchDirs = [
    DATA_DIR,
    '/var/data',
    ROOT_DIR,
    PUBLIC_DIR,
    path.join(ROOT_DIR, 'android', 'app', 'build', 'outputs', 'apk', 'release'),
    path.join(ROOT_DIR, 'android', 'app', 'build', 'outputs', 'apk', 'debug'),
  ];
  const seen = new Set();
  for (const d of searchDirs) {
    const resolved = path.resolve(d);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    const hit = scanDirectoryForApkOrZip(resolved);
    if (hit) return hit;
  }
  return null;
}

function loadDiskCache() {
  try {
    if (!fs.existsSync(APK_CACHE_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(APK_CACHE_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {}
  return null;
}

function saveDiskCache(payload) {
  try {
    const tmp = `${APK_CACHE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), { mode: 0o600 });
    fs.renameSync(tmp, APK_CACHE_FILE);
  } catch {}
}

function invalidateApkCache() {
  memCache = null;
  memCacheAt = 0;
  lastForceAt = 0;
  try {
    if (fs.existsSync(APK_CACHE_FILE)) fs.unlinkSync(APK_CACHE_FILE);
  } catch {}
}

function buildManualPayload(gradle, cfg) {
  const envUrl = String(process.env.APK_DOWNLOAD_URL || cfg.downloadUrl || '').trim();
  const local = findLocalApk();
  const overrideVersion = String(process.env.APK_VERSION || cfg.versionName || '').trim() || gradle.versionName;
  const overrideCode = Number(cfg.versionCode) || gradle.versionCode;

  if (local && !process.env.APK_DOWNLOAD_URL && !cfg.preferRemoteUrl) {
    const localSha = cfg.localSha256 && cfg.localSizeBytes === local.sizeBytes
      ? cfg.localSha256
      : computeFileSha256(local.path);
    return {
      available: true,
      _source: 'local',
      _cacheKey: localSha || `local-${local.sizeBytes}`,
      _upstreamUrl: '',
      versionName: overrideVersion,
      versionCode: overrideCode,
      tag: `v${overrideVersion}`,
      title: `DUOVA Android v${overrideVersion}`,
      notes: '',
      sha256: localSha,
      commitSha: '',
      publishedAt: new Date(local.mtimeMs).toISOString(),
      assetName: 'DUOVA.apk',
      sizeBytes: local.sizeBytes,
      sizeLabel: formatBytes(local.sizeBytes),
      downloadCount: 0,
      directUrl: '/api/apk/download',
      otaBuild: APP_BUILD_ID,
      checkedAt: new Date().toISOString(),
      history: [],
    };
  }

  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    return {
      available: true,
      _source: 'remote',
      _cacheKey: `remote-${envUrl}`,
      _upstreamUrl: envUrl,
      versionName: overrideVersion,
      versionCode: overrideCode,
      tag: `v${overrideVersion}`,
      title: `DUOVA Android v${overrideVersion}`,
      notes: '',
      sha256: String(cfg.sha256 || ''),
      commitSha: '',
      publishedAt: cfg.updatedAt || new Date().toISOString(),
      assetName: 'DUOVA.apk',
      sizeBytes: Number(cfg.sizeBytes) || 0,
      sizeLabel: formatBytes(cfg.sizeBytes || 0),
      downloadCount: 0,
      directUrl: '/api/apk/download',
      otaBuild: APP_BUILD_ID,
      checkedAt: new Date().toISOString(),
      history: [],
    };
  }

  return null;
}

async function fetchUpstreamReleases(repo, token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'DUOVA-Server/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=10`, {
    headers,
    signal: AbortSignal.timeout(6500),
  });
  if (!res.ok) {
    throw new Error(`Release feed ${res.status}`);
  }
  const list = await res.json();
  return Array.isArray(list) ? list : [];
}

async function fetchUpstreamArtifacts(repo, token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'DUOVA-Server/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`https://api.github.com/repos/${repo}/actions/artifacts?per_page=15`, {
    headers,
    signal: AbortSignal.timeout(6500),
  });
  if (!res.ok) {
    throw new Error(`Artifacts feed ${res.status}`);
  }
  const body = await res.json();
  return Array.isArray(body?.artifacts) ? body.artifacts : [];
}

function normalizeReleases(rawList, gradle) {
  const withApk = [];
  for (const rel of rawList) {
    if (!rel || rel.draft) continue;
    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const apk =
      assets.find((a) => typeof a?.name === 'string' && a.name.toLowerCase() === 'duova.apk') ||
      assets.find((a) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.apk')) ||
      assets.find((a) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.zip'));
    if (!apk || (!apk.browser_download_url && !apk.url)) continue;

    const tag = String(rel.tag_name || '').trim() || 'latest';
    const meta = extractMetaFromBody(rel.body, gradle.versionCode, gradle.versionName, tag);
    const publishedAt = rel.published_at || rel.created_at || apk.updated_at || new Date().toISOString();
    const digestSha = typeof apk.digest === 'string' && apk.digest.startsWith('sha256:')
      ? apk.digest.slice(7).toLowerCase()
      : '';

    withApk.push({
      id: String(rel.id || tag),
      tag,
      title: String(rel.name || tag || 'DUOVA Android').trim(),
      versionName: meta.versionName,
      versionCode: meta.versionCode,
      notes: meta.cleanNotes,
      sha256: digestSha || meta.sha256,
      commitSha: meta.commitSha,
      publishedAt,
      updatedAt: apk.updated_at || publishedAt,
      assetName: String(apk.name || 'DUOVA.apk').toLowerCase().endsWith('.zip') ? 'DUOVA.apk' : String(apk.name || 'DUOVA.apk'),
      sizeBytes: Number(apk.size) || 0,
      sizeLabel: formatBytes(apk.size),
      downloadCount: Number(apk.download_count) || 0,
      _upstreamAssetApiUrl: String(apk.url || ''),
      _upstreamBrowserUrl: String(apk.browser_download_url || ''),
      _isArtifactZip: String(apk.name || '').toLowerCase().endsWith('.zip'),
      prerelease: Boolean(rel.prerelease),
    });
  }

  withApk.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  return withApk;
}

export function normalizeArtifacts(rawArtifacts, gradle) {
  const list = [];
  for (const art of rawArtifacts || []) {
    if (!art || art.expired || !art.archive_download_url) continue;
    const name = String(art.name || '');
    if (!/apk|duova/i.test(name)) continue;

    const publishedAt = art.updated_at || art.created_at || new Date().toISOString();
    const headSha = String(art.workflow_run?.head_sha || '').slice(0, 7);
    const artId = String(art.id || '');
    const digestSha = typeof art.digest === 'string' && art.digest.startsWith('sha256:')
      ? art.digest.slice(7).toLowerCase()
      : '';

    list.push({
      id: `artifact-${artId}`,
      tag: `artifact-${artId}`,
      title: `DUOVA Android v${gradle.versionName}`,
      versionName: gradle.versionName,
      versionCode: gradle.versionCode,
      notes: '',
      sha256: digestSha,
      commitSha: headSha,
      publishedAt,
      updatedAt: publishedAt,
      assetName: 'DUOVA.apk',
      sizeBytes: Number(art.size_in_bytes) || 0,
      sizeLabel: formatBytes(art.size_in_bytes),
      downloadCount: 0,
      _artifactId: artId,
      _upstreamAssetApiUrl: String(art.archive_download_url),
      _upstreamBrowserUrl: '',
      _isArtifactZip: true,
      prerelease: false,
    });
  }
  list.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  return list;
}

function buildArchivedHistory(combined, top) {
  if (!top) return [];
  const seenCommits = new Set();
  if (top.commitSha) seenCommits.add(top.commitSha);
  const out = [];
  for (const item of combined) {
    if (!item || item.id === top.id) continue;
    if (item.commitSha && seenCommits.has(item.commitSha)) continue;
    if (item.commitSha) seenCommits.add(item.commitSha);
    out.push({
      id: item.id,
      title: item.title,
      versionName: item.versionName,
      versionCode: item.versionCode,
      commitSha: item.commitSha || '',
      publishedAt: item.publishedAt || item.updatedAt || '',
      assetName: item.assetName || 'DUOVA.apk',
      sizeBytes: Number(item.sizeBytes) || 0,
      sizeLabel: item.sizeLabel || '',
      archived: true,
    });
    if (out.length >= 5) break;
  }
  return out;
}

function toPublicPayload(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      available: false,
      versionName: '1.0.0',
      versionCode: 1,
      tag: '',
      title: 'DUOVA Android',
      notes: '',
      sha256: '',
      commitSha: '',
      publishedAt: '',
      assetName: 'DUOVA.apk',
      sizeBytes: 0,
      sizeLabel: '',
      directUrl: '/api/apk/download',
      otaBuild: APP_BUILD_ID,
      checkedAt: new Date().toISOString(),
      history: [],
    };
  }

  const historyList = Array.isArray(raw.history)
    ? raw.history.slice(0, 5).map((h) => ({
        id: h.id,
        title: h.title,
        versionName: h.versionName,
        versionCode: h.versionCode,
        commitSha: h.commitSha || '',
        publishedAt: h.publishedAt || '',
        assetName: h.assetName || 'DUOVA.apk',
        sizeBytes: Number(h.sizeBytes) || 0,
        sizeLabel: h.sizeLabel || '',
        archived: true,
      }))
    : [];

  return {
    available: Boolean(raw.available),
    versionName: raw.versionName || '1.0.0',
    versionCode: Number(raw.versionCode) || 1,
    tag: raw.tag || '',
    title: raw.title || 'DUOVA Android',
    notes: raw.notes || '',
    sha256: raw.sha256 || '',
    commitSha: raw.commitSha || '',
    publishedAt: raw.publishedAt || '',
    assetName: raw.assetName || 'DUOVA.apk',
    sizeBytes: Number(raw.sizeBytes) || 0,
    sizeLabel: raw.sizeLabel || '',
    directUrl: '/api/apk/download',
    otaBuild: APP_BUILD_ID,
    checkedAt: raw.checkedAt || new Date().toISOString(),
    history: historyList,
  };
}

async function fetchRenderPeerFallback() {
  if (process.env.RENDER || process.env.NODE_ENV === 'test') return null;
  const origin = String(process.env.APK_PEER_ORIGIN || 'https://duova-zeta.vercel.app').replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(origin)) return null;
  try {
    const res = await fetch(`${origin}/api/apk/latest`, {
      headers: { 'X-Duova-Apk-Hop': '1', 'User-Agent': 'DUOVA-Server/1.0' },
      signal: AbortSignal.timeout(1800),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !data.available) return null;
    return {
      available: true,
      _source: 'peer',
      _cacheKey: data.sha256 || `peer-${data.versionCode || 1}-${data.publishedAt || ''}`,
      _upstreamUrl: `${origin}/api/apk/download`,
      versionName: data.versionName || '1.0.0',
      versionCode: Number(data.versionCode) || 1,
      tag: data.tag || '',
      title: data.title || 'DUOVA Android',
      notes: data.notes || '',
      sha256: data.sha256 || '',
      commitSha: data.commitSha || '',
      publishedAt: data.publishedAt || '',
      assetName: data.assetName || 'DUOVA.apk',
      sizeBytes: Number(data.sizeBytes) || 0,
      sizeLabel: data.sizeLabel || '',
      downloadCount: 0,
      directUrl: '/api/apk/download',
      otaBuild: APP_BUILD_ID,
      checkedAt: new Date().toISOString(),
      history: Array.isArray(data.history) ? data.history : [],
    };
  } catch {
    return null;
  }
}

async function fetchWithCleanRedirect(url, headers) {
  let res = await fetch(url, {
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(45000),
  });
  if (res.status >= 300 && res.status < 400) {
    const loc = res.headers.get('location');
    if (loc) {
      res = await fetch(loc, {
        headers: { 'User-Agent': 'DUOVA-Server/1.0' },
        redirect: 'follow',
        signal: AbortSignal.timeout(45000),
      });
    }
  }
  return res;
}

function getCachedApkIfValid(cacheKey) {
  if (!cacheKey) return null;
  try {
    if (!fs.existsSync(ARTIFACT_CACHE_APK) || !fs.existsSync(ARTIFACT_CACHE_META)) return null;
    const meta = JSON.parse(fs.readFileSync(ARTIFACT_CACHE_META, 'utf8'));
    if (meta?.key !== cacheKey) return null;
    const st = fs.statSync(ARTIFACT_CACHE_APK);
    if (!st.isFile() || st.size < 1024) return null;
    return { path: ARTIFACT_CACHE_APK, sizeBytes: st.size };
  } catch {
    return null;
  }
}

async function cacheApkFromUpstream(targetUrl, headers, cacheKey) {
  const existing = getCachedApkIfValid(cacheKey);
  if (existing) return existing;

  const upstream = await fetchWithCleanRedirect(targetUrl, headers);
  if (!upstream.ok || !upstream.body) {
    throw new Error(`Upstream download HTTP ${upstream.status}`);
  }
  const ab = await upstream.arrayBuffer();
  let buf = Buffer.from(ab);
  const ct = String(upstream.headers.get('content-type') || '').toLowerCase();
  if (targetUrl.toLowerCase().includes('.zip') || ct.includes('zip')) {
    const extracted = extractApkFromZipBuffer(buf);
    if (extracted && extracted.buffer) {
      buf = extracted.buffer;
    }
  }
  if (!buf || buf.length < 1024 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
    throw new Error('Invalid APK binary');
  }
  if (cacheKey) {
    try {
      const tmp = `${ARTIFACT_CACHE_APK}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, buf, { mode: 0o600 });
      fs.renameSync(tmp, ARTIFACT_CACHE_APK);
      fs.writeFileSync(ARTIFACT_CACHE_META, JSON.stringify({ key: cacheKey }), { mode: 0o600 });
    } catch {}
  }
  return { buffer: buf, sizeBytes: buf.length };
}

function scheduleWarmApkCache(payload, token) {
  if (!payload?.available || !payload._cacheKey) return;
  if (getCachedApkIfValid(payload._cacheKey)) return;
  if (inflightWarm) return;

  const targetUrl = (token && payload._upstreamAssetApiUrl) ? payload._upstreamAssetApiUrl : payload._upstreamUrl;
  if (!targetUrl) return;

  const headers = (token && payload._upstreamAssetApiUrl)
    ? { Accept: 'application/octet-stream', 'User-Agent': 'DUOVA-Server/1.0', Authorization: `Bearer ${token}` }
    : { 'User-Agent': 'DUOVA-Server/1.0', 'X-Duova-Apk-Hop': '1' };

  inflightWarm = cacheApkFromUpstream(targetUrl, headers, payload._cacheKey)
    .catch(() => {})
    .finally(() => { inflightWarm = null; });
}

async function resolveInternalApkInfo({ force = false, skipPeer = false } = {}) {
  const gradle = readGradleVersion();
  const cfg = loadApkConfig();
  const repo = getRepoSlug();
  const token = getUpstreamToken(cfg);

  const manual = buildManualPayload(gradle, cfg);
  if (manual) return manual;

  const now = Date.now();
  const canForce = force && now - lastForceAt >= FORCE_REFRESH_COOLDOWN_MS;
  if (!canForce && memCache && now - memCacheAt < CACHE_TTL_MS) {
    scheduleWarmApkCache(memCache, token);
    return { ...memCache, otaBuild: APP_BUILD_ID };
  }
  if (canForce) lastForceAt = now;

  if (!inflightFetch) {
    inflightFetch = (async () => {
      try {
        const [relRes, artRes] = await Promise.allSettled([
          fetchUpstreamReleases(repo, token),
          fetchUpstreamArtifacts(repo, token),
        ]);

        const releases = relRes.status === 'fulfilled' ? normalizeReleases(relRes.value, gradle) : [];
        const artifacts = artRes.status === 'fulfilled' ? normalizeArtifacts(artRes.value, gradle) : [];

        // Prefer Releases when timestamps are within 60s of the artifact, otherwise newest
        const combined = [...releases, ...artifacts].sort(
          (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        );

        const top = releases[0] || combined[0] || null;
        if (top) {
          const cacheKey = top.sha256 || top._artifactId || top.id;
          const payload = {
            available: true,
            _source: 'feed',
            _cacheKey: cacheKey,
            _artifactId: top._artifactId || '',
            _isArtifactZip: Boolean(top._isArtifactZip),
            _upstreamUrl: top._upstreamBrowserUrl || '',
            _upstreamAssetApiUrl: top._upstreamAssetApiUrl || '',
            versionName: top.versionName,
            versionCode: top.versionCode,
            tag: top.tag,
            title: top.title,
            notes: top.notes,
            sha256: top.sha256,
            commitSha: top.commitSha,
            publishedAt: top.updatedAt || top.publishedAt,
            assetName: top.assetName,
            sizeBytes: top.sizeBytes,
            sizeLabel: top.sizeLabel,
            downloadCount: top.downloadCount,
            directUrl: '/api/apk/download',
            otaBuild: APP_BUILD_ID,
            checkedAt: new Date().toISOString(),
            history: buildArchivedHistory(combined, top),
          };
          memCache = payload;
          memCacheAt = Date.now();
          saveDiskCache(payload);
          scheduleWarmApkCache(payload, token);
          return payload;
        }

        if (relRes.status === 'rejected' && artRes.status === 'rejected') {
          throw relRes.reason;
        }

        const emptyPayload = {
          available: false,
          _source: 'empty',
          versionName: gradle.versionName,
          versionCode: gradle.versionCode,
          tag: '',
          title: 'DUOVA Android',
          notes: '',
          sha256: '',
          commitSha: '',
          publishedAt: '',
          assetName: 'DUOVA.apk',
          sizeBytes: 0,
          sizeLabel: '',
          downloadCount: 0,
          directUrl: '/api/apk/download',
          otaBuild: APP_BUILD_ID,
          checkedAt: new Date().toISOString(),
          history: [],
        };
        if (!skipPeer) {
          const peer = await fetchRenderPeerFallback();
          if (peer) {
            memCache = peer;
            memCacheAt = Date.now();
            return peer;
          }
        }
        memCache = emptyPayload;
        memCacheAt = Date.now();
        return emptyPayload;
      } catch {
        const disk = memCache || loadDiskCache();
        if (disk) {
          return {
            ...disk,
            stale: true,
            otaBuild: APP_BUILD_ID,
            checkedAt: new Date().toISOString(),
          };
        }
        if (!skipPeer) {
          const peer = await fetchRenderPeerFallback();
          if (peer) {
            memCache = peer;
            memCacheAt = Date.now();
            return peer;
          }
        }
        return {
          available: false,
          _source: 'unavailable',
          versionName: gradle.versionName,
          versionCode: gradle.versionCode,
          tag: '',
          title: 'DUOVA Android',
          notes: '',
          sha256: '',
          commitSha: '',
          publishedAt: '',
          assetName: 'DUOVA.apk',
          sizeBytes: 0,
          sizeLabel: '',
          downloadCount: 0,
          directUrl: '/api/apk/download',
          otaBuild: APP_BUILD_ID,
          checkedAt: new Date().toISOString(),
          history: [],
        };
      } finally {
        inflightFetch = null;
      }
    })();
  }

  return inflightFetch;
}

export async function getLatestApkInfo({ force = false, skipPeer = false } = {}) {
  const internal = await resolveInternalApkInfo({ force, skipPeer });
  return toPublicPayload(internal);
}

export function getOtaManifest() {
  const files = ['/', '/ludo', '/pool'];
  const walk = (dir, relBase) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      const rel = relBase ? `${relBase}/${entry.name}` : `/${entry.name}`;
      if (entry.isDirectory()) {
        if (rel === '/assets/aistudio' || rel === '/apk-dl') continue;
        walk(full, rel);
      } else if (entry.isFile()) {
        if (entry.name === 'sw.js' || entry.name.startsWith('google-services')) continue;
        files.push(rel);
      }
    }
  };
  walk(PUBLIC_DIR, '');
  files.sort();
  return { build: APP_BUILD_ID, files };
}

export function registerApkRoutes(app) {
  app.get('/api/apk/latest', async (req, res) => {
    const force = req.query.refresh === '1';
    const skipPeer = req.get('x-duova-apk-hop') === '1';
    const info = await getLatestApkInfo({ force, skipPeer });
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return res.status(200).json(info);
  });

  app.get('/api/apk/download', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const skipPeer = req.get('x-duova-apk-hop') === '1';
    const cfg = loadApkConfig();
    const local = findLocalApk();
    if (local && !process.env.APK_DOWNLOAD_URL && !cfg.preferRemoteUrl) {
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      return res.download(local.path, 'DUOVA.apk');
    }

    const internal = await resolveInternalApkInfo({ skipPeer });
    if (!internal?.available) {
      return res.status(404).json({ error: 'Aucun fichier APK disponible pour le moment.' });
    }

    const cacheKey = internal._cacheKey || internal.sha256 || internal._artifactId || internal.tag || 'latest';
    const cached = getCachedApkIfValid(cacheKey);
    if (cached) {
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      return res.download(cached.path, 'DUOVA.apk');
    }

    const token = getUpstreamToken(cfg);
    const assetApiUrl = internal._upstreamAssetApiUrl || '';
    const browserUrl = internal._upstreamUrl || '';

    try {
      const targetUrl = (token && assetApiUrl) ? assetApiUrl : browserUrl;
      if (!targetUrl) {
        return res.status(404).json({ error: 'Aucun fichier APK disponible pour le moment.' });
      }
      const headers = (token && assetApiUrl)
        ? { Accept: 'application/octet-stream', 'User-Agent': 'DUOVA-Server/1.0', Authorization: `Bearer ${token}` }
        : { 'User-Agent': 'DUOVA-Server/1.0', 'X-Duova-Apk-Hop': '1' };

      const result = await cacheApkFromUpstream(targetUrl, headers, cacheKey);
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      if (result.path) {
        return res.download(result.path, 'DUOVA.apk');
      }
      res.setHeader('Content-Disposition', 'attachment; filename="DUOVA.apk"');
      res.setHeader('Content-Length', String(result.sizeBytes));
      return res.end(result.buffer);
    } catch {
      if (!res.headersSent) {
        return res.status(502).json({ error: 'Téléchargement temporairement indisponible.' });
      }
    }
  });

  app.get('/api/ota/manifest', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return res.status(200).json(getOtaManifest());
  });
}

export function registerApkAdminRoutes(app, { requireAdmin, ADMIN_API_BASE }) {
  app.get(`${ADMIN_API_BASE}/apk`, requireAdmin, async (_req, res) => {
    const cfg = loadApkConfig();
    const local = findLocalApk();
    const publicInfo = await getLatestApkInfo({ force: false });
    return res.json({
      ...publicInfo,
      hasLocalFile: Boolean(local),
      localSizeBytes: local?.sizeBytes || 0,
      hasCustomUrl: Boolean(cfg.downloadUrl),
      customUrl: cfg.downloadUrl || '',
      hasToken: Boolean(getUpstreamToken(cfg)),
      preferRemoteUrl: Boolean(cfg.preferRemoteUrl),
    });
  });

  app.post(
    `${ADMIN_API_BASE}/apk/upload`,
    requireAdmin,
    express.raw({
      type: ['application/octet-stream', 'application/vnd.android.package-archive', 'application/zip', 'application/x-zip-compressed'],
      limit: '95mb',
    }),
    async (req, res) => {
      const rawBuf = req.body;
      if (!Buffer.isBuffer(rawBuf) || rawBuf.length < 4096) {
        return res.status(400).json({ error: 'Fichier APK ou ZIP invalide ou vide.' });
      }
      if (rawBuf[0] !== 0x50 || rawBuf[1] !== 0x4b) {
        return res.status(400).json({ error: 'Le fichier envoyé n’est ni un .apk ni une archive .zip valide.' });
      }

      const extracted = extractApkFromZipBuffer(rawBuf);
      if (!extracted || !extracted.buffer) {
        return res.status(400).json({ error: 'Aucun fichier .apk trouvé dans cette archive.' });
      }
      const apkBuf = extracted.buffer;

      const dest = path.join(DATA_DIR, 'DUOVA.apk');
      const tmp = `${dest}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, apkBuf, { mode: 0o600 });
      fs.renameSync(tmp, dest);

      const sha256 = crypto.createHash('sha256').update(apkBuf).digest('hex');
      const cfg = loadApkConfig();
      const rawVer = String(req.headers['x-duova-apk-version'] || '').trim();
      const rawCode = Number(req.headers['x-duova-apk-code'] || 0);
      if (rawVer) cfg.versionName = rawVer.slice(0, 32);
      if (Number.isInteger(rawCode) && rawCode > 0) cfg.versionCode = rawCode;
      cfg.localSha256 = sha256;
      cfg.localSizeBytes = apkBuf.length;
      cfg.preferRemoteUrl = false;
      cfg.updatedAt = new Date().toISOString();
      saveApkConfig(cfg);
      invalidateApkCache();

      const info = await getLatestApkInfo({ force: true });
      return res.status(201).json({ ok: true, extractedFromZip: extracted.kind === 'extracted', info });
    }
  );

  app.post(`${ADMIN_API_BASE}/apk/config`, requireAdmin, async (req, res) => {
    const cfg = loadApkConfig();
    const body = req.body || {};

    if (typeof body.downloadUrl === 'string') {
      const url = body.downloadUrl.trim();
      if (url && !/^https?:\/\//i.test(url)) {
        return res.status(400).json({ error: 'URL invalide (http:// ou https:// requis).' });
      }
      cfg.downloadUrl = url;
      if (url) cfg.preferRemoteUrl = true;
    }
    if (typeof body.versionName === 'string') {
      cfg.versionName = body.versionName.trim().slice(0, 32);
    }
    if (body.versionCode !== undefined && body.versionCode !== '') {
      const code = Number(body.versionCode);
      if (Number.isInteger(code) && code > 0) cfg.versionCode = code;
    }
    if (typeof body.upstreamToken === 'string') {
      cfg.upstreamToken = body.upstreamToken.trim();
    }
    if (typeof body.preferRemoteUrl === 'boolean') {
      cfg.preferRemoteUrl = body.preferRemoteUrl;
    }
    cfg.updatedAt = new Date().toISOString();
    saveApkConfig(cfg);
    invalidateApkCache();

    const info = await getLatestApkInfo({ force: true });
    return res.json({ ok: true, info });
  });

  app.delete(`${ADMIN_API_BASE}/apk/local`, requireAdmin, async (_req, res) => {
    const dest = path.join(DATA_DIR, 'DUOVA.apk');
    try {
      if (fs.existsSync(dest)) fs.unlinkSync(dest);
    } catch {}
    const cfg = loadApkConfig();
    delete cfg.localSha256;
    delete cfg.localSizeBytes;
    saveApkConfig(cfg);
    invalidateApkCache();
    const info = await getLatestApkInfo({ force: true });
    return res.json({ ok: true, info });
  });
}
