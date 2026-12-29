import fs from 'fs';
import crypto from 'crypto';
import {
  TELEMETRY_FILE,
  ADMIN_AUTH_FILE,
  ADMIN_API_BASE,
  SERVER_START_TIME,
  DAY_MS,
  atomicWriteObj,
  getDiskStorageStats,
} from './config.mjs';

export const pushStats = { sent: 0, expiredCleaned: 0, failed: 0 };
export const adminListeners = new Set();
export const adminSseTickets = new Map();

export const telemetryStore = {
  issues: {},
  events: [],
  devices: {},
  vitals: [],
  apiLatencies: [],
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
      if (Array.isArray(savedTel.vitals)) {
        telemetryStore.vitals = savedTel.vitals.slice(-400);
      }
      if (Array.isArray(savedTel.apiLatencies)) {
        telemetryStore.apiLatencies = savedTel.apiLatencies.slice(-400);
      }
    }
  }
} catch {
  // Ignore corrupted telemetry cache on boot
}

export const apiProfiler = {
  totalRequests: 0,
  status2xx: 0,
  status4xx: 0,
  status5xx: 0,
  latencies: [],
  routes: Object.create(null),
};

function normalizeApiRoute(method, rawPath) {
  const clean = String(rawPath || '/').split('?')[0]
    .replace(/^\/api\/rooms\/[A-Za-z0-9]{4,8}\//, '/api/rooms/:code/')
    .replace(/^\/api\/rooms\/[A-Za-z0-9]{4,8}$/, '/api/rooms/:code')
    .replace(/^\/api\/transfer\/[A-Za-z0-9]{4,10}$/, '/api/transfer/:code');
  return `${String(method || 'GET').toUpperCase()} ${clean}`.slice(0, 72);
}

export function recordApiRequest(method, rawPath, statusCode, durationMs) {
  const ms = Math.max(0, Math.round(durationMs));
  apiProfiler.totalRequests += 1;
  if (statusCode >= 500) apiProfiler.status5xx += 1;
  else if (statusCode >= 400) apiProfiler.status4xx += 1;
  else apiProfiler.status2xx += 1;

  apiProfiler.latencies.push(ms);
  if (apiProfiler.latencies.length > 500) apiProfiler.latencies.shift();

  const routeKey = normalizeApiRoute(method, rawPath);
  if (routeKey === '__proto__' || routeKey === 'constructor' || routeKey === 'prototype') return;
  let r = Object.hasOwn(apiProfiler.routes, routeKey) ? apiProfiler.routes[routeKey] : null;
  if (!r) {
    if (Object.keys(apiProfiler.routes).length > 50) return;
    r = { route: routeKey, count: 0, errors: 0, maxMs: 0, latencies: [] };
    apiProfiler.routes[routeKey] = r;
  }
  r.count += 1;
  if (statusCode >= 400) r.errors += 1;
  if (ms > r.maxMs) r.maxMs = ms;
  r.latencies.push(ms);
  if (r.latencies.length > 200) r.latencies.shift();
}

export function percentile(arr, p) {
  if (!arr || !arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function summarizeProfiler(prof) {
  const lats = prof.latencies || [];
  const avgMs = lats.length ? Math.round(lats.reduce((a, b) => a + b, 0) / lats.length) : 0;
  const p95Ms = percentile(lats, 95);
  const routes = Object.values(prof.routes || {}).map((r) => ({
    route: r.route,
    count: r.count,
    errors: r.errors,
    avgMs: r.latencies.length ? Math.round(r.latencies.reduce((a, b) => a + b, 0) / r.latencies.length) : 0,
    p95Ms: percentile(r.latencies, 95),
    maxMs: r.maxMs,
  })).sort((a, b) => b.count - a.count).slice(0, 20);
  return {
    totalRequests: prof.totalRequests,
    status2xx: prof.status2xx,
    status4xx: prof.status4xx,
    status5xx: prof.status5xx,
    avgMs,
    p95Ms,
    routes,
  };
}

let telemetrySaveTimer = null;
export function persistTelemetryNow() {
  if (telemetrySaveTimer) {
    clearTimeout(telemetrySaveTimer);
    telemetrySaveTimer = null;
  }
  atomicWriteObj(TELEMETRY_FILE, telemetryStore);
}

export function scheduleTelemetrySave() {
  if (telemetrySaveTimer) return;
  telemetrySaveTimer = setTimeout(() => {
    telemetrySaveTimer = null;
    atomicWriteObj(TELEMETRY_FILE, telemetryStore);
  }, 1500);
  telemetrySaveTimer.unref?.();
}

export function pruneTelemetryRuntime(maxAgeDays = 30) {
  const now = Date.now();
  for (const [k, v] of adminSseTickets.entries()) {
    if (now >= v.exp) adminSseTickets.delete(k);
  }
  const cutoff = now - maxAgeDays * DAY_MS;
  const prevV = telemetryStore.vitals.length;
  const prevL = telemetryStore.apiLatencies.length;
  telemetryStore.vitals = telemetryStore.vitals.filter((v) => (v.ts || 0) >= cutoff);
  telemetryStore.apiLatencies = telemetryStore.apiLatencies.filter((a) => (a.ts || 0) >= cutoff);
  if (telemetryStore.vitals.length !== prevV || telemetryStore.apiLatencies.length !== prevL) {
    scheduleTelemetrySave();
  }
}

export function clipStr(v, max = 200) {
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
  const rawPerms = d.perms && typeof d.perms === 'object' && !Array.isArray(d.perms) ? d.perms : {};
  const perms = {};
  for (const k of ['notif', 'mic', 'cam']) {
    if (typeof rawPerms[k] === 'string' && rawPerms[k]) {
      perms[k] = clipStr(rawPerms[k], 16);
    }
  }
  return {
    model: safeLabel(d.model, 64, 'Inconnu'),
    brand: safeLabel(d.brand, 32, ''),
    os: safeLabel(d.os, 40, 'Inconnu'),
    browser: safeLabel(d.browser, 40, 'Inconnu'),
    displayMode: ['apk', 'pwa', 'iframe', 'browser'].includes(d.displayMode) ? d.displayMode : 'browser',
    screen: clipStr(d.screen || '', 32),
    viewport: clipStr(d.viewport || '', 24),
    dpr: Number.isFinite(d.dpr) ? Math.min(8, Math.max(0.5, Number(d.dpr))) : null,
    lang: clipStr(d.lang || '', 16),
    tz: clipStr(d.tz || '', 48),
    cores: Number.isFinite(d.cores) ? Math.min(128, Math.max(1, Math.round(d.cores))) : null,
    memory: Number.isFinite(d.memory) ? Math.min(512, Math.max(0.25, Number(d.memory))) : null,
    touchPoints: Number.isFinite(d.touchPoints) ? Math.min(32, Math.max(0, Math.round(d.touchPoints))) : null,
    network: clipStr(d.network || '', 32),
    online: d.online !== false,
    colorScheme: d.colorScheme === 'dark' ? 'dark' : d.colorScheme === 'light' ? 'light' : '',
    reducedMotion: Boolean(d.reducedMotion),
    swState: ['controlled', 'ready', 'unsupported'].includes(d.swState) ? d.swState : '',
    battery: clipStr(d.battery || '', 24),
    storageMb: clipStr(d.storageMb || '', 32),
    perms,
    ua: clipStr(d.ua || '', 240),
  };
}

export function broadcastAdmin(payload) {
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

export function recordServerEvent(category, name, details = {}) {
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

export function recordServerCrash(title, err, meta = {}) {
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
      cores: dev.cores,
      memory: dev.memory,
      swState: dev.swState || '',
      battery: dev.battery || '',
      storageMb: dev.storageMb || '',
      perms: dev.perms || {},
      colorScheme: dev.colorScheme || '',
      network: dev.network || '',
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
  if (dev.cores) rec.cores = dev.cores;
  if (dev.memory) rec.memory = dev.memory;
  if (dev.swState) rec.swState = dev.swState;
  if (dev.battery) rec.battery = dev.battery;
  if (dev.storageMb) rec.storageMb = dev.storageMb;
  if (dev.colorScheme) rec.colorScheme = dev.colorScheme;
  if (dev.network) rec.network = dev.network;
  if (dev.perms && Object.keys(dev.perms).length) {
    rec.perms = { ...(rec.perms || {}), ...dev.perms };
  }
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

function clampMetric(v, maxVal = 600000) {
  return Number.isFinite(v) && v >= 0 && v <= maxVal ? Math.round(v) : null;
}

export function ingestClientTelemetry(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { accepted: 0 };
  const items = Array.isArray(body.items) ? body.items.slice(0, 30) : [];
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
      const crashKind = ['error', 'rejection', 'api', 'console', 'resource', 'crypto', 'media'].includes(item.crashKind) ? item.crashKind : 'error';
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
          regressed: false,
          note: '',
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
        if (issue.status === 'resolved' && severity !== 'warn') {
          issue.status = 'open';
          issue.regressed = true;
          issue.regressedAt = ts;
        }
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
        ? item.breadcrumbs.slice(-22).map((b) => ({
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
        device: { model: dev.model, brand: dev.brand, os: dev.os, browser: dev.browser, displayMode: dev.displayMode, screen: dev.screen, network: dev.network },
        meta: { message: message.slice(0, 140), source, view, issueId: fp, ...appCtx, ...sanitizeTelMeta(item.meta) },
      });
      accepted++;
    } else if (item.kind === 'vitals') {
      const clsVal = Number.isFinite(item.cls) && item.cls >= 0 && item.cls <= 100 ? Math.round(item.cls * 1000) / 1000 : 0;
      telemetryStore.vitals.push({
        ts,
        sessionId,
        pid,
        model: dev.model,
        os: dev.os,
        browser: dev.browser,
        displayMode: dev.displayMode,
        network: dev.network,
        ttfbMs: clampMetric(item.ttfbMs, 120000),
        fcpMs: clampMetric(item.fcpMs, 120000),
        lcpMs: clampMetric(item.lcpMs, 120000),
        cls: clsVal,
        loadMs: clampMetric(item.loadMs, 180000),
        longTasks: clampMetric(item.longTasks, 500) || 0,
        maxLongTaskMs: clampMetric(item.maxLongTaskMs, 60000) || 0,
      });
      if (telemetryStore.vitals.length > 400) {
        telemetryStore.vitals.splice(0, telemetryStore.vitals.length - 400);
      }
      touchDeviceTelemetry(dev, pid, sessionId, false, false);
      accepted++;
    } else if (item.kind === 'perf') {
      const dur = clampMetric(item.durationMs, 120000);
      if (dur !== null) {
        telemetryStore.apiLatencies.push({
          ts,
          path: clipStr(item.path || '', 80),
          method: clipStr(item.method || 'GET', 10),
          status: Number.isFinite(item.status) ? Math.floor(item.status) : 0,
          durationMs: dur,
          model: dev.model,
        });
        if (telemetryStore.apiLatencies.length > 400) {
          telemetryStore.apiLatencies.splice(0, telemetryStore.apiLatencies.length - 400);
        }
      }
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
        device: { model: dev.model, brand: dev.brand, os: dev.os, browser: dev.browser, displayMode: dev.displayMode, screen: dev.screen, network: dev.network },
        meta: { view, ...appCtx, ...sanitizeTelMeta(item.meta) },
      });
      accepted++;
    }
  }

  scheduleTelemetrySave();
  return { accepted };
}

export function buildAnalyticsPayload() {
  const vitals = telemetryStore.vitals || [];
  const metricSummary = (field) => {
    const vals = vitals.map((v) => v[field]).filter((n) => typeof n === 'number' && Number.isFinite(n));
    return { count: vals.length, p50: percentile(vals, 50), p75: percentile(vals, 75), p95: percentile(vals, 95) };
  };

  const designs = Object.create(null);
  const themes = Object.create(null);
  const displayModes = Object.create(null);
  const browsers = Object.create(null);
  const osList = Object.create(null);
  const categories = Object.create(null);
  const eventNames = Object.create(null);

  for (const d of Object.values(telemetryStore.devices)) {
    const dm = safeLabel(d.displayMode, 24, 'browser');
    const br = safeLabel(d.browser, 40, 'Inconnu');
    const os = safeLabel(d.os, 40, 'Inconnu');
    displayModes[dm] = (displayModes[dm] || 0) + (d.sessions?.length || 1);
    browsers[br] = (browsers[br] || 0) + (d.sessions?.length || 1);
    osList[os] = (osList[os] || 0) + (d.sessions?.length || 1);
  }
  for (const ev of telemetryStore.events) {
    const cat = safeLabel(ev.category, 24, 'app');
    const ename = safeLabel(ev.name, 64, 'event');
    categories[cat] = (categories[cat] || 0) + 1;
    eventNames[ename] = (eventNames[ename] || 0) + 1;
    if (ev.meta?.design) {
      const ds = safeLabel(ev.meta.design, 24, 'glass');
      designs[ds] = (designs[ds] || 0) + 1;
    }
    if (ev.meta?.theme) {
      const th = safeLabel(ev.meta.theme, 24, 'auto');
      themes[th] = (themes[th] || 0) + 1;
    }
  }

  const toSortedArr = (map, limit = 10) =>
    Object.entries(map)
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);

  const clientEndpointMap = Object.create(null);
  for (const sample of telemetryStore.apiLatencies || []) {
    const k = safeLabel(`${sample.method} ${sample.path}`, 72, 'GET /');
    if (!clientEndpointMap[k]) clientEndpointMap[k] = { route: k, count: 0, errors: 0, latencies: [] };
    clientEndpointMap[k].count += 1;
    if (sample.status >= 400 || sample.status === 0) clientEndpointMap[k].errors += 1;
    clientEndpointMap[k].latencies.push(sample.durationMs);
  }
  const clientApiStats = Object.values(clientEndpointMap)
    .map((r) => ({
      route: r.route,
      count: r.count,
      errors: r.errors,
      avgMs: Math.round(r.latencies.reduce((a, b) => a + b, 0) / r.latencies.length),
      p95Ms: percentile(r.latencies, 95),
    }))
    .sort((a, b) => b.p95Ms - a.p95Ms)
    .slice(0, 15);

  return {
    vitalsSummary: {
      samplesCount: vitals.length,
      ttfb: metricSummary('ttfbMs'),
      fcp: metricSummary('fcpMs'),
      lcp: metricSummary('lcpMs'),
      cls: {
        count: vitals.length,
        p50: Math.round(percentile(vitals.map((v) => (v.cls || 0) * 1000), 50)) / 1000,
        p75: Math.round(percentile(vitals.map((v) => (v.cls || 0) * 1000), 75)) / 1000,
        p95: Math.round(percentile(vitals.map((v) => (v.cls || 0) * 1000), 95)) / 1000,
      },
      load: metricSummary('loadMs'),
    },
    serverProfiler: summarizeProfiler(apiProfiler),
    clientApiStats,
    pushStats: { ...pushStats },
    distributions: {
      designs: toSortedArr(designs, 8),
      themes: toSortedArr(themes, 6),
      displayModes: toSortedArr(displayModes, 6),
      browsers: toSortedArr(browsers, 10),
      os: toSortedArr(osList, 10),
      categories: toSortedArr(categories, 12),
      topEvents: toSortedArr(eventNames, 15),
    },
  };
}

export function registerAdminRoutes(app, deps) {
  const {
    security,
    roomsStore,
  } = deps;
  const {
    rateLimit,
    getClientIp,
    getIpBlockStatus,
    recordIpFailure,
    clearIpFailures,
    sendIpBlocked,
    isAdminConfigured,
    verifyAdminPasscode,
    issueAdminToken,
    requireAdmin,
    setAdminClaimedAuth,
    getAdminClaimedAuth,
    ipBans,
    persistIpBans,
    securityState,
    persistSecurityNow,
    findMatchingIpBan,
    banUser,
    unbanUser,
    banIpRule,
    unbanIpRule,
    addWhitelistedIp,
    removeWhitelistedIp,
    banCountry,
    unbanCountry,
    updateCountryPolicy,
    updateVpnPolicy,
  } = security;
  const {
    rooms,
    roomAuth,
    profiles,
    pushSubs,
    deletedRooms,
    listeners,
    presenceState,
    sseTickets,
    lastTouchSave,
    getVapidReady,
    getRoomExpiration,
    getFreshPresence,
    purgeExpiredRooms,
    persistRooms,
    persistAuth,
    persistPush,
    persistDeleted,
    persistProfiles,
    broadcast,
  } = roomsStore;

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
    const authObj = { salt, hash, createdAt: Date.now() };
    setAdminClaimedAuth(authObj);
    atomicWriteObj(ADMIN_AUTH_FILE, authObj);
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
    const regressedOpen = openIssues.filter((i) => i.regressed);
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

    const modelStats = Object.create(null);
    for (const d of devicesList) {
      const mKey = safeLabel(d.model, 64, 'Inconnu');
      if (!modelStats[mKey]) {
        modelStats[mKey] = { model: mKey, os: d.os, sessions: 0, crashes: 0, errors: 0, events: 0 };
      }
      modelStats[mKey].sessions += (d.sessions || []).length;
      modelStats[mKey].crashes += d.crashesCount || 0;
      modelStats[mKey].errors += d.errorsCount || 0;
      modelStats[mKey].events += d.eventsCount || 0;
    }

    const lcpVals = (telemetryStore.vitals || []).map((v) => v.lcpMs).filter((n) => typeof n === 'number' && Number.isFinite(n));
    const mem = process.memoryUsage();
    const profilerSummary = summarizeProfiler(apiProfiler);
    return res.json({
      server: {
        uptimeSec: Math.floor((now - SERVER_START_TIME) / 1000),
        nodeVersion: process.version,
        rssMb: Math.round(mem.rss / 1048576),
        heapUsedMb: Math.round(mem.heapUsed / 1048576),
        vapidReady: getVapidReady(),
        roomsCount: rooms.size,
        deletedCount: deletedRooms.size,
        profilesTransferCount: profiles.size,
        pushSubsCount: pushSubsTotal,
        pushStats: { ...pushStats },
        sseCount: sseTotal,
        onlineUsers,
        ipBansCount: [...ipBans.values()].filter((v) => (v?.blockedUntil || 0) > now).length,
        bannedUsersCount: Object.keys(securityState?.bannedUsers || {}).length,
        bannedCountriesCount: Object.keys(securityState?.countryPolicy?.bannedCountries || {}).length,
        manualIpBansCount: Object.keys(securityState?.manualIpBans || {}).length,
        blockedAttemptsCount: (securityState?.blockedLog || []).length,
      },
      profiler: profilerSummary,
      kpis: {
        crashFreeRate,
        sessionsCount: uniqueSessions.size,
        openIssues: openIssues.length,
        fatalOpen: fatalOpen.length,
        regressedOpen: regressedOpen.length,
        totalIssuesOccurrences: totalIssuesCount,
        totalCrashes: totalCrashCount,
        events24h: events24h.length,
        totalEventsStored: telemetryStore.events.length,
        devicesCount: devicesList.length,
        lcpP75Ms: percentile(lcpVals, 75),
        apiP95Ms: profilerSummary.p95Ms,
      },
      timeline: buckets.map(({ label, events, errors }) => ({ label, events, errors })),
      topIssues: [...openIssues].sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0)).slice(0, 5),
      topModels: Object.values(modelStats).sort((a, b) => (b.crashes + b.errors) - (a.crashes + a.errors) || b.sessions - a.sessions).slice(0, 6),
      recentEvents: [...telemetryStore.events].slice(-18).reverse(),
    });
  });

  app.get(`${ADMIN_API_BASE}/analytics`, requireAdmin, (_req, res) => {
    return res.json(buildAnalyticsPayload());
  });

  app.get(`${ADMIN_API_BASE}/sessions`, requireAdmin, (req, res) => {
    const onlyErrors = String(req.query.errors || '') === '1';
    const q = String(req.query.q || '').trim().toLowerCase();
    const map = new Map();

    for (const ev of telemetryStore.events) {
      if (!ev.sessionId) continue;
      let s = map.get(ev.sessionId);
      if (!s) {
        s = {
          sessionId: ev.sessionId,
          pid: ev.pid || '',
          model: ev.device?.model || 'Inconnu',
          brand: ev.device?.brand || '',
          os: ev.device?.os || '',
          browser: ev.device?.browser || '',
          displayMode: ev.device?.displayMode || 'browser',
          network: ev.device?.network || '',
          startedAt: ev.ts,
          lastSeen: ev.ts,
          eventsCount: 0,
          errorsCount: 0,
          crashesCount: 0,
          views: [],
          roomCodes: [],
        };
        map.set(ev.sessionId, s);
      }
      if (!s.pid && ev.pid) s.pid = ev.pid;
      if (ev.ts < s.startedAt) s.startedAt = ev.ts;
      if (ev.ts > s.lastSeen) s.lastSeen = ev.ts;
      s.eventsCount += 1;
      if (ev.severity === 'error') s.errorsCount += 1;
      if (ev.severity === 'fatal') s.crashesCount += 1;
      const v = ev.meta?.view;
      if (v && !s.views.includes(v)) s.views.push(v);
      if (ev.roomCode && !s.roomCodes.includes(ev.roomCode)) s.roomCodes.push(ev.roomCode);
    }

    let list = [...map.values()].map((s) => ({
      ...s,
      durationSec: Math.max(0, Math.round((s.lastSeen - s.startedAt) / 1000)),
    }));
    if (onlyErrors) list = list.filter((s) => s.errorsCount > 0 || s.crashesCount > 0);
    if (q) {
      list = list.filter((s) =>
        `${s.sessionId} ${s.pid} ${s.model} ${s.os} ${s.roomCodes.join(' ')}`.toLowerCase().includes(q)
      );
    }
    list.sort((a, b) => b.lastSeen - a.lastSeen);
    return res.json({ sessions: list.slice(0, 120) });
  });

  app.get(`${ADMIN_API_BASE}/sessions/:sid`, requireAdmin, (req, res) => {
    const sid = clipStr(req.params.sid || '', 40);
    if (!sid) return res.status(400).json({ error: 'Session invalide.' });
    const events = telemetryStore.events
      .filter((e) => e.sessionId === sid)
      .sort((a, b) => (a.ts || 0) - (b.ts || 0));
    const samples = [];
    for (const iss of Object.values(telemetryStore.issues)) {
      for (const sp of iss.samples || []) {
        if (sp.sessionId === sid) {
          samples.push({ issueId: iss.id, title: iss.title, severity: iss.severity, ...sp });
        }
      }
    }
    const vitals = (telemetryStore.vitals || []).find((v) => v.sessionId === sid) || null;
    if (!events.length && !samples.length && !vitals) {
      return res.status(404).json({ error: 'Session introuvable.' });
    }
    const firstEv = events[0] || samples[0] || {};
    const lastEv = events[events.length - 1] || samples[samples.length - 1] || {};
    return res.json({
      session: {
        sessionId: sid,
        pid: firstEv.pid || lastEv.pid || '',
        device: lastEv.device || firstEv.device || null,
        startedAt: firstEv.ts || Date.now(),
        lastSeen: lastEv.ts || Date.now(),
        vitals,
        timeline: events,
        crashes: samples,
      },
    });
  });

  app.get(`${ADMIN_API_BASE}/issues`, requireAdmin, (req, res) => {
    const status = String(req.query.status || 'all');
    const severity = String(req.query.severity || 'all');
    const kind = String(req.query.kind || 'all');
    const model = String(req.query.model || '').trim().toLowerCase();
    const q = String(req.query.q || '').trim().toLowerCase();
    let list = Object.values(telemetryStore.issues);
    if (status !== 'all') list = list.filter((i) => i.status === status);
    if (severity !== 'all') list = list.filter((i) => i.severity === severity);
    if (kind !== 'all') list = list.filter((i) => i.kind === kind);
    if (model) {
      list = list.filter((i) => Object.keys(i.affectedDevices || {}).some((m) => m.toLowerCase().includes(model)));
    }
    if (q) {
      list = list.filter((i) =>
        `${i.title} ${i.message} ${i.source} ${i.note || ''} ${Object.keys(i.affectedDevices || {}).join(' ')}`.toLowerCase().includes(q)
      );
    }
    list.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
    return res.json({ issues: list });
  });

  app.get(`${ADMIN_API_BASE}/issues/:id`, requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const issue = Object.hasOwn(telemetryStore.issues, id) ? telemetryStore.issues[id] : null;
    if (!issue) return res.status(404).json({ error: 'Incident introuvable.' });
    return res.json({ issue });
  });

  app.patch(`${ADMIN_API_BASE}/issues/:id`, requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    const issue = Object.hasOwn(telemetryStore.issues, id) ? telemetryStore.issues[id] : null;
    if (!issue) return res.status(404).json({ error: 'Incident introuvable.' });
    if (req.body?.status !== undefined) {
      const nextStatus = String(req.body.status || '');
      if (!['open', 'resolved', 'ignored'].includes(nextStatus)) {
        return res.status(400).json({ error: 'Statut invalide.' });
      }
      issue.status = nextStatus;
      if (nextStatus === 'resolved') {
        issue.regressed = false;
      }
    }
    if (req.body?.note !== undefined) {
      issue.note = clipStr(req.body.note, 1000);
      issue.noteUpdatedAt = Date.now();
    }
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
    return res.json({
      rooms: roomList,
      ipBans: bans,
      storage: getDiskStorageStats(),
      pushStats: { ...pushStats },
    });
  });

  app.post(`${ADMIN_API_BASE}/rooms/:code/kick-sse`, requireAdmin, (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code) || !rooms.has(code)) {
      return res.status(404).json({ error: 'Salon introuvable.' });
    }
    const subs = listeners.get(code);
    let closed = 0;
    if (subs) {
      for (const s of [...subs]) {
        try { s.end(); } catch {}
        closed++;
      }
      listeners.delete(code);
    }
    recordServerEvent('room', 'admin_kick_sse', { roomCode: code, closed });
    return res.json({ ok: true, closed });
  });

  app.delete(`${ADMIN_API_BASE}/rooms/:code`, requireAdmin, (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code) || !rooms.has(code)) {
      return res.status(404).json({ error: 'Salon introuvable.' });
    }
    rooms.delete(code);
    roomAuth.delete(code);
    presenceState.delete(code);
    pushSubs.delete(code);
    lastTouchSave.delete(code);
    deletedRooms.set(code, { ts: Date.now(), reason: 'deleted' });
    persistRooms(code);
    persistAuth();
    persistPush();
    persistDeleted();
    broadcast(code, { type: 'deleted', reason: 'deleted' });
    recordServerEvent('room', 'admin_room_delete', { roomCode: code, severity: 'warn' });
    return res.json({ ok: true });
  });

  app.post(`${ADMIN_API_BASE}/maintenance/purge-rooms`, requireAdmin, (_req, res) => {
    const expiredRooms = purgeExpiredRooms();
    const prevProfiles = profiles.size;
    persistProfiles();
    const expiredTransfers = Math.max(0, prevProfiles - profiles.size);
    const now = Date.now();
    let expiredTickets = 0;
    for (const [k, v] of sseTickets.entries()) {
      if (now >= v.exp) { sseTickets.delete(k); expiredTickets++; }
    }
    for (const [k, v] of adminSseTickets.entries()) {
      if (now >= v.exp) { adminSseTickets.delete(k); expiredTickets++; }
    }
    persistDeleted();
    persistIpBans();
    recordServerEvent('system', 'admin_maintenance_purge', { expiredRooms, expiredTransfers, expiredTickets });
    return res.json({ ok: true, expiredRooms, expiredTransfers, expiredTickets });
  });

  app.post(`${ADMIN_API_BASE}/maintenance/prune-telemetry`, requireAdmin, (req, res) => {
    const rawDays = req.body?.maxAgeDays;
    const maxAgeDays = Number.isFinite(Number(rawDays)) ? Math.min(365, Math.max(1, Number(rawDays))) : 14;
    const cutoff = Date.now() - maxAgeDays * DAY_MS;

    const beforeEvents = telemetryStore.events.length;
    telemetryStore.events = telemetryStore.events.filter((e) => (e.ts || 0) >= cutoff);
    const beforeVitals = (telemetryStore.vitals || []).length;
    telemetryStore.vitals = (telemetryStore.vitals || []).filter((v) => (v.ts || 0) >= cutoff);
    telemetryStore.apiLatencies = (telemetryStore.apiLatencies || []).filter((a) => (a.ts || 0) >= cutoff);

    let removedIssues = 0;
    for (const [id, iss] of Object.entries(telemetryStore.issues)) {
      if ((iss.status === 'resolved' || iss.status === 'ignored') && (iss.lastSeen || 0) < cutoff) {
        delete telemetryStore.issues[id];
        removedIssues++;
      }
    }
    persistTelemetryNow();
    recordServerEvent('system', 'admin_telemetry_prune', {
      maxAgeDays,
      removedEvents: beforeEvents - telemetryStore.events.length,
      removedVitals: beforeVitals - telemetryStore.vitals.length,
      removedIssues,
    });
    return res.json({
      ok: true,
      removedEvents: beforeEvents - telemetryStore.events.length,
      removedVitals: beforeVitals - telemetryStore.vitals.length,
      removedIssues,
    });
  });

  app.post(`${ADMIN_API_BASE}/password`, requireAdmin, (req, res) => {
    if (String(process.env.ADMIN_PASSCODE || '').trim()) {
      return res.status(403).json({ error: 'Mot de passe géré par la variable serveur ADMIN_PASSCODE.' });
    }
    const currentPasscode = String(req.body?.currentPasscode || '');
    const newPasscode = String(req.body?.newPasscode || '');
    if (!verifyAdminPasscode(currentPasscode)) {
      return res.status(403).json({ error: 'Mot de passe actuel incorrect.' });
    }
    if (newPasscode.length < 8 || newPasscode.length > 128) {
      return res.status(400).json({ error: 'Le nouveau mot de passe doit contenir au moins 8 caractères.' });
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(newPasscode, salt, 64).toString('hex');
    const prev = getAdminClaimedAuth();
    const nextAuth = { salt, hash, createdAt: prev?.createdAt || Date.now(), rotatedAt: Date.now() };
    setAdminClaimedAuth(nextAuth);
    atomicWriteObj(ADMIN_AUTH_FILE, nextAuth);
    recordServerEvent('auth', 'admin_password_rotated', { severity: 'info' });
    return res.json({ ok: true });
  });

  app.delete(`${ADMIN_API_BASE}/ipbans/:key`, requireAdmin, (req, res) => {
    const key = String(req.params.key || '');
    if (!ipBans.has(key)) return res.status(404).json({ error: 'Blocage introuvable.' });
    ipBans.delete(key);
    persistIpBans();
    recordServerEvent('auth', 'admin_unban_ip', { key });
    return res.json({ ok: true });
  });

  app.get(`${ADMIN_API_BASE}/security`, requireAdmin, (req, res) => {
    const countryFilter = String(req.query.country || 'ALL').trim().toUpperCase();
    const q = String(req.query.q || '').trim().toLowerCase();
    const onlyVpn = String(req.query.onlyVpn || '') === '1';
    const onlyBanned = String(req.query.onlyBanned || '') === '1';
    const onlyApk = String(req.query.onlyApk || '') === '1';

    const bannedUsersMap = securityState.bannedUsers || {};
    const bannedCountriesMap = securityState.countryPolicy?.bannedCountries || {};
    const countryAgg = Object.create(null);

    const allVisitors = Object.values(securityState.visitors || {}).map((v) => {
      const cc = String(v.lastCountryCode || '').toUpperCase();
      if (cc && cc !== 'LOCAL') {
        if (!countryAgg[cc]) {
          countryAgg[cc] = {
            code: cc,
            name: v.lastCountryName || cc,
            visitorsCount: 0,
            blockedCount: 0,
            vpnCount: 0,
            banned: Object.hasOwn(bannedCountriesMap, cc),
          };
        }
        countryAgg[cc].visitorsCount += 1;
        countryAgg[cc].blockedCount += v.blockedCount || 0;
        if (v.isVpn || v.isProxy || v.isTor) countryAgg[cc].vpnCount += 1;
      }
      const isUserBanned = Boolean(v.pid && Object.hasOwn(bannedUsersMap, v.pid));
      const ipBanRule = v.lastIp ? findMatchingIpBan(v.lastIp) : null;
      return {
        ...v,
        banned: isUserBanned,
        banInfo: isUserBanned ? bannedUsersMap[v.pid] : null,
        ipBanned: Boolean(ipBanRule),
        ipBanRule: ipBanRule ? { target: ipBanRule.target, kind: ipBanRule.kind, reason: ipBanRule.reason } : null,
      };
    });

    for (const [cc, info] of Object.entries(bannedCountriesMap)) {
      if (!countryAgg[cc]) {
        countryAgg[cc] = {
          code: cc,
          name: info.name || cc,
          visitorsCount: 0,
          blockedCount: 0,
          vpnCount: 0,
          banned: true,
        };
      } else {
        countryAgg[cc].banned = true;
      }
    }

    let filtered = allVisitors;
    if (countryFilter && countryFilter !== 'ALL') {
      filtered = filtered.filter((v) =>
        String(v.lastCountryCode || '').toUpperCase() === countryFilter ||
        (Array.isArray(v.countries) && v.countries.includes(countryFilter))
      );
    }
    if (onlyVpn) {
      filtered = filtered.filter((v) => v.isVpn || v.isProxy || v.isTor || v.isHosting || (v.bypassAttempts || 0) > 0);
    }
    if (onlyBanned) {
      filtered = filtered.filter((v) => v.banned || v.ipBanned || (v.blockedCount || 0) > 0);
    }
    if (onlyApk) {
      filtered = filtered.filter((v) => v.device?.mode === 'apk');
    }
    if (q) {
      filtered = filtered.filter((v) =>
        `${v.pid} ${v.name} ${v.lastIp} ${(v.ips || []).join(' ')} ${v.lastCountryCode} ${v.lastCountryName} ${v.lastIsp} ${(v.roomCodes || []).join(' ')} ${v.device?.model || ''}`.toLowerCase().includes(q)
      );
    }
    filtered.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));

    return res.json({
      visitors: filtered.slice(0, 250),
      totalVisitors: allVisitors.length,
      countries: Object.values(countryAgg).sort((a, b) => b.visitorsCount - a.visitorsCount || a.code.localeCompare(b.code)),
      bannedUsers: Object.values(bannedUsersMap).sort((a, b) => (b.bannedAt || 0) - (a.bannedAt || 0)),
      manualIpBans: Object.values(securityState.manualIpBans || {}).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)),
      whitelistedIps: securityState.whitelistedIps || [],
      countryPolicy: {
        mode: securityState.countryPolicy?.mode || 'blocklist',
        bannedCountries: Object.values(bannedCountriesMap).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)),
        allowedCountries: securityState.countryPolicy?.allowedCountries || [],
      },
      vpnPolicy: securityState.vpnPolicy || {},
      blockedLog: (securityState.blockedLog || []).slice(0, 150),
    });
  });

  app.post(`${ADMIN_API_BASE}/security/policy`, requireAdmin, (req, res) => {
    const body = req.body || {};
    if (body.vpnPolicy && typeof body.vpnPolicy === 'object') {
      updateVpnPolicy(body.vpnPolicy);
    }
    if (body.countryPolicy && typeof body.countryPolicy === 'object') {
      updateCountryPolicy(body.countryPolicy);
    }
    recordServerEvent('auth', 'admin_security_policy_updated', { severity: 'info' });
    return res.json({
      ok: true,
      vpnPolicy: securityState.vpnPolicy,
      countryPolicy: {
        mode: securityState.countryPolicy.mode,
        bannedCountries: Object.values(securityState.countryPolicy.bannedCountries),
        allowedCountries: securityState.countryPolicy.allowedCountries,
      },
    });
  });

  app.post(`${ADMIN_API_BASE}/security/users/ban`, requireAdmin, (req, res) => {
    const pid = String(req.body?.pid || '').trim();
    const name = String(req.body?.name || '').trim();
    const reason = String(req.body?.reason || '').trim();
    const banIp = Boolean(req.body?.banIp);
    const entry = banUser(pid, { name, reason, banIp, roomsStore });
    if (!entry) return res.status(400).json({ error: 'Identifiant utilisateur (PID) invalide.' });
    return res.status(201).json({ ok: true, ban: entry });
  });

  app.delete(`${ADMIN_API_BASE}/security/users/ban/:pid`, requireAdmin, (req, res) => {
    const pid = String(req.params.pid || '').trim();
    if (!unbanUser(pid)) return res.status(404).json({ error: 'Utilisateur non banni.' });
    return res.json({ ok: true });
  });

  app.post(`${ADMIN_API_BASE}/security/countries/ban`, requireAdmin, (req, res) => {
    const code = String(req.body?.code || '').trim().toUpperCase();
    const reason = String(req.body?.reason || '').trim();
    const entry = banCountry(code, reason);
    if (!entry) return res.status(400).json({ error: 'Code pays ISO invalide (ex: FR, US, RU, CN).' });
    return res.status(201).json({ ok: true, country: entry });
  });

  app.delete(`${ADMIN_API_BASE}/security/countries/ban/:code`, requireAdmin, (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!unbanCountry(code)) return res.status(404).json({ error: 'Pays non trouvé dans la liste.' });
    return res.json({ ok: true });
  });

  app.post(`${ADMIN_API_BASE}/security/countries/allow`, requireAdmin, (req, res) => {
    const code = String(req.body?.code || '').trim().toUpperCase();
    const action = req.body?.action === 'remove' ? 'remove' : 'add';
    if (!/^[A-Z]{2}$/.test(code)) {
      return res.status(400).json({ error: 'Code pays ISO invalide (2 lettres, ex: FR).' });
    }
    const cur = new Set(securityState.countryPolicy.allowedCountries || []);
    if (action === 'remove') cur.delete(code);
    else cur.add(code);
    updateCountryPolicy({ allowedCountries: [...cur] });
    return res.json({ ok: true, allowedCountries: securityState.countryPolicy.allowedCountries });
  });

  app.post(`${ADMIN_API_BASE}/security/ips/ban`, requireAdmin, (req, res) => {
    const target = String(req.body?.target || '').trim();
    const reason = String(req.body?.reason || '').trim();
    const kind = String(req.body?.kind || 'manual').trim();
    const entry = banIpRule(target, { reason, kind, roomsStore });
    if (!entry) return res.status(400).json({ error: 'Adresse IP ou plage CIDR invalide (ex: 1.2.3.4 ou 1.2.3.0/24).' });
    return res.status(201).json({ ok: true, ban: entry });
  });

  app.delete(`${ADMIN_API_BASE}/security/ips/ban/:id`, requireAdmin, (req, res) => {
    const id = String(req.params.id || '');
    if (!unbanIpRule(id)) return res.status(404).json({ error: 'Règle IP introuvable.' });
    return res.json({ ok: true });
  });

  app.post(`${ADMIN_API_BASE}/security/ips/whitelist`, requireAdmin, (req, res) => {
    const target = String(req.body?.target || '').trim();
    const note = String(req.body?.note || '').trim();
    const entry = addWhitelistedIp(target, note);
    if (!entry) return res.status(400).json({ error: 'Adresse IP ou plage CIDR invalide.' });
    return res.status(201).json({ ok: true, entry });
  });

  app.delete(`${ADMIN_API_BASE}/security/ips/whitelist/:target`, requireAdmin, (req, res) => {
    const target = String(req.params.target || '');
    if (!removeWhitelistedIp(target)) return res.status(404).json({ error: 'IP absente de la liste blanche.' });
    return res.json({ ok: true });
  });

  app.delete(`${ADMIN_API_BASE}/security/logs`, requireAdmin, (_req, res) => {
    const removed = (securityState.blockedLog || []).length;
    securityState.blockedLog = [];
    persistSecurityNow();
    return res.json({ ok: true, removed });
  });

  app.get(`${ADMIN_API_BASE}/export`, requireAdmin, (_req, res) => {
    return res.json({
      exportedAt: new Date().toISOString(),
      nodeVersion: process.version,
      uptimeSec: Math.floor((Date.now() - SERVER_START_TIME) / 1000),
      analytics: buildAnalyticsPayload(),
      storage: getDiskStorageStats(),
      issues: Object.values(telemetryStore.issues),
      devices: Object.values(telemetryStore.devices),
      vitals: telemetryStore.vitals,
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
}
