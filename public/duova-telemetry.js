// DUOVA Client Telemetry & Crashlytics Reporter (Zero-Knowledge: never reads keys, PINs, or message plaintext)
(function () {
  'use strict';
  if (typeof window === 'undefined' || (document && document.querySelector && document.querySelector('meta[name="duova-console"]'))) return;

  var MAX_BREADCRUMBS = 35;
  var MAX_QUEUE = 30;
  var FLUSH_MS = 4000;
  var breadcrumbs = [];
  var queue = [];
  var flushTimer = 0;
  var sessionId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  var contextProvider = null;
  var recentErrors = new Map();
  var flushing = false;
  var lastView = '';
  var vitalsSent = false;

  var vitals = {
    ttfbMs: null,
    fcpMs: null,
    lcpMs: null,
    cls: 0,
    loadMs: null,
    longTasks: 0,
    maxLongTaskMs: 0
  };

  function clip(val, max) {
    if (val === null || val === undefined) return '';
    return String(val).slice(0, max || 200);
  }

  function parseDeviceSync() {
    var ua = navigator.userAgent || '';
    var os = 'Inconnu';
    var osVer = '';
    var browser = 'Navigateur';
    var browserVer = '';
    var model = 'Ordinateur / Web';
    var brand = '';

    var iosMatch = ua.match(/\((iPhone|iPad|iPod)[^)]*OS\s([\d_]+)/i);
    if (iosMatch) {
      model = iosMatch[1];
      brand = 'Apple';
      os = iosMatch[1] === 'iPad' ? 'iPadOS' : 'iOS';
      osVer = iosMatch[2].replace(/_/g, '.');
    } else if (/Android/i.test(ua)) {
      os = 'Android';
      var andVer = ua.match(/Android\s([\d.]+)/i);
      if (andVer) osVer = andVer[1];
      var buildMatch = ua.match(/;\s*([^;()]+?)\s*(?:Build\/|\))/i);
      if (buildMatch && !/^Android|Linux|U;|wv|Mobile/i.test(buildMatch[1])) {
        model = buildMatch[1].trim();
      } else {
        model = /Mobile/i.test(ua) ? 'Android Mobile' : 'Android Tablette';
      }
      if (/^(SM-|SAMSUNG)/i.test(model)) brand = 'Samsung';
      else if (/^Pixel/i.test(model)) brand = 'Google';
      else if (/^(M\d|2\d|Redmi|POCO|Xiaomi|Mi\s)/i.test(model)) brand = 'Xiaomi';
      else if (/^(CPH|OPPO)/i.test(model)) brand = 'OPPO';
      else if (/^(LE\d|NE\d|OnePlus|GM\d|IN\d|KB\d|DN\d)/i.test(model)) brand = 'OnePlus';
      else if (/^(VOG|ELE|ANA|ELS|HUAWEI|MAR|SNE|POT)/i.test(model)) brand = 'Huawei';
      else if (/^(moto|XT\d)/i.test(model)) brand = 'Motorola';
      else if (/^(RMX)/i.test(model)) brand = 'Realme';
    } else if (/Macintosh|Mac OS X/i.test(ua)) {
      os = 'macOS';
      var macVer = ua.match(/Mac OS X\s([\d_]+)/i);
      if (macVer) osVer = macVer[1].replace(/_/g, '.');
      model = 'Mac';
      brand = 'Apple';
    } else if (/Windows NT/i.test(ua)) {
      os = 'Windows';
      var winVer = ua.match(/Windows NT\s([\d.]+)/i);
      if (winVer) osVer = winVer[1] === '10.0' ? '10/11' : winVer[1];
      model = 'PC Windows';
    } else if (/CrOS/i.test(ua)) {
      os = 'ChromeOS';
      model = 'Chromebook';
    } else if (/Linux/i.test(ua)) {
      os = 'Linux';
      model = 'PC Linux';
    }

    if (/CriOS\/([\d.]+)/.test(ua)) {
      browser = 'Chrome iOS';
      browserVer = RegExp.$1;
    } else if (/FxiOS\/([\d.]+)/.test(ua)) {
      browser = 'Firefox iOS';
      browserVer = RegExp.$1;
    } else if (/EdgiOS\/([\d.]+)|EdgA\/([\d.]+)|Edg\/([\d.]+)/.test(ua)) {
      browser = 'Edge';
      browserVer = RegExp.$1 || RegExp.$2 || RegExp.$3;
    } else if (/SamsungBrowser\/([\d.]+)/.test(ua)) {
      browser = 'Samsung Internet';
      browserVer = RegExp.$1;
    } else if (/OPR\/([\d.]+)|Opera\/([\d.]+)/.test(ua)) {
      browser = 'Opera';
      browserVer = RegExp.$1 || RegExp.$2;
    } else if (/Firefox\/([\d.]+)/.test(ua)) {
      browser = 'Firefox';
      browserVer = RegExp.$1;
    } else if (/Chrome\/([\d.]+)/.test(ua) && !/Chromium/i.test(ua)) {
      browser = 'Chrome';
      browserVer = RegExp.$1;
    } else if (/Version\/([\d.]+).*Safari/i.test(ua)) {
      browser = 'Safari';
      browserVer = RegExp.$1;
    }

    var inFrame = false;
    try { inFrame = window.self !== window.top; } catch (e) { inFrame = true; }
    var standalone = Boolean(
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true
    );
    var displayMode = window.DuovaNative ? 'apk' : (standalone ? 'pwa' : (inFrame ? 'iframe' : 'browser'));
    var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    var darkPref = false;
    var motionPref = false;
    try {
      darkPref = Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
      motionPref = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) {}

    return {
      model: clip(model, 64),
      brand: clip(brand, 32),
      os: clip(os + (osVer ? ' ' + osVer : ''), 40),
      browser: clip(browser + (browserVer ? ' ' + browserVer.split('.')[0] : ''), 40),
      displayMode: displayMode,
      screen: (window.screen ? window.screen.width + 'x' + window.screen.height : '') + (window.devicePixelRatio ? ' @' + window.devicePixelRatio + 'x' : ''),
      viewport: window.innerWidth + 'x' + window.innerHeight,
      dpr: Number.isFinite(window.devicePixelRatio) ? Math.round(window.devicePixelRatio * 100) / 100 : null,
      lang: clip(navigator.language || '', 16),
      tz: clip((function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return ''; } })(), 48),
      cores: Number.isFinite(navigator.hardwareConcurrency) ? navigator.hardwareConcurrency : null,
      memory: Number.isFinite(navigator.deviceMemory) ? navigator.deviceMemory : null,
      touchPoints: Number.isFinite(navigator.maxTouchPoints) ? navigator.maxTouchPoints : null,
      network: conn ? clip((conn.effectiveType || '') + (conn.downlink ? ' ' + conn.downlink + 'Mbps' : ''), 32) : '',
      online: navigator.onLine !== false,
      colorScheme: darkPref ? 'dark' : 'light',
      reducedMotion: motionPref,
      swState: ('serviceWorker' in navigator) ? (navigator.serviceWorker.controller ? 'controlled' : 'ready') : 'unsupported',
      battery: '',
      storageMb: '',
      perms: {},
      ua: clip(ua, 240)
    };
  }

  var deviceInfo = parseDeviceSync();

  function refreshAsyncHardware() {
    if (navigator.userAgentData && typeof navigator.userAgentData.getHighEntropyValues === 'function') {
      navigator.userAgentData
        .getHighEntropyValues(['model', 'platform', 'platformVersion', 'uaFullVersion'])
        .then(function (hv) {
          if (hv.model && String(hv.model).trim()) {
            deviceInfo.model = clip(String(hv.model).trim(), 64);
          }
          if (hv.platform) {
            var pv = hv.platformVersion ? String(hv.platformVersion).split('.')[0] : '';
            deviceInfo.os = clip(hv.platform + (pv && pv !== '0' ? ' ' + pv : ''), 40);
          }
        })
        .catch(function () {});
    }

    if (typeof navigator.getBattery === 'function') {
      navigator.getBattery().then(function (bat) {
        if (bat && Number.isFinite(bat.level)) {
          var pct = Math.round(bat.level * 100);
          deviceInfo.battery = clip(pct + '%' + (bat.charging ? ' (charge)' : ''), 24);
        }
      }).catch(function () {});
    }

    if (navigator.storage && typeof navigator.storage.estimate === 'function') {
      navigator.storage.estimate().then(function (est) {
        if (est && Number.isFinite(est.usage)) {
          var usedMb = Math.round((est.usage / 1048576) * 10) / 10;
          var quotaMb = Number.isFinite(est.quota) ? Math.round(est.quota / 1048576) : 0;
          deviceInfo.storageMb = clip(quotaMb ? (usedMb + '/' + quotaMb + ' Mo') : (usedMb + ' Mo'), 32);
        }
      }).catch(function () {});
    }

    if (navigator.permissions && typeof navigator.permissions.query === 'function') {
      [
        ['notif', 'notifications'],
        ['mic', 'microphone'],
        ['cam', 'camera']
      ].forEach(function (pair) {
        try {
          navigator.permissions.query({ name: pair[1] }).then(function (st) {
            if (st && st.state) {
              deviceInfo.perms[pair[0]] = clip(st.state, 16);
            }
          }).catch(function () {});
        } catch (e) {}
      });
    }
  }
  refreshAsyncHardware();

  function setupPerformanceObservers() {
    try {
      if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
        var navs = performance.getEntriesByType('navigation');
        if (navs && navs[0]) {
          var nav = navs[0];
          if (Number.isFinite(nav.responseStart) && nav.responseStart > 0) {
            vitals.ttfbMs = Math.round(nav.responseStart);
          }
          if (Number.isFinite(nav.loadEventEnd) && nav.loadEventEnd > 0) {
            vitals.loadMs = Math.round(nav.loadEventEnd);
          }
        }
        var paints = performance.getEntriesByType('paint');
        for (var i = 0; i < paints.length; i++) {
          if (paints[i].name === 'first-contentful-paint') {
            vitals.fcpMs = Math.round(paints[i].startTime);
          }
        }
      }
    } catch (e) {}

    if (typeof PerformanceObserver === 'undefined') return;

    try {
      var paintObs = new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (entry) {
          if (entry.name === 'first-contentful-paint') {
            vitals.fcpMs = Math.round(entry.startTime);
          }
        });
      });
      paintObs.observe({ type: 'paint', buffered: true });
    } catch (e) {}

    try {
      var lcpObs = new PerformanceObserver(function (list) {
        var entries = list.getEntries();
        if (entries && entries.length) {
          vitals.lcpMs = Math.round(entries[entries.length - 1].startTime);
        }
      });
      lcpObs.observe({ type: 'largest-contentful-paint', buffered: true });
    } catch (e) {}

    try {
      var clsObs = new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (entry) {
          if (!entry.hadRecentInput && Number.isFinite(entry.value)) {
            vitals.cls = Math.round((vitals.cls + entry.value) * 1000) / 1000;
          }
        });
      });
      clsObs.observe({ type: 'layout-shift', buffered: true });
    } catch (e) {}

    try {
      var ltObs = new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (entry) {
          if (entry.duration >= 150) {
            vitals.longTasks += 1;
            var dur = Math.round(entry.duration);
            if (dur > vitals.maxLongTaskMs) vitals.maxLongTaskMs = dur;
          }
        });
      });
      ltObs.observe({ type: 'longtask', buffered: true });
    } catch (e) {}
  }
  setupPerformanceObservers();

  function safeContext() {
    var base = {
      pid: '',
      view: window.location.pathname.indexOf('/ludo') === 0 ? 'ludo' : window.location.pathname.indexOf('/pool') === 0 ? 'pool' : 'app',
      roomCode: '',
      design: window.DuovaNative ? 'glass' : (document.documentElement.dataset.design || 'glass'),
      theme: document.documentElement.dataset.theme || 'auto',
      path: clip(window.location.pathname, 64)
    };
    if (typeof contextProvider === 'function') {
      try {
        var extra = contextProvider();
        if (extra && typeof extra === 'object') {
          if (extra.pid) base.pid = clip(extra.pid, 64);
          if (extra.view) base.view = clip(extra.view, 32);
          if (extra.roomCode) base.roomCode = clip(extra.roomCode, 10);
          if (extra.design) base.design = clip(extra.design, 16);
          if (extra.theme) base.theme = clip(extra.theme, 16);
          if (extra.bubble) base.bubble = clip(extra.bubble, 16);
        }
      } catch (e) {}
    }
    return base;
  }

  function addBreadcrumb(type, label, data) {
    breadcrumbs.push({
      ts: Date.now(),
      type: clip(type, 24),
      label: clip(label, 80),
      data: data && typeof data === 'object' ? sanitizeMeta(data) : undefined
    });
    if (breadcrumbs.length > MAX_BREADCRUMBS) {
      breadcrumbs.shift();
    }
  }

  function sanitizeMeta(obj) {
    if (!obj || typeof obj !== 'object') return {};
    var out = {};
    var keys = Object.keys(obj).slice(0, 14);
    for (var i = 0; i < keys.length; i++) {
      var k = clip(keys[i], 32);
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (/secret|token|key|pass|pin|ct|iv|blob|auth/i.test(k)) continue;
      var v = obj[keys[i]];
      if (v === null || v === undefined) continue;
      if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
      else out[k] = clip(v, 180);
    }
    return out;
  }

  function sendPayload(payload, useBeacon) {
    var body = JSON.stringify(payload);
    if (useBeacon && navigator.sendBeacon) {
      try {
        var blob = new Blob([body], { type: 'application/json' });
        if (navigator.sendBeacon('/api/telemetry', blob)) return;
      } catch (e) {}
    }
    try {
      var headers = { 'Content-Type': 'application/json' };
      if (payload && payload.pid) headers['X-Duova-Pid'] = String(payload.pid);
      if (window.DuovaNative) headers['X-Duova-Apk'] = '1';
      fetch('/api/telemetry', {
        method: 'POST',
        headers: headers,
        body: body,
        keepalive: Boolean(useBeacon)
      }).catch(function () {});
    } catch (e) {}
  }

  function flush(useBeacon) {
    if (flushing || queue.length === 0) return;
    flushing = true;
    clearTimeout(flushTimer);
    flushTimer = 0;
    var batch = queue.splice(0, MAX_QUEUE);
    var ctx = safeContext();
    deviceInfo.viewport = window.innerWidth + 'x' + window.innerHeight;
    deviceInfo.online = navigator.onLine !== false;
    if ('serviceWorker' in navigator) {
      deviceInfo.swState = navigator.serviceWorker.controller ? 'controlled' : 'ready';
    }
    sendPayload({
      sessionId: sessionId,
      pid: ctx.pid,
      device: deviceInfo,
      app: {
        view: ctx.view,
        design: ctx.design,
        theme: ctx.theme,
        bubble: ctx.bubble || '',
        roomCode: ctx.roomCode,
        path: ctx.path
      },
      items: batch
    }, useBeacon);
    flushing = false;
  }

  function enqueue(item, immediate) {
    if (queue.length >= MAX_QUEUE) queue.shift();
    queue.push(item);
    if (immediate) {
      flush(false);
    } else if (!flushTimer) {
      flushTimer = setTimeout(function () { flush(false); }, FLUSH_MS);
    }
  }

  function track(name, data, category, severity) {
    var ctx = safeContext();
    enqueue({
      kind: 'event',
      ts: Date.now(),
      category: clip(category || 'app', 24),
      name: clip(name || 'event', 64),
      severity: severity || 'info',
      view: ctx.view,
      roomCode: ctx.roomCode,
      meta: sanitizeMeta(data)
    }, severity === 'error' || severity === 'fatal');
  }

  function sendVitalsSnapshot(immediate) {
    if (vitalsSent) return;
    try {
      if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
        var navs = performance.getEntriesByType('navigation');
        if (navs && navs[0]) {
          if (!vitals.ttfbMs && navs[0].responseStart > 0) vitals.ttfbMs = Math.round(navs[0].responseStart);
          if (!vitals.loadMs && navs[0].loadEventEnd > 0) vitals.loadMs = Math.round(navs[0].loadEventEnd);
        }
      }
    } catch (e) {}
    vitalsSent = true;
    enqueue({
      kind: 'vitals',
      ts: Date.now(),
      ttfbMs: vitals.ttfbMs,
      fcpMs: vitals.fcpMs,
      lcpMs: vitals.lcpMs,
      cls: vitals.cls,
      loadMs: vitals.loadMs,
      longTasks: vitals.longTasks,
      maxLongTaskMs: vitals.maxLongTaskMs
    }, Boolean(immediate));
  }

  function reportApiTiming(path, method, status, durationMs) {
    var cleanPath = clip(String(path || '').split('?')[0], 80);
    if (!cleanPath || cleanPath.indexOf('/api/telemetry') !== -1) return;
    var dur = Math.max(0, Math.round(Number(durationMs) || 0));
    if (dur >= 2500) {
      track('api_slow', { path: cleanPath, method: clip(method || 'GET', 10), status: Number(status) || 0, durationMs: dur }, 'system', 'warn');
    }
    enqueue({
      kind: 'perf',
      ts: Date.now(),
      path: cleanPath,
      method: clip(method || 'GET', 10),
      status: Number(status) || 0,
      durationMs: dur
    }, false);
  }

  function reportMetric(name, value, meta) {
    var ctx = safeContext();
    enqueue({
      kind: 'event',
      ts: Date.now(),
      category: 'perf',
      name: clip(name || 'metric', 64),
      severity: 'info',
      view: ctx.view,
      roomCode: ctx.roomCode,
      meta: sanitizeMeta(Object.assign({ value: value }, meta || {}))
    }, false);
  }

  function captureError(err, opts) {
    opts = opts || {};
    var msg = '';
    var stack = '';
    var errName = opts.kind || 'Error';
    if (err instanceof Error) {
      errName = err.name || errName;
      msg = err.message || String(err);
      stack = err.stack || '';
    } else if (err && typeof err === 'object') {
      errName = err.name || errName;
      msg = err.message || err.reason || JSON.stringify(err);
      stack = err.stack || '';
    } else {
      msg = String(err || 'Unknown error');
    }
    msg = clip(msg, 320);
    stack = clip(stack, 2400);
    if (msg.indexOf('/api/telemetry') !== -1) return;

    var dedupKey = errName + '|' + msg + '|' + (opts.source || '');
    var now = Date.now();
    var lastAt = recentErrors.get(dedupKey) || 0;
    if (now - lastAt < 3000) return;
    recentErrors.set(dedupKey, now);
    if (recentErrors.size > 40) recentErrors.clear();

    var ctx = safeContext();
    addBreadcrumb('error', errName + ': ' + msg.slice(0, 60));

    enqueue({
      kind: 'crash',
      ts: now,
      crashKind: clip(opts.crashKind || 'error', 24),
      severity: clip(opts.severity || 'error', 16),
      title: clip(errName, 80),
      message: msg,
      source: clip(opts.source || '', 160),
      stack: stack,
      view: ctx.view,
      roomCode: ctx.roomCode,
      meta: sanitizeMeta(opts.meta),
      breadcrumbs: breadcrumbs.slice(-20)
    }, opts.severity === 'fatal' || opts.crashKind === 'error' || opts.crashKind === 'rejection' || opts.crashKind === 'crypto');
  }

  function isExtensionUrl(u) {
    return /^(chrome|moz|safari|safari-web|edge)-extension:\/\//i.test(String(u || ''));
  }

  window.addEventListener('error', function (ev) {
    if (ev && ev.target && ev.target !== window && ev.target.tagName) {
      var tag = String(ev.target.tagName || '').toLowerCase();
      var src = ev.target.src || ev.target.href || '';
      if (isExtensionUrl(src)) return;
      if (src && src.indexOf('/api/telemetry') === -1) {
        captureError(new Error('Ressource introuvable (' + tag + '): ' + clip(src, 120)), {
          crashKind: 'resource',
          severity: 'warn',
          source: clip(src, 140)
        });
      }
      return;
    }
    if (isExtensionUrl(ev && ev.filename) || isExtensionUrl(ev && ev.error && ev.error.stack && (String(ev.error.stack).match(/(?:chrome|moz|safari|safari-web|edge)-extension:\/\/[^\s)]+/i) || [])[0])) {
      return;
    }
    var srcLoc = (ev.filename ? clip(ev.filename, 120) : '') + (ev.lineno ? ':' + ev.lineno + (ev.colno ? ':' + ev.colno : '') : '');
    captureError(ev.error || new Error(ev.message || 'Script error'), {
      crashKind: 'error',
      severity: 'fatal',
      source: srcLoc
    });
  }, true);

  window.addEventListener('unhandledrejection', function (ev) {
    var reason = ev ? ev.reason : 'Unhandled rejection';
    if (reason && reason.stack && /(?:chrome|moz|safari|safari-web|edge)-extension:\/\//i.test(String(reason.stack))) {
      return;
    }
    captureError(reason, {
      crashKind: 'rejection',
      severity: 'fatal'
    });
  });

  var origConsoleError = console.error;
  console.error = function () {
    try {
      var parts = [];
      for (var i = 0; i < Math.min(arguments.length, 4); i++) {
        var a = arguments[i];
        if (a instanceof Error) parts.push(a.message || a.name);
        else if (typeof a === 'object') parts.push('[Object]');
        else parts.push(String(a));
      }
      var joined = parts.join(' ').trim();
      if (joined && joined.indexOf('/api/telemetry') === -1) {
        var errObj = arguments[0] instanceof Error ? arguments[0] : new Error(joined);
        captureError(errObj, { crashKind: 'console', severity: 'error' });
      }
    } catch (e) {}
    return origConsoleError.apply(console, arguments);
  };

  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-a]') : null;
    if (btn && btn.dataset && btn.dataset.a) {
      var raw = btn.dataset.a;
      var act = raw.split(':')[0];
      addBreadcrumb('ui', 'tap:' + act);
    }
  }, true);

  window.addEventListener('online', function () {
    addBreadcrumb('net', 'online');
    track('network_online', {}, 'system', 'info');
  });
  window.addEventListener('offline', function () {
    addBreadcrumb('net', 'offline');
    track('network_offline', {}, 'system', 'warn');
  });
  document.addEventListener('visibilitychange', function () {
    addBreadcrumb('lifecycle', document.hidden ? 'hidden' : 'visible');
    if (document.hidden) {
      sendVitalsSnapshot(false);
      flush(true);
    }
  });
  window.addEventListener('pagehide', function () {
    sendVitalsSnapshot(false);
    flush(true);
  });

  setInterval(function () {
    var ctx = safeContext();
    if (ctx.view && ctx.view !== lastView) {
      lastView = ctx.view;
      addBreadcrumb('nav', 'view:' + ctx.view);
      track('view_change', { view: ctx.view, design: ctx.design, theme: ctx.theme }, 'nav', 'info');
    }
  }, 1500);

  setTimeout(function () {
    var ctx = safeContext();
    lastView = ctx.view;
    addBreadcrumb('lifecycle', 'app_open');
    track('app_open', {
      displayMode: deviceInfo.displayMode,
      design: ctx.design,
      theme: ctx.theme,
      screen: deviceInfo.screen
    }, 'lifecycle', 'info');
    flush(false);
  }, 900);

  setTimeout(function () {
    sendVitalsSnapshot(false);
  }, 5500);

  window.DUOVA_TELEMETRY = {
    track: track,
    captureError: captureError,
    breadcrumb: addBreadcrumb,
    flush: flush,
    reportApiTiming: reportApiTiming,
    reportMetric: reportMetric,
    setContext: function (fn) { contextProvider = fn; },
    getDeviceInfo: function () { return deviceInfo; }
  };
})();
