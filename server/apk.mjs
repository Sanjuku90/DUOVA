import fs from 'fs';
import path from 'path';
import {
  ROOT_DIR,
  DATA_DIR,
  PUBLIC_DIR,
  APP_BUILD_ID,
  APK_CACHE_FILE,
  GRADLE_APP_PATH,
} from './config.mjs';

const DEFAULT_REPO = 'Sanjuku90/DUOVA';
const CACHE_TTL_MS = 3 * 60 * 1000;
const FORCE_REFRESH_COOLDOWN_MS = 15 * 1000;

let memCache = null;
let memCacheAt = 0;
let lastForceAt = 0;
let inflightFetch = null;

function getRepoSlug() {
  const raw = String(process.env.APK_GITHUB_REPO || DEFAULT_REPO).trim();
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(raw) ? raw : DEFAULT_REPO;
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

function findLocalApk() {
  const candidates = [
    path.join(DATA_DIR, 'DUOVA.apk'),
    path.join(ROOT_DIR, 'DUOVA.apk'),
  ];
  for (const fp of candidates) {
    try {
      if (fs.existsSync(fp)) {
        const st = fs.statSync(fp);
        if (st.isFile() && st.size > 1024) {
          return { path: fp, sizeBytes: st.size, mtimeMs: st.mtimeMs };
        }
      }
    } catch {}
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

function buildManualPayload(gradle) {
  const envUrl = String(process.env.APK_DOWNLOAD_URL || '').trim();
  const local = findLocalApk();
  const repo = getRepoSlug();
  const overrideVersion = String(process.env.APK_VERSION || '').trim() || gradle.versionName;

  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    return {
      available: true,
      source: 'env',
      repo,
      versionName: overrideVersion,
      versionCode: gradle.versionCode,
      tag: `v${overrideVersion}`,
      title: `DUOVA ${overrideVersion}`,
      notes: '',
      sha256: '',
      commitSha: '',
      publishedAt: new Date().toISOString(),
      assetName: 'DUOVA.apk',
      sizeBytes: local?.sizeBytes || 0,
      sizeLabel: formatBytes(local?.sizeBytes || 0),
      downloadCount: 0,
      downloadUrl: envUrl,
      directUrl: '/api/apk/download',
      otaBuild: APP_BUILD_ID,
      checkedAt: new Date().toISOString(),
      releases: [],
    };
  }

  if (local) {
    return {
      available: true,
      source: 'local',
      repo,
      versionName: overrideVersion,
      versionCode: gradle.versionCode,
      tag: `v${overrideVersion}`,
      title: `DUOVA ${overrideVersion}`,
      notes: '',
      sha256: '',
      commitSha: '',
      publishedAt: new Date(local.mtimeMs).toISOString(),
      assetName: 'DUOVA.apk',
      sizeBytes: local.sizeBytes,
      sizeLabel: formatBytes(local.sizeBytes),
      downloadCount: 0,
      downloadUrl: '/api/apk/download',
      directUrl: '/api/apk/download',
      otaBuild: APP_BUILD_ID,
      checkedAt: new Date().toISOString(),
      releases: [],
    };
  }

  return null;
}

async function fetchGitHubReleases(repo) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'DUOVA-Server/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const token = String(process.env.GITHUB_TOKEN || '').trim();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=10`, {
    headers,
    signal: AbortSignal.timeout(6500),
  });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status}`);
  }
  const list = await res.json();
  if (!Array.isArray(list)) return [];
  return list;
}

function normalizeReleases(rawList, repo, gradle) {
  const withApk = [];
  for (const rel of rawList) {
    if (!rel || rel.draft) continue;
    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const apk =
      assets.find((a) => typeof a?.name === 'string' && a.name.toLowerCase() === 'duova.apk') ||
      assets.find((a) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.apk'));
    if (!apk || !apk.browser_download_url) continue;

    const tag = String(rel.tag_name || '').trim();
    const meta = extractMetaFromBody(rel.body, gradle.versionCode, gradle.versionName, tag);
    const publishedAt = rel.published_at || rel.created_at || apk.updated_at || new Date().toISOString();
    const digestSha = typeof apk.digest === 'string' && apk.digest.startsWith('sha256:')
      ? apk.digest.slice(7).toLowerCase()
      : '';

    withApk.push({
      id: rel.id || tag,
      tag: tag || 'latest',
      title: String(rel.name || tag || 'DUOVA Android').trim(),
      versionName: meta.versionName,
      versionCode: meta.versionCode,
      notes: meta.cleanNotes,
      sha256: digestSha || meta.sha256,
      commitSha: meta.commitSha,
      publishedAt,
      updatedAt: apk.updated_at || publishedAt,
      htmlUrl: String(rel.html_url || `https://github.com/${repo}/releases`),
      assetName: String(apk.name || 'DUOVA.apk'),
      sizeBytes: Number(apk.size) || 0,
      sizeLabel: formatBytes(apk.size),
      downloadCount: Number(apk.download_count) || 0,
      downloadUrl: String(apk.browser_download_url),
      prerelease: Boolean(rel.prerelease),
    });
  }

  withApk.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  return withApk;
}

export async function getLatestApkInfo({ force = false } = {}) {
  const gradle = readGradleVersion();
  const repo = getRepoSlug();

  const manual = buildManualPayload(gradle);
  if (manual) return manual;

  const now = Date.now();
  const canForce = force && now - lastForceAt >= FORCE_REFRESH_COOLDOWN_MS;
  if (!canForce && memCache && now - memCacheAt < CACHE_TTL_MS) {
    return { ...memCache, otaBuild: APP_BUILD_ID };
  }
  if (canForce) lastForceAt = now;

  if (!inflightFetch) {
    inflightFetch = (async () => {
      try {
        const rawList = await fetchGitHubReleases(repo);
        const releases = normalizeReleases(rawList, repo, gradle);
        const top = releases[0] || null;
        const payload = top
          ? {
              available: true,
              source: 'github',
              repo,
              versionName: top.versionName,
              versionCode: top.versionCode,
              tag: top.tag,
              title: top.title,
              notes: top.notes,
              sha256: top.sha256,
              commitSha: top.commitSha,
              publishedAt: top.updatedAt || top.publishedAt,
              htmlUrl: top.htmlUrl,
              assetName: top.assetName,
              sizeBytes: top.sizeBytes,
              sizeLabel: top.sizeLabel,
              downloadCount: top.downloadCount,
              downloadUrl: top.downloadUrl,
              directUrl: '/api/apk/download',
              otaBuild: APP_BUILD_ID,
              checkedAt: new Date().toISOString(),
              releases: releases.slice(0, 6),
            }
          : {
              available: false,
              source: 'github',
              repo,
              versionName: gradle.versionName,
              versionCode: gradle.versionCode,
              tag: '',
              title: 'DUOVA Android',
              notes: '',
              sha256: '',
              commitSha: '',
              publishedAt: '',
              htmlUrl: `https://github.com/${repo}/releases`,
              assetName: 'DUOVA.apk',
              sizeBytes: 0,
              sizeLabel: '',
              downloadCount: 0,
              downloadUrl: '',
              directUrl: '/api/apk/download',
              otaBuild: APP_BUILD_ID,
              checkedAt: new Date().toISOString(),
              releases: [],
            };
        memCache = payload;
        memCacheAt = Date.now();
        if (payload.available) saveDiskCache(payload);
        return payload;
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
        return {
          available: false,
          source: 'unavailable',
          repo,
          versionName: gradle.versionName,
          versionCode: gradle.versionCode,
          tag: '',
          title: 'DUOVA Android',
          notes: '',
          sha256: '',
          commitSha: '',
          publishedAt: '',
          htmlUrl: `https://github.com/${repo}/releases`,
          assetName: 'DUOVA.apk',
          sizeBytes: 0,
          sizeLabel: '',
          downloadCount: 0,
          downloadUrl: '',
          directUrl: '/api/apk/download',
          otaBuild: APP_BUILD_ID,
          checkedAt: new Date().toISOString(),
          releases: [],
        };
      } finally {
        inflightFetch = null;
      }
    })();
  }

  return inflightFetch;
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
    const info = await getLatestApkInfo({ force });
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return res.status(200).json(info);
  });

  app.get('/api/apk/download', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const local = findLocalApk();
    if (local && !process.env.APK_DOWNLOAD_URL) {
      return res.download(local.path, 'DUOVA.apk');
    }
    const info = await getLatestApkInfo();
    if (!info?.available || !info.downloadUrl) {
      return res.status(404).json({ error: 'Aucun fichier APK disponible pour le moment.' });
    }
    return res.redirect(302, info.downloadUrl);
  });

  app.get('/api/ota/manifest', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return res.status(200).json(getOtaManifest());
  });
}
