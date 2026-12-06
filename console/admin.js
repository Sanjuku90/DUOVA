(function () {
  'use strict';

  var API_BASE = (document.body && document.body.dataset && document.body.dataset.apiBase) || '';
  var root = document.getElementById('admin-root');
  var toastEl = document.getElementById('admin-toast');
  var toastTimer = 0;

  var state = {
    configured: true,
    envLocked: false,
    token: '',
    tab: 'overview',
    live: true,
    loading: false,
    overview: null,
    analytics: null,
    sessions: [],
    issues: [],
    events: [],
    devices: [],
    roomsData: null,
    selectedIssue: null,
    selectedSampleIdx: 0,
    selectedEvent: null,
    selectedSession: null,
    filters: {
      issueStatus: 'open',
      issueSeverity: 'all',
      issueKind: 'all',
      issueModel: '',
      issueQ: '',
      evCategory: 'all',
      evSource: 'all',
      evSeverity: 'all',
      evModel: '',
      evQ: '',
      sessOnlyErrors: false,
      sessQ: '',
    },
    theme: (function () {
      try { return localStorage.getItem('duova_admin_theme') || ''; } catch (e) { return ''; }
    })(),
    sseConnected: false,
  };

  var sse = null;
  var refreshTimer = 0;

  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function safeCsvCell(val) {
    var str = String(val === null || val === undefined ? '' : val);
    if (/^[=+\-@\t\r]/.test(str)) str = "'" + str;
    return '"' + str.replace(/"/g, '""') + '"';
  }

  function downloadBlob(filename, content, mime) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('on'); }, 2600);
  }

  function syncAdminThemeColor() {
    var isDark = state.theme === 'dark' || (!state.theme && Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches));
    var col = isDark ? '#0f0e0d' : '#f4f1ec';
    document.querySelectorAll('meta[name="theme-color"]').forEach(function (m) { m.setAttribute('content', col); });
  }

  function applyAdminTheme(mode) {
    state.theme = mode === 'light' || mode === 'dark' ? mode : '';
    try {
      if (state.theme) localStorage.setItem('duova_admin_theme', state.theme);
      else localStorage.removeItem('duova_admin_theme');
    } catch (e) {}
    if (state.theme) document.documentElement.dataset.theme = state.theme;
    else delete document.documentElement.dataset.theme;
    syncAdminThemeColor();
  }
  applyAdminTheme(state.theme);
  try {
    var mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
    if (mq && mq.addEventListener) mq.addEventListener('change', function () { if (!state.theme) syncAdminThemeColor(); });
  } catch (e) {}

  function fmtTime(ts) {
    if (!ts) return '—';
    try {
      return new Date(ts).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (e) { return '—'; }
  }

  function fmtAgo(ts) {
    if (!ts) return '—';
    var diff = Math.max(0, Date.now() - ts);
    if (diff < 60000) return 'il y a ' + Math.floor(diff / 1000) + 's';
    if (diff < 3600000) return 'il y a ' + Math.floor(diff / 60000) + ' min';
    if (diff < 86400000) return 'il y a ' + Math.floor(diff / 3600000) + ' h';
    return 'il y a ' + Math.floor(diff / 86400000) + ' j';
  }

  function fmtUptime(sec) {
    sec = Number(sec || 0);
    var d = Math.floor(sec / 86400);
    var h = Math.floor((sec % 86400) / 3600);
    var m = Math.floor((sec % 3600) / 60);
    if (d > 0) return d + 'j ' + h + 'h';
    if (h > 0) return h + 'h ' + m + 'm';
    return m + 'm ' + (sec % 60) + 's';
  }

  function fmtBytes(bytes) {
    var b = Number(bytes || 0);
    if (b < 1024) return b + ' o';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' Ko';
    return (b / 1048576).toFixed(2) + ' Mo';
  }

  async function api(subpath, opts) {
    opts = opts || {};
    var headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    var res = await fetch(API_BASE + subpath, Object.assign({}, opts, { headers: headers }));
    var data = await res.json().catch(function () { return {}; });
    if (res.status === 401 && state.token) {
      state.token = '';
      closeSse();
      render();
      throw new Error('Session expirée, reconnecte-toi.');
    }
    if (!res.ok) throw new Error(data.error || ('Erreur ' + res.status));
    return data;
  }

  function sevBadge(sev) {
    if (sev === 'fatal') return '<span class="adm-badge ko">Crash fatal</span>';
    if (sev === 'error') return '<span class="adm-badge ko">Erreur</span>';
    if (sev === 'warn') return '<span class="adm-badge warn">Avertissement</span>';
    return '<span class="adm-badge">Info</span>';
  }

  function statusBadge(st) {
    if (st === 'resolved') return '<span class="adm-badge ok">Résolu</span>';
    if (st === 'ignored') return '<span class="adm-badge">Ignoré</span>';
    return '<span class="adm-badge warn">Ouvert</span>';
  }

  function vitalBadge(val, goodLimit, warnLimit) {
    if (val === null || val === undefined || val === 0) return '<span class="adm-badge">—</span>';
    if (val <= goodLimit) return '<span class="adm-badge ok">Bon</span>';
    if (val <= warnLimit) return '<span class="adm-badge warn">Moyen</span>';
    return '<span class="adm-badge ko">Lent</span>';
  }

  function permBadge(label, val) {
    if (!val) return '';
    var cls = val === 'granted' ? 'ok' : val === 'denied' ? 'ko' : 'warn';
    return '<span class="adm-badge ' + cls + '">' + esc(label + ': ' + val) + '</span>';
  }

  function closeSse() {
    if (sse) {
      try { sse.close(); } catch (e) {}
      sse = null;
    }
    state.sseConnected = false;
  }

  async function connectSse() {
    closeSse();
    if (!state.token || !state.live) return;
    try {
      var res = await api('/sse-token', { method: 'POST', body: '{}' });
      if (!res.ticket || !state.token || !state.live) return;
      var es = new EventSource(API_BASE + '/events/stream?t=' + encodeURIComponent(res.ticket));
      sse = es;
      es.onopen = function () {
        state.sseConnected = true;
        var dot = document.getElementById('live-badge');
        if (dot) dot.className = 'adm-badge ok';
      };
      es.onmessage = function (ev) {
        try {
          var d = JSON.parse(ev.data);
          if (d.type === 'event' && d.event) {
            state.events.unshift(d.event);
            if (state.events.length > 300) state.events.length = 300;
            scheduleSilentRefresh();
          } else if (d.type === 'issue') {
            scheduleSilentRefresh();
          }
        } catch (e) {}
      };
      es.onerror = function () {
        state.sseConnected = false;
        closeSse();
        if (state.token && state.live) {
          setTimeout(connectSse, 5000);
        }
      };
    } catch (e) {}
  }

  function scheduleSilentRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () {
      if (state.token) loadTabData(true);
    }, 700);
  }

  async function loadTabData(silent) {
    if (!state.token) return;
    if (!silent) { state.loading = true; render(); }
    try {
      if (state.tab === 'overview') {
        state.overview = await api('/overview');
      } else if (state.tab === 'crashlytics') {
        var f = state.filters;
        var q = new URLSearchParams({ status: f.issueStatus, severity: f.issueSeverity, kind: f.issueKind, model: f.issueModel, q: f.issueQ });
        var resI = await api('/issues?' + q.toString());
        state.issues = resI.issues || [];
      } else if (state.tab === 'analytics') {
        state.analytics = await api('/analytics');
      } else if (state.tab === 'sessions') {
        var qs = new URLSearchParams({ errors: state.filters.sessOnlyErrors ? '1' : '0', q: state.filters.sessQ });
        var resS = await api('/sessions?' + qs.toString());
        state.sessions = resS.sessions || [];
      } else if (state.tab === 'events') {
        var fe = state.filters;
        var qe = new URLSearchParams({ category: fe.evCategory, source: fe.evSource, severity: fe.evSeverity, model: fe.evModel, q: fe.evQ, limit: '250' });
        var resE = await api('/events?' + qe.toString());
        state.events = resE.events || [];
      } else if (state.tab === 'devices') {
        var resD = await api('/devices');
        state.devices = resD.devices || [];
      } else if (state.tab === 'rooms') {
        state.roomsData = await api('/rooms');
      }
      if (!state.overview) {
        state.overview = await api('/overview');
      }
    } catch (e) {
      if (!silent) toast(e.message || 'Erreur de chargement');
    } finally {
      state.loading = false;
      render();
    }
  }

  function renderAuth() {
    var claimMode = !state.configured;
    root.innerHTML =
      '<div class="adm-auth-wrap"><form id="adm-auth-form" class="adm-auth-card">' +
      '<div class="adm-brand"><h1 class="adm-brand-title">DUOVA Console</h1><span class="adm-badge gold">Privé</span></div>' +
      '<p class="adm-muted">' +
      (claimMode
        ? 'Première initialisation : définis un mot de passe administrateur robuste (8 caractères min.) pour verrouiller l’accès.'
        : 'Accès restreint. Entre ton mot de passe administrateur pour consulter les diagnostics.') +
      '</p>' +
      '<input id="adm-pass" class="adm-inp" type="password" autocomplete="' + (claimMode ? 'new-password' : 'current-password') + '" placeholder="' + (claimMode ? 'Créer le mot de passe (8+ car.)' : 'Mot de passe') + '" required minlength="8">' +
      '<button type="submit" class="adm-btn">' + (claimMode ? 'Verrouiller et accéder' : 'Déverrouiller') + '</button>' +
      '<a class="adm-btn line" href="/">Retour à DUOVA</a>' +
      '</form></div>';

    var form = document.getElementById('adm-auth-form');
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var pass = document.getElementById('adm-pass').value || '';
      try {
        var endpoint = claimMode ? '/claim' : '/login';
        var res = await api(endpoint, { method: 'POST', body: JSON.stringify({ passcode: pass }) });
        state.token = res.token;
        state.configured = true;
        await loadTabData(false);
        connectSse();
      } catch (err) {
        toast(err.message || 'Connexion impossible');
      }
    });
  }

  function renderDistBlock(title, items) {
    if (!items || !items.length) {
      return '<section class="adm-card"><div class="adm-card-head"><h2 class="adm-card-title">' + esc(title) + '</h2></div><div class="adm-empty">Pas encore de données.</div></section>';
    }
    var max = Math.max(1, items[0].count || 1);
    var rows = items.map(function (it) {
      var pct = Math.max(4, Math.round(((it.count || 0) / max) * 100));
      return '<div class="adm-dist-row"><div class="adm-dist-top"><span>' + esc(it.label) + '</span><b class="adm-mono">' + it.count + '</b></div>' +
        '<div class="adm-dist-track"><div class="adm-dist-fill" style="width:' + pct + '%"></div></div></div>';
    }).join('');
    return '<section class="adm-card"><div class="adm-card-head"><h2 class="adm-card-title">' + esc(title) + '</h2></div><div class="adm-dist-list">' + rows + '</div></section>';
  }

  function renderOverview() {
    var ov = state.overview;
    if (!ov) return '<div class="adm-empty">Chargement des métriques…</div>';
    var k = ov.kpis || {};
    var srv = ov.server || {};
    var prof = ov.profiler || {};
    var pstats = srv.pushStats || {};
    var maxBar = Math.max(1, Math.max.apply(null, (ov.timeline || []).map(function (b) { return b.events || 0; })));

    var barsHtml = (ov.timeline || []).map(function (b) {
      var sEv = Math.max(0, Math.min(1, (b.events || 0) / maxBar));
      var sEr = b.events > 0 ? Math.max(0, Math.min(sEv, ((b.errors || 0) / b.events) * sEv)) : 0;
      return '<div class="adm-bar-col" title="' + esc(b.label + ' : ' + b.events + ' évts / ' + b.errors + ' err') + '">' +
        '<div class="adm-bar-track">' +
        '<div class="adm-bar-ev" style="transform:scaleY(' + sEv.toFixed(3) + ')"></div>' +
        (sEr > 0 ? '<div class="adm-bar-err" style="transform:scaleY(' + sEr.toFixed(3) + ')"></div>' : '') +
        '</div>' +
        '<span class="adm-bar-lbl">' + esc(b.label.slice(0, 2)) + 'h</span></div>';
    }).join('');

    var topIssuesHtml = (ov.topIssues && ov.topIssues.length)
      ? ov.topIssues.map(function (i) {
        var devKeys = Object.keys(i.affectedDevices || {});
        return '<button class="adm-row" data-issue="' + esc(i.id) + '">' +
          '<div class="adm-row-top"><span class="adm-row-title">' + esc(i.title) + ' — ' + esc(i.message) + '</span><span style="display:flex;gap:5px">' + (i.regressed ? '<span class="adm-badge ko">Régression</span>' : '') + sevBadge(i.severity) + '</span></div>' +
          '<div class="adm-row-meta"><span>' + i.count + '×</span><span>' + (i.affectedPids ? i.affectedPids.length : 0) + ' appareil(s)</span><span>' + esc(devKeys.slice(0, 2).join(', ') || '—') + '</span><span>' + esc(fmtAgo(i.lastSeen)) + '</span></div>' +
          '</button>';
      }).join('')
      : '<div class="adm-empty">Aucun incident ouvert. Tout fonctionne normalement.</div>';

    var topModelsHtml = (ov.topModels && ov.topModels.length)
      ? ov.topModels.map(function (m) {
        return '<tr><td><b>' + esc(m.model) + '</b><br><small class="adm-muted">' + esc(m.os) + '</small></td><td>' + m.sessions + '</td><td>' + m.events + '</td><td>' + (m.crashes + m.errors > 0 ? '<span class="adm-badge ko">' + (m.crashes + m.errors) + '</span>' : '<span class="adm-badge ok">0</span>') + '</td></tr>';
      }).join('')
      : '<tr><td colspan="4" class="adm-empty">Aucun appareil enregistré pour l’instant.</td></tr>';

    var recentHtml = (ov.recentEvents && ov.recentEvents.length)
      ? ov.recentEvents.slice(0, 10).map(function (e) {
        var dev = e.device ? (e.device.model + ' · ' + e.device.os) : 'Serveur';
        return '<button class="adm-row" data-ev="' + esc(e.id) + '">' +
          '<div class="adm-row-top"><span class="adm-row-title adm-mono">' + esc(e.name) + '</span>' + sevBadge(e.severity) + '</div>' +
          '<div class="adm-row-meta"><span>' + esc(e.category) + '</span><span>' + esc(dev) + '</span>' + (e.roomCode ? '<span class="adm-mono">#' + esc(e.roomCode) + '</span>' : '') + '<span>' + esc(fmtAgo(e.ts)) + '</span></div>' +
          '</button>';
      }).join('')
      : '<div class="adm-empty">Aucune activité récente.</div>';

    return '<div class="adm-kpis">' +
      '<div class="adm-kpi"><span class="adm-kpi-lbl">Sessions sans crash</span><span class="adm-kpi-val">' + esc(k.crashFreeRate) + '%</span><span class="adm-kpi-sub">' + (k.sessionsCount || 0) + ' session(s) suivie(s)</span></div>' +
      '<div class="adm-kpi"><span class="adm-kpi-lbl">Incidents Crashlytics</span><span class="adm-kpi-val">' + (k.openIssues || 0) + '</span><span class="adm-kpi-sub">' + (k.fatalOpen || 0) + ' fatal · ' + (k.regressedOpen || 0) + ' régression(s)</span></div>' +
      '<div class="adm-kpi"><span class="adm-kpi-lbl">Activité (24 h) & LCP</span><span class="adm-kpi-val">' + (k.events24h || 0) + '</span><span class="adm-kpi-sub">' + (k.devicesCount || 0) + ' appareil(s) · LCP p75 ' + (k.lcpP75Ms ? k.lcpP75Ms + 'ms' : '—') + '</span></div>' +
      '<div class="adm-kpi"><span class="adm-kpi-lbl">Temps réel & API</span><span class="adm-kpi-val">' + (srv.roomsCount || 0) + '</span><span class="adm-kpi-sub">' + (srv.onlineUsers || 0) + ' en ligne · ' + (srv.sseCount || 0) + ' SSE · p95 ' + (prof.p95Ms || 0) + 'ms</span></div>' +
      '</div>' +

      '<div class="adm-grid2">' +
      '<section class="adm-card"><div class="adm-card-head"><h2 class="adm-card-title">Activité & Erreurs (24 dernières heures)</h2><span class="adm-badge">' + (k.events24h || 0) + ' événements</span></div><div class="adm-bars">' + barsHtml + '</div></section>' +
      '<section class="adm-card"><div class="adm-card-head"><h2 class="adm-card-title">Santé serveur & API</h2><span class="adm-badge ok">En ligne · ' + esc(fmtUptime(srv.uptimeSec)) + '</span></div>' +
      '<div class="adm-kv">' +
      '<div class="adm-kv-box"><small>Runtime & RAM</small><b>' + esc(srv.nodeVersion || '—') + ' · ' + (srv.rssMb || 0) + ' Mo RSS</b></div>' +
      '<div class="adm-kv-box"><small>Trafic API HTTP</small><b>' + (prof.totalRequests || 0) + ' req (' + (prof.avgMs || 0) + 'ms moy · p95 ' + (prof.p95Ms || 0) + 'ms)</b></div>' +
      '<div class="adm-kv-box"><small>Codes HTTP</small><b>2xx: ' + (prof.status2xx || 0) + ' · 4xx: ' + (prof.status4xx || 0) + ' · 5xx: ' + (prof.status5xx || 0) + '</b></div>' +
      '<div class="adm-kv-box"><small>Push Web (VAPID)</small><b>' + (srv.vapidReady ? 'Actif · ' + (srv.pushSubsCount || 0) + ' abo · ' + (pstats.sent || 0) + ' envoyés' : 'Inactif') + '</b></div>' +
      '</div></section>' +
      '</div>' +

      '<div class="adm-grid2">' +
      '<section class="adm-card"><div class="adm-card-head"><h2 class="adm-card-title">Incidents ouverts (Crashlytics)</h2><button class="adm-btn line sm" data-tab="crashlytics">Tout voir</button></div><div class="adm-list">' + topIssuesHtml + '</div></section>' +
      '<section class="adm-card"><div class="adm-card-head"><h2 class="adm-card-title">Modèles de téléphone</h2><button class="adm-btn line sm" data-tab="devices">Tous les appareils</button></div><div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Modèle / OS</th><th>Sessions</th><th>Évts</th><th>Bugs</th></tr></thead><tbody>' + topModelsHtml + '</tbody></table></div></section>' +
      '</div>' +

      '<section class="adm-card"><div class="adm-card-head"><h2 class="adm-card-title">Dernières activités du projet</h2><button class="adm-btn line sm" data-tab="events">Journal complet</button></div><div class="adm-list">' + recentHtml + '</div></section>';
  }

  function renderCrashlytics() {
    var f = state.filters;
    var rows = (state.issues || []).map(function (i) {
      var devs = Object.entries(i.affectedDevices || {}).map(function (kv) { return kv[0] + ' (' + kv[1] + ')'; }).slice(0, 3).join(', ');
      return '<button class="adm-row" data-issue="' + esc(i.id) + '">' +
        '<div class="adm-row-top"><span class="adm-row-title">' + esc(i.title) + ' — ' + esc(i.message) + '</span><span style="display:flex;gap:6px;flex-wrap:wrap">' +
        (i.regressed ? '<span class="adm-badge ko">Régression</span>' : '') +
        (i.note ? '<span class="adm-badge gold">Note</span>' : '') +
        '<span class="adm-badge">' + esc(i.kind) + '</span>' +
        sevBadge(i.severity) + statusBadge(i.status) + '</span></div>' +
        '<div class="adm-row-meta"><span class="adm-mono">' + esc(i.source || i.kind) + '</span><span>' + i.count + '×</span><span>' + (i.affectedPids ? i.affectedPids.length : 0) + ' utilisateur(s)</span><span>Téléphones : ' + esc(devs || '—') + '</span><span>' + esc(fmtAgo(i.lastSeen)) + '</span></div>' +
        '</button>';
    }).join('');

    return '<section class="adm-card">' +
      '<div class="adm-card-head"><h2 class="adm-card-title">Crashlytics — Bugs & Erreurs groupées</h2><div class="adm-form-row"><button class="adm-btn line sm" id="export-issues-csv">Exporter CSV</button><button class="adm-btn line sm" id="purge-resolved">Purger les résolus</button></div></div>' +
      '<div class="adm-toolbar">' +
      '<input id="f-issue-q" class="adm-inp" placeholder="Rechercher erreur, fichier, note, modèle…" value="' + esc(f.issueQ) + '">' +
      '<input id="f-issue-model" class="adm-inp" style="max-width:170px" placeholder="Modèle (ex: iPhone, SM-…)" value="' + esc(f.issueModel) + '">' +
      '<select id="f-issue-status" class="adm-sel"><option value="open"' + (f.issueStatus === 'open' ? ' selected' : '') + '>Ouverts</option><option value="resolved"' + (f.issueStatus === 'resolved' ? ' selected' : '') + '>Résolus</option><option value="ignored"' + (f.issueStatus === 'ignored' ? ' selected' : '') + '>Ignorés</option><option value="all"' + (f.issueStatus === 'all' ? ' selected' : '') + '>Tous</option></select>' +
      '<select id="f-issue-kind" class="adm-sel"><option value="all"' + (f.issueKind === 'all' ? ' selected' : '') + '>Tous types</option><option value="error"' + (f.issueKind === 'error' ? ' selected' : '') + '>Crash JS</option><option value="rejection"' + (f.issueKind === 'rejection' ? ' selected' : '') + '>Promesse</option><option value="crypto"' + (f.issueKind === 'crypto' ? ' selected' : '') + '>E2EE Crypto</option><option value="media"' + (f.issueKind === 'media' ? ' selected' : '') + '>Caméra/Micro</option><option value="api"' + (f.issueKind === 'api' ? ' selected' : '') + '>API / Réseau</option><option value="resource"' + (f.issueKind === 'resource' ? ' selected' : '') + '>Ressources</option><option value="console"' + (f.issueKind === 'console' ? ' selected' : '') + '>Console</option></select>' +
      '<select id="f-issue-sev" class="adm-sel"><option value="all"' + (f.issueSeverity === 'all' ? ' selected' : '') + '>Toutes gravités</option><option value="fatal"' + (f.issueSeverity === 'fatal' ? ' selected' : '') + '>Fatal</option><option value="error"' + (f.issueSeverity === 'error' ? ' selected' : '') + '>Erreur</option><option value="warn"' + (f.issueSeverity === 'warn' ? ' selected' : '') + '>Avertissement</option></select>' +
      '<button class="adm-btn sm" id="apply-issue-filters">Filtrer</button>' +
      '</div>' +
      '<div class="adm-list">' + (rows || '<div class="adm-empty">Aucun incident ne correspond aux filtres.</div>') + '</div>' +
      '</section>';
  }

  function renderAnalytics() {
    var an = state.analytics;
    if (!an) return '<div class="adm-empty">Chargement de l’analytique…</div>';
    var vs = an.vitalsSummary || {};
    var prof = an.serverProfiler || {};
    var d = an.distributions || {};

    var serverRoutes = (prof.routes || []).map(function (r) {
      return '<tr><td class="adm-mono">' + esc(r.route) + '</td><td>' + r.count + '</td><td>' + (r.errors > 0 ? '<span class="adm-badge ko">' + r.errors + '</span>' : '0') + '</td><td>' + r.avgMs + ' ms</td><td><b>' + r.p95Ms + ' ms</b></td><td>' + r.maxMs + ' ms</td></tr>';
    }).join('');

    var clientRoutes = (an.clientApiStats || []).map(function (r) {
      return '<tr><td class="adm-mono">' + esc(r.route) + '</td><td>' + r.count + '</td><td>' + (r.errors > 0 ? '<span class="adm-badge warn">' + r.errors + '</span>' : '0') + '</td><td>' + r.avgMs + ' ms</td><td><b>' + r.p95Ms + ' ms</b></td></tr>';
    }).join('');

    return '<section class="adm-card">' +
      '<div class="adm-card-head"><h2 class="adm-card-title">Core Web Vitals (vitesse réelle sur les téléphones)</h2><span class="adm-badge">' + (vs.samplesCount || 0) + ' mesure(s)</span></div>' +
      '<div class="adm-vitals-grid">' +
      '<div class="adm-kpi"><span class="adm-kpi-lbl">TTFB ' + vitalBadge(vs.ttfb?.p75, 800, 1800) + '</span><span class="adm-kpi-val">' + (vs.ttfb?.p75 || 0) + '<small style="font-size:13px">ms</small></span><span class="adm-kpi-sub">p50: ' + (vs.ttfb?.p50 || 0) + 'ms · p95: ' + (vs.ttfb?.p95 || 0) + 'ms</span></div>' +
      '<div class="adm-kpi"><span class="adm-kpi-lbl">FCP ' + vitalBadge(vs.fcp?.p75, 1800, 3000) + '</span><span class="adm-kpi-val">' + (vs.fcp?.p75 || 0) + '<small style="font-size:13px">ms</small></span><span class="adm-kpi-sub">p50: ' + (vs.fcp?.p50 || 0) + 'ms · p95: ' + (vs.fcp?.p95 || 0) + 'ms</span></div>' +
      '<div class="adm-kpi"><span class="adm-kpi-lbl">LCP ' + vitalBadge(vs.lcp?.p75, 2500, 4000) + '</span><span class="adm-kpi-val">' + (vs.lcp?.p75 || 0) + '<small style="font-size:13px">ms</small></span><span class="adm-kpi-sub">p50: ' + (vs.lcp?.p50 || 0) + 'ms · p95: ' + (vs.lcp?.p95 || 0) + 'ms</span></div>' +
      '<div class="adm-kpi"><span class="adm-kpi-lbl">CLS ' + vitalBadge(vs.cls?.p75, 0.1, 0.25) + '</span><span class="adm-kpi-val">' + (vs.cls?.p75 || 0) + '</span><span class="adm-kpi-sub">p50: ' + (vs.cls?.p50 || 0) + ' · p95: ' + (vs.cls?.p95 || 0) + '</span></div>' +
      '<div class="adm-kpi"><span class="adm-kpi-lbl">Load ' + vitalBadge(vs.load?.p75, 3000, 5500) + '</span><span class="adm-kpi-val">' + (vs.load?.p75 || 0) + '<small style="font-size:13px">ms</small></span><span class="adm-kpi-sub">p50: ' + (vs.load?.p50 || 0) + 'ms · p95: ' + (vs.load?.p95 || 0) + 'ms</span></div>' +
      '</div></section>' +

      '<div class="adm-grid-eq">' +
      '<section class="adm-card"><div class="adm-card-head"><h2 class="adm-card-title">Profileur API Serveur</h2><span class="adm-badge">' + (prof.totalRequests || 0) + ' req · p95 ' + (prof.p95Ms || 0) + 'ms</span></div>' +
      '<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Route</th><th>Appels</th><th>Err</th><th>Moy</th><th>p95</th><th>Max</th></tr></thead><tbody>' +
      (serverRoutes || '<tr><td colspan="6" class="adm-empty">Aucune requête mesurée.</td></tr>') +
      '</tbody></table></div></section>' +

      '<section class="adm-card"><div class="adm-card-head"><h2 class="adm-card-title">Latence réseau vue par les téléphones</h2><span class="adm-badge">Client RTT</span></div>' +
      '<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Route</th><th>Appels</th><th>Err</th><th>Moy</th><th>p95</th></tr></thead><tbody>' +
      (clientRoutes || '<tr><td colspan="5" class="adm-empty">Aucune mesure client reçue.</td></tr>') +
      '</tbody></table></div></section>' +
      '</div>' +

      '<div class="adm-grid3">' +
      renderDistBlock('Fonctionnalités les plus utilisées', d.topEvents) +
      renderDistBlock('Designs & Thèmes actifs', [].concat(d.designs || [], (d.themes || []).map(function (t) { return { label: 'Thème: ' + t.label, count: t.count }; }))) +
      renderDistBlock('Modes, Navigateurs & OS', [].concat(d.displayModes || [], d.os || [], d.browsers || []).slice(0, 12)) +
      '</div>';
  }

  function renderSessions() {
    var f = state.filters;
    var rows = (state.sessions || []).map(function (s) {
      var hasBug = (s.crashesCount + s.errorsCount) > 0;
      return '<button class="adm-row" data-session="' + esc(s.sessionId) + '">' +
        '<div class="adm-row-top">' +
        '<span class="adm-row-title"><b>' + esc(s.model) + '</b> · ' + esc(s.os) + ' · ' + esc(s.browser) + ' <span class="adm-mono adm-muted">(' + esc(s.sessionId) + ')</span></span>' +
        '<span style="display:flex;gap:6px">' +
        '<span class="adm-badge">' + esc(s.displayMode) + '</span>' +
        (hasBug ? '<span class="adm-badge ko">' + s.crashesCount + ' crash / ' + s.errorsCount + ' err</span>' : '<span class="adm-badge ok">Saine</span>') +
        '</span></div>' +
        '<div class="adm-row-meta">' +
        '<span>Durée : ' + s.durationSec + 's</span>' +
        '<span>' + s.eventsCount + ' événement(s)</span>' +
        (s.views && s.views.length ? '<span>Vues : ' + esc(s.views.join(' → ')) + '</span>' : '') +
        (s.roomCodes && s.roomCodes.length ? '<span class="adm-mono">Salons : ' + esc(s.roomCodes.join(', ')) + '</span>' : '') +
        '<span>' + esc(fmtAgo(s.lastSeen)) + '</span>' +
        '</div></button>';
    }).join('');

    return '<section class="adm-card">' +
      '<div class="adm-card-head"><h2 class="adm-card-title">Sessions & Parcours utilisateurs (Replay chronologique)</h2><span class="adm-badge">' + (state.sessions || []).length + ' session(s)</span></div>' +
      '<div class="adm-toolbar">' +
      '<input id="f-sess-q" class="adm-inp" placeholder="Rechercher session, modèle, pid, salon…" value="' + esc(f.sessQ) + '">' +
      '<label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;cursor:pointer"><input id="f-sess-err" type="checkbox"' + (f.sessOnlyErrors ? ' checked' : '') + '> Avec erreurs uniquement</label>' +
      '<button class="adm-btn sm" id="apply-sess-filters">Filtrer</button>' +
      '</div>' +
      '<div class="adm-list">' + (rows || '<div class="adm-empty">Aucune session enregistrée pour ces critères.</div>') + '</div>' +
      '</section>';
  }

  function renderEvents() {
    var f = state.filters;
    var rows = (state.events || []).map(function (e) {
      var dev = e.device ? (e.device.model + ' · ' + e.device.os + ' · ' + e.device.browser) : 'Serveur';
      var msg = e.meta && (e.meta.message || e.meta.view || e.meta.path || e.meta.scope || '') ? String(e.meta.message || e.meta.view || e.meta.path || e.meta.scope) : '';
      return '<button class="adm-row" data-ev="' + esc(e.id) + '">' +
        '<div class="adm-row-top"><span class="adm-row-title adm-mono">' + esc(e.name) + (msg ? ' · ' + esc(msg) : '') + '</span><span style="display:flex;gap:6px"><span class="adm-badge">' + esc(e.source) + '</span>' + sevBadge(e.severity) + '</span></div>' +
        '<div class="adm-row-meta"><span>' + esc(e.category) + '</span><span>' + esc(dev) + '</span>' + (e.pid ? '<span class="adm-mono">pid:' + esc(e.pid.slice(0, 8)) + '</span>' : '') + (e.roomCode ? '<span class="adm-mono">salon:' + esc(e.roomCode) + '</span>' : '') + '<span>' + esc(fmtTime(e.ts)) + '</span></div>' +
        '</button>';
    }).join('');

    return '<section class="adm-card">' +
      '<div class="adm-card-head"><h2 class="adm-card-title">Journal détaillé des événements & activités</h2><div class="adm-form-row"><button class="adm-btn line sm" id="export-events-csv">Exporter CSV</button><button class="adm-btn line sm" id="clear-events">Vider le journal</button></div></div>' +
      '<div class="adm-toolbar">' +
      '<input id="f-ev-q" class="adm-inp" placeholder="Rechercher événement, erreur, salon, pid…" value="' + esc(f.evQ) + '">' +
      '<input id="f-ev-model" class="adm-inp" style="max-width:190px" placeholder="Modèle de téléphone…" value="' + esc(f.evModel) + '">' +
      '<select id="f-ev-cat" class="adm-sel"><option value="all"' + (f.evCategory === 'all' ? ' selected' : '') + '>Toutes catégories</option><option value="crash"' + (f.evCategory === 'crash' ? ' selected' : '') + '>Crashs</option><option value="room"' + (f.evCategory === 'room' ? ' selected' : '') + '>Salons</option><option value="game"' + (f.evCategory === 'game' ? ' selected' : '') + '>Jeux & Ludo</option><option value="media"' + (f.evCategory === 'media' ? ' selected' : '') + '>Médias</option><option value="auth"' + (f.evCategory === 'auth' ? ' selected' : '') + '>Auth & Sécurité</option><option value="nav"' + (f.evCategory === 'nav' ? ' selected' : '') + '>Navigation</option><option value="ui"' + (f.evCategory === 'ui' ? ' selected' : '') + '>UI / Thème</option><option value="lifecycle"' + (f.evCategory === 'lifecycle' ? ' selected' : '') + '>Cycle de vie</option><option value="system"' + (f.evCategory === 'system' ? ' selected' : '') + '>Système</option></select>' +
      '<select id="f-ev-src" class="adm-sel"><option value="all"' + (f.evSource === 'all' ? ' selected' : '') + '>Client + Serveur</option><option value="client"' + (f.evSource === 'client' ? ' selected' : '') + '>Client (Téléphones)</option><option value="server"' + (f.evSource === 'server' ? ' selected' : '') + '>Serveur</option></select>' +
      '<select id="f-ev-sev" class="adm-sel"><option value="all"' + (f.evSeverity === 'all' ? ' selected' : '') + '>Toutes gravités</option><option value="fatal"' + (f.evSeverity === 'fatal' ? ' selected' : '') + '>Fatal</option><option value="error"' + (f.evSeverity === 'error' ? ' selected' : '') + '>Erreur</option><option value="warn"' + (f.evSeverity === 'warn' ? ' selected' : '') + '>Warn</option><option value="info"' + (f.evSeverity === 'info' ? ' selected' : '') + '>Info</option></select>' +
      '<button class="adm-btn sm" id="apply-ev-filters">Filtrer</button>' +
      '</div>' +
      '<div class="adm-list">' + (rows || '<div class="adm-empty">Aucun événement enregistré.</div>') + '</div>' +
      '</section>';
  }

  function renderDevices() {
    var rows = (state.devices || []).map(function (d) {
      var modeLbl = d.displayMode === 'pwa' ? 'PWA' : d.displayMode === 'iframe' ? 'Aperçu' : 'Web';
      var hw = [d.cores ? d.cores + 'c' : '', d.memory ? d.memory + 'Go' : '', d.battery || ''].filter(Boolean).join(' · ') || '—';
      var perms = d.perms || {};
      var permHtml = [permBadge('Notif', perms.notif), permBadge('Mic', perms.mic), permBadge('Cam', perms.cam)].filter(Boolean).join(' ');
      return '<tr>' +
        '<td><b>' + esc(d.model) + '</b>' + (d.brand ? ' <small class="adm-muted">(' + esc(d.brand) + ')</small>' : '') + '<br><small class="adm-muted">' + esc(d.os) + ' · ' + esc(d.browser) + '</small></td>' +
        '<td><span class="adm-badge">' + esc(modeLbl) + '</span>' + (d.swState ? ' <small class="adm-muted">' + esc(d.swState) + '</small>' : '') + '</td>' +
        '<td class="adm-mono">' + esc(d.screen || '—') + '</td>' +
        '<td>' + esc(hw) + (d.storageMb ? '<br><small class="adm-muted">' + esc(d.storageMb) + '</small>' : '') + '</td>' +
        '<td style="white-space:normal;min-width:170px">' + (permHtml || '<span class="adm-muted">—</span>') + '</td>' +
        '<td>' + (d.sessionsCount || 0) + ' / ' + (d.eventsCount || 0) + '</td>' +
        '<td>' + ((d.crashesCount + d.errorsCount) > 0 ? '<span class="adm-badge ko">' + d.crashesCount + ' crash / ' + d.errorsCount + ' err</span>' : '<span class="adm-badge ok">0</span>') + '</td>' +
        '<td>' + esc(fmtAgo(d.lastSeen)) + '</td>' +
        '<td><button class="adm-btn line sm" data-dev-bugs="' + esc(d.model) + '">Bugs</button></td>' +
        '</tr>';
    }).join('');

    return '<section class="adm-card">' +
      '<div class="adm-card-head"><h2 class="adm-card-title">Modèles de téléphone, Matériel & Permissions</h2><span class="adm-badge">' + (state.devices || []).length + ' profil(s)</span></div>' +
      '<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Modèle / OS</th><th>Mode / SW</th><th>Écran</th><th>Matériel / Stockage</th><th>Permissions</th><th>Sess / Évts</th><th>Bugs</th><th>Vu</th><th></th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="9" class="adm-empty">Aucun appareil détecté pour l’instant.</td></tr>') +
      '</tbody></table></div></section>';
  }

  function renderRooms() {
    var rd = state.roomsData || { rooms: [], ipBans: [], storage: { files: [], totalBytes: 0 }, pushStats: {} };
    var roomRows = (rd.rooms || []).map(function (r) {
      return '<tr>' +
        '<td class="adm-mono"><b>' + esc(r.code) + '</b></td>' +
        '<td>' + r.playersCount + ' / 2</td>' +
        '<td>' + (r.ciphered ? '<span class="adm-badge ok">E2EE</span>' : '<span class="adm-badge">Standard</span>') + '</td>' +
        '<td>' + r.onlineCount + ' en ligne · ' + r.sseCount + ' SSE</td>' +
        '<td>' + r.pushCount + ' abo(s)' + (r.ritualEnabled ? ' · <span class="adm-badge gold">Rituel</span>' : '') + '</td>' +
        '<td>rev ' + r.rev + '</td>' +
        '<td>' + esc(fmtAgo(r.lastActiveAt)) + '</td>' +
        '<td style="display:flex;gap:6px"><button class="adm-btn line xs" data-kick-sse="' + esc(r.code) + '">Couper SSE</button><button class="adm-btn ko xs" data-del-room="' + esc(r.code) + '">Supprimer</button></td>' +
        '</tr>';
    }).join('');

    var banRows = (rd.ipBans || []).map(function (b) {
      return '<tr><td class="adm-mono">' + esc(b.key) + '</td><td>' + b.strikes + '</td><td>' + Math.ceil((b.remainingMs || 0) / 60000) + ' min</td><td><button class="adm-btn line sm" data-unban="' + esc(b.key) + '">Débloquer</button></td></tr>';
    }).join('');

    var storageRows = ((rd.storage && rd.storage.files) || []).map(function (f) {
      return '<tr><td class="adm-mono">' + esc(f.name) + '</td><td><b>' + fmtBytes(f.bytes) + '</b></td><td>' + (f.mtime ? esc(fmtAgo(f.mtime)) : '—') + '</td></tr>';
    }).join('');

    var pwFormHtml = !state.envLocked
      ? '<div style="border-top:1px solid var(--border);padding-top:12px;display:grid;gap:8px">' +
        '<b>Changer le mot de passe administrateur</b>' +
        '<form id="adm-pw-form" class="adm-form-row">' +
        '<input id="pw-cur" type="password" class="adm-inp" style="max-width:220px;height:36px" placeholder="Mot de passe actuel" required>' +
        '<input id="pw-new" type="password" class="adm-inp" style="max-width:240px;height:36px" placeholder="Nouveau (8+ car.)" required minlength="8">' +
        '<button type="submit" class="adm-btn sm">Mettre à jour</button>' +
        '</form></div>'
      : '<p class="adm-muted">Le mot de passe administrateur est verrouillé par la variable serveur <span class="adm-mono">ADMIN_PASSCODE</span>.</p>';

    return '<section class="adm-card">' +
      '<div class="adm-card-head"><h2 class="adm-card-title">Salons actifs (métadonnées zéro-connaissance)</h2><span class="adm-badge">' + (rd.rooms || []).length + ' salon(s)</span></div>' +
      '<p class="adm-muted">Les messages, photos et défis restent chiffrés de bout en bout côté client : seules les métadonnées techniques apparaissent ici.</p>' +
      '<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Code</th><th>Joueurs</th><th>Chiffrement</th><th>Présence / SSE</th><th>Push / Rituel</th><th>Révision</th><th>Activité</th><th>Actions</th></tr></thead><tbody>' +
      (roomRows || '<tr><td colspan="8" class="adm-empty">Aucun salon actif actuellement.</td></tr>') +
      '</tbody></table></div></section>' +

      '<div class="adm-grid-eq">' +
      '<section class="adm-card"><div class="adm-card-head"><h2 class="adm-card-title">Stockage disque (DATA_DIR)</h2><span class="adm-badge">' + fmtBytes(rd.storage?.totalBytes || 0) + ' total</span></div>' +
      '<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Fichier</th><th>Taille</th><th>Modifié</th></tr></thead><tbody>' + storageRows + '</tbody></table></div></section>' +

      '<section class="adm-card"><div class="adm-card-head"><h2 class="adm-card-title">Maintenance & Opérations serveur</h2></div>' +
      '<div style="display:grid;gap:8px">' +
      '<div class="adm-form-row">' +
      '<button class="adm-btn line sm" id="maint-purge-rooms">Purger salons & transferts expirés</button>' +
      '<button class="adm-btn line sm" id="maint-prune-tel">Nettoyer télémétrie &gt; 14 jours</button>' +
      '</div>' +
      '<div class="adm-kv" style="margin-top:4px">' +
      '<div class="adm-kv-box"><small>Thème console</small><div style="display:flex;gap:6px;margin-top:4px"><button class="adm-btn xs ' + (state.theme === '' ? '' : 'line') + '" data-adm-theme="">Auto</button><button class="adm-btn xs ' + (state.theme === 'light' ? '' : 'line') + '" data-adm-theme="light">Clair</button><button class="adm-btn xs ' + (state.theme === 'dark' ? '' : 'line') + '" data-adm-theme="dark">Sombre</button></div></div>' +
      '<div class="adm-kv-box"><small>Flux temps réel (SSE)</small><div style="display:flex;gap:6px;margin-top:4px"><button class="adm-btn xs ' + (state.live ? '' : 'line') + '" id="toggle-live">' + (state.live ? 'Activé' : 'En pause') + '</button></div></div>' +
      '</div>' +
      pwFormHtml +
      '</div></section>' +
      '</div>' +

      '<section class="adm-card">' +
      '<div class="adm-card-head"><h2 class="adm-card-title">Blocages IP actifs (anti brute-force)</h2><span class="adm-badge">' + (rd.ipBans || []).length + '</span></div>' +
      '<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Portée / IP</th><th>Récidives</th><th>Restant</th><th></th></tr></thead><tbody>' +
      (banRows || '<tr><td colspan="4" class="adm-empty">Aucun blocage IP en cours.</td></tr>') +
      '</tbody></table></div></section>';
  }

  function renderIssueModal() {
    var iss = state.selectedIssue;
    if (!iss) return '';
    var samples = iss.samples || [];
    var idx = Math.min(state.selectedSampleIdx || 0, Math.max(0, samples.length - 1));
    var sp = samples[idx] || {};
    var dev = sp.device || {};
    var crumbsHtml = (sp.breadcrumbs && sp.breadcrumbs.length)
      ? sp.breadcrumbs.map(function (b) {
        return '<div class="adm-crumb"><span><b class="adm-mono">[' + esc(b.type) + ']</b> ' + esc(b.label) + '</span><span class="adm-muted">' + esc(fmtTime(b.ts)) + '</span></div>';
      }).join('')
      : '<div class="adm-empty">Aucune trace d’actions enregistrée avant cet incident.</div>';

    var sampleBtns = samples.length > 1
      ? '<div style="display:flex;gap:6px;flex-wrap:wrap">' + samples.map(function (s, n) {
        return '<button class="adm-btn sm ' + (n === idx ? '' : 'line') + '" data-sample="' + n + '">#' + (n + 1) + ' · ' + esc(s.device?.model || '?') + '</button>';
      }).join('') + '</div>'
      : '';

    return '<div class="adm-modal-bg" id="modal-bg"><div class="adm-modal">' +
      '<div class="adm-card-head"><div><h2 class="adm-card-title">' + esc(iss.title) + '</h2><p class="adm-muted">' + esc(iss.message) + '</p></div><button class="adm-btn line sm" id="close-modal">Fermer</button></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
      (iss.regressed ? '<span class="adm-badge ko">Régression détectée</span>' : '') +
      sevBadge(iss.severity) + statusBadge(iss.status) +
      '<span class="adm-badge">' + iss.count + ' occurrence(s)</span>' +
      '<span class="adm-badge">' + (iss.affectedPids ? iss.affectedPids.length : 0) + ' appareil(s)</span>' +
      '<span class="adm-muted">Dernier : ' + esc(fmtTime(iss.lastSeen)) + '</span>' +
      '</div>' +
      sampleBtns +
      '<div class="adm-kv">' +
      '<div class="adm-kv-box"><small>Modèle de téléphone</small><b>' + esc(dev.model || '—') + (dev.brand ? ' (' + esc(dev.brand) + ')' : '') + '</b></div>' +
      '<div class="adm-kv-box"><small>Système & Navigateur</small><b>' + esc((dev.os || '—') + ' · ' + (dev.browser || '—')) + '</b></div>' +
      '<div class="adm-kv-box"><small>Écran & Matériel</small><b>' + esc((dev.screen || '—') + (dev.cores ? ' · ' + dev.cores + 'c' : '') + (dev.battery ? ' · ' + dev.battery : '')) + '</b></div>' +
      '<div class="adm-kv-box"><small>Réseau, SW & Vue</small><b>' + esc((dev.network || (dev.online ? 'En ligne' : 'Hors ligne')) + (dev.swState ? ' · SW:' + dev.swState : '') + ' · vue:' + (sp.view || '—')) + '</b></div>' +
      '</div>' +
      '<div><small class="adm-muted">Stack trace</small><pre class="adm-pre">' + esc(sp.stack || iss.stack || 'Aucune stack disponible') + '</pre></div>' +
      '<div><small class="adm-muted">Fil d’actions avant le bug (Breadcrumbs)</small><div class="adm-crumbs">' + crumbsHtml + '</div></div>' +
      '<div style="display:grid;gap:6px"><small class="adm-muted">Note développeur (persistée)</small>' +
      '<div class="adm-form-row"><textarea id="issue-note-input" class="adm-textarea" placeholder="Cause identifiée, correctif prévu…">' + esc(iss.note || '') + '</textarea><button class="adm-btn sm" id="save-issue-note">Enregistrer la note</button></div></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between">' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
      (iss.status !== 'resolved' ? '<button class="adm-btn sm" data-set-issue="resolved">Marquer résolu</button>' : '<button class="adm-btn line sm" data-set-issue="open">Rouvrir</button>') +
      (iss.status !== 'ignored' ? '<button class="adm-btn line sm" data-set-issue="ignored">Ignorer</button>' : '') +
      (sp.sessionId ? '<button class="adm-btn line sm" data-jump-session="' + esc(sp.sessionId) + '">Voir le parcours session</button>' : '') +
      '</div>' +
      '<button class="adm-btn line sm" id="copy-issue">Copier le rapport complet</button>' +
      '</div>' +
      '</div></div>';
  }

  function renderSessionModal() {
    var sess = state.selectedSession;
    if (!sess) return '';
    var dev = sess.device || {};
    var vit = sess.vitals;
    var tlHtml = (sess.timeline || []).map(function (ev) {
      var isErr = ev.severity === 'error' || ev.severity === 'fatal';
      return '<div class="adm-tl-item' + (isErr ? ' err' : '') + '">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
        '<span class="adm-mono"><b>[' + esc(ev.category) + ']</b> ' + esc(ev.name) + '</span>' +
        '<span class="adm-muted">' + esc(fmtTime(ev.ts)) + '</span>' +
        '</div>' +
        (ev.roomCode || (ev.meta && ev.meta.message) ? '<div class="adm-muted">' + (ev.roomCode ? '#' + esc(ev.roomCode) + ' · ' : '') + esc(ev.meta?.message || ev.meta?.view || '') + '</div>' : '') +
        '</div>';
    }).join('');

    return '<div class="adm-modal-bg" id="modal-bg"><div class="adm-modal">' +
      '<div class="adm-card-head"><div><h2 class="adm-card-title">Parcours session · <span class="adm-mono">' + esc(sess.sessionId) + '</span></h2><p class="adm-muted">' + esc((dev.model || 'Appareil') + ' · ' + (dev.os || '') + ' · ' + (dev.browser || '')) + '</p></div><button class="adm-btn line sm" id="close-modal">Fermer</button></div>' +
      (vit ? '<div class="adm-kv"><div class="adm-kv-box"><small>TTFB / FCP</small><b>' + (vit.ttfbMs || '—') + 'ms / ' + (vit.fcpMs || '—') + 'ms</b></div><div class="adm-kv-box"><small>LCP / Load</small><b>' + (vit.lcpMs || '—') + 'ms / ' + (vit.loadMs || '—') + 'ms</b></div><div class="adm-kv-box"><small>CLS / LongTasks</small><b>' + (vit.cls || 0) + ' / ' + (vit.longTasks || 0) + '</b></div></div>' : '') +
      '<div class="adm-timeline">' + (tlHtml || '<div class="adm-empty">Aucun événement dans cette session.</div>') + '</div>' +
      '</div></div>';
  }

  function renderEventModal() {
    var ev = state.selectedEvent;
    if (!ev) return '';
    return '<div class="adm-modal-bg" id="modal-bg"><div class="adm-modal">' +
      '<div class="adm-card-head"><div><h2 class="adm-card-title adm-mono">' + esc(ev.name) + '</h2><p class="adm-muted">' + esc(fmtTime(ev.ts)) + ' · ' + esc(ev.source) + ' / ' + esc(ev.category) + '</p></div><div class="adm-form-row">' +
      (ev.sessionId ? '<button class="adm-btn line sm" data-jump-session="' + esc(ev.sessionId) + '">Voir la session</button>' : '') +
      '<button class="adm-btn line sm" id="close-modal">Fermer</button></div></div>' +
      '<pre class="adm-pre">' + esc(JSON.stringify(ev, null, 2)) + '</pre>' +
      '</div></div>';
  }

  function render() {
    if (!state.token) {
      renderAuth();
      return;
    }
    var openCount = state.overview?.kpis?.openIssues || 0;
    var tabs = [
      { id: 'overview', label: 'Vue d’ensemble' },
      { id: 'crashlytics', label: 'Crashlytics', badge: openCount > 0 ? openCount : 0 },
      { id: 'analytics', label: 'Analytique & Perf' },
      { id: 'sessions', label: 'Sessions & Parcours' },
      { id: 'events', label: 'Événements & Activités' },
      { id: 'devices', label: 'Appareils & Modèles' },
      { id: 'rooms', label: 'Salons & Maintenance' },
    ];

    var body = '';
    if (state.tab === 'overview') body = renderOverview();
    else if (state.tab === 'crashlytics') body = renderCrashlytics();
    else if (state.tab === 'analytics') body = renderAnalytics();
    else if (state.tab === 'sessions') body = renderSessions();
    else if (state.tab === 'events') body = renderEvents();
    else if (state.tab === 'devices') body = renderDevices();
    else if (state.tab === 'rooms') body = renderRooms();

    root.innerHTML =
      '<div class="adm-shell">' +
      '<header class="adm-top">' +
      '<div class="adm-top-l"><span class="adm-logo">DUOVA Console</span><span id="live-badge" class="adm-badge ' + (state.sseConnected ? 'ok' : '') + '"><span class="adm-dot"></span>' + (state.sseConnected ? 'Temps réel' : 'Manuel') + '</span></div>' +
      '<div class="adm-top-r">' +
      '<button class="adm-btn line sm" id="btn-refresh">Actualiser</button>' +
      '<button class="adm-btn line sm" id="btn-export">Exporter JSON</button>' +
      '<a class="adm-btn line sm" href="/">Ouvrir DUOVA</a>' +
      '<button class="adm-btn line sm" id="btn-logout">Déconnexion</button>' +
      '</div></header>' +
      '<nav class="adm-tabs">' +
      tabs.map(function (t) {
        return '<button class="adm-tab' + (state.tab === t.id ? ' on' : '') + '" data-tab="' + t.id + '">' + esc(t.label) + (t.badge ? '<span class="cnt">' + t.badge + '</span>' : '') + '</button>';
      }).join('') +
      '</nav>' +
      body +
      '</div>' +
      renderIssueModal() +
      renderSessionModal() +
      renderEventModal();

    bindEvents();
  }

  function bindEvents() {
    root.querySelectorAll('[data-tab]').forEach(function (el) {
      el.addEventListener('click', function () {
        state.tab = el.dataset.tab;
        loadTabData(false);
      });
    });

    var btnRef = document.getElementById('btn-refresh');
    if (btnRef) btnRef.addEventListener('click', function () { loadTabData(false); toast('Données actualisées'); });

    var btnLogout = document.getElementById('btn-logout');
    if (btnLogout) btnLogout.addEventListener('click', function () { state.token = ''; closeSse(); render(); });

    var btnExp = document.getElementById('btn-export');
    if (btnExp) {
      btnExp.addEventListener('click', async function () {
        try {
          var data = await api('/export');
          downloadBlob('duova-diagnostics-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(data, null, 2), 'application/json');
          toast('Export diagnostic téléchargé');
        } catch (e) { toast(e.message); }
      });
    }

    var expIssCsv = document.getElementById('export-issues-csv');
    if (expIssCsv) {
      expIssCsv.addEventListener('click', function () {
        var rows = [['ID', 'Gravite', 'Statut', 'Regression', 'Type', 'Titre', 'Message', 'Occurrences', 'Source', 'Note', 'DerniereOccurrence'].join(',')];
        (state.issues || []).forEach(function (i) {
          rows.push([
            safeCsvCell(i.id),
            safeCsvCell(i.severity),
            safeCsvCell(i.status),
            safeCsvCell(i.regressed ? 'oui' : 'non'),
            safeCsvCell(i.kind),
            safeCsvCell(i.title),
            safeCsvCell(i.message),
            safeCsvCell(i.count),
            safeCsvCell(i.source),
            safeCsvCell(i.note || ''),
            safeCsvCell(new Date(i.lastSeen || 0).toISOString()),
          ].join(','));
        });
        downloadBlob('duova-crashlytics-' + new Date().toISOString().slice(0, 10) + '.csv', rows.join('\n'), 'text/csv;charset=utf-8');
        toast('CSV Crashlytics téléchargé');
      });
    }

    var expEvCsv = document.getElementById('export-events-csv');
    if (expEvCsv) {
      expEvCsv.addEventListener('click', function () {
        var rows = [['Date', 'Source', 'Categorie', 'Evenement', 'Gravite', 'Modele', 'OS', 'Salon', 'Session'].join(',')];
        (state.events || []).forEach(function (e) {
          rows.push([
            safeCsvCell(new Date(e.ts || 0).toISOString()),
            safeCsvCell(e.source),
            safeCsvCell(e.category),
            safeCsvCell(e.name),
            safeCsvCell(e.severity),
            safeCsvCell(e.device?.model || 'Serveur'),
            safeCsvCell(e.device?.os || ''),
            safeCsvCell(e.roomCode || ''),
            safeCsvCell(e.sessionId || ''),
          ].join(','));
        });
        downloadBlob('duova-events-' + new Date().toISOString().slice(0, 10) + '.csv', rows.join('\n'), 'text/csv;charset=utf-8');
        toast('CSV Événements téléchargé');
      });
    }

    var applyIss = document.getElementById('apply-issue-filters');
    if (applyIss) {
      applyIss.addEventListener('click', function () {
        state.filters.issueQ = document.getElementById('f-issue-q').value || '';
        state.filters.issueModel = document.getElementById('f-issue-model').value || '';
        state.filters.issueStatus = document.getElementById('f-issue-status').value || 'open';
        state.filters.issueKind = document.getElementById('f-issue-kind').value || 'all';
        state.filters.issueSeverity = document.getElementById('f-issue-sev').value || 'all';
        loadTabData(false);
      });
    }

    var applySess = document.getElementById('apply-sess-filters');
    if (applySess) {
      applySess.addEventListener('click', function () {
        state.filters.sessQ = document.getElementById('f-sess-q').value || '';
        state.filters.sessOnlyErrors = Boolean(document.getElementById('f-sess-err').checked);
        loadTabData(false);
      });
    }

    var applyEv = document.getElementById('apply-ev-filters');
    if (applyEv) {
      applyEv.addEventListener('click', function () {
        state.filters.evQ = document.getElementById('f-ev-q').value || '';
        state.filters.evModel = document.getElementById('f-ev-model').value || '';
        state.filters.evCategory = document.getElementById('f-ev-cat').value || 'all';
        state.filters.evSource = document.getElementById('f-ev-src').value || 'all';
        state.filters.evSeverity = document.getElementById('f-ev-sev').value || 'all';
        loadTabData(false);
      });
    }

    var purgeBtn = document.getElementById('purge-resolved');
    if (purgeBtn) {
      purgeBtn.addEventListener('click', async function () {
        try {
          var r = await api('/issues?scope=resolved', { method: 'DELETE' });
          toast((r.removed || 0) + ' incident(s) purgé(s)');
          loadTabData(false);
        } catch (e) { toast(e.message); }
      });
    }

    var clearEvBtn = document.getElementById('clear-events');
    if (clearEvBtn) {
      clearEvBtn.addEventListener('click', async function () {
        try {
          var r = await api('/events', { method: 'DELETE' });
          toast((r.removed || 0) + ' événement(s) vidé(s)');
          loadTabData(false);
        } catch (e) { toast(e.message); }
      });
    }

    root.querySelectorAll('[data-issue]').forEach(function (el) {
      el.addEventListener('click', async function () {
        try {
          var d = await api('/issues/' + encodeURIComponent(el.dataset.issue));
          state.selectedIssue = d.issue;
          state.selectedSampleIdx = 0;
          state.selectedSession = null;
          state.selectedEvent = null;
          render();
        } catch (e) { toast(e.message); }
      });
    });

    async function openSessionModal(sid) {
      try {
        var d = await api('/sessions/' + encodeURIComponent(sid));
        state.selectedIssue = null;
        state.selectedEvent = null;
        state.selectedSession = d.session;
        render();
      } catch (e) { toast(e.message); }
    }

    root.querySelectorAll('[data-session]').forEach(function (el) {
      el.addEventListener('click', function () { openSessionModal(el.dataset.session); });
    });

    root.querySelectorAll('[data-jump-session]').forEach(function (el) {
      el.addEventListener('click', function () { openSessionModal(el.dataset.jumpSession); });
    });

    root.querySelectorAll('[data-ev]').forEach(function (el) {
      el.addEventListener('click', function () {
        var found = (state.events || []).find(function (x) { return x.id === el.dataset.ev; }) ||
          (state.overview?.recentEvents || []).find(function (x) { return x.id === el.dataset.ev; });
        if (found) {
          state.selectedIssue = null;
          state.selectedSession = null;
          state.selectedEvent = found;
          render();
        }
      });
    });

    root.querySelectorAll('[data-dev-bugs]').forEach(function (el) {
      el.addEventListener('click', function () {
        state.filters.issueModel = el.dataset.devBugs;
        state.filters.issueStatus = 'all';
        state.tab = 'crashlytics';
        loadTabData(false);
      });
    });

    root.querySelectorAll('[data-kick-sse]').forEach(function (el) {
      el.addEventListener('click', async function () {
        try {
          var r = await api('/rooms/' + encodeURIComponent(el.dataset.kickSse) + '/kick-sse', { method: 'POST', body: '{}' });
          toast((r.closed || 0) + ' connexion(s) SSE coupée(s)');
          loadTabData(false);
        } catch (e) { toast(e.message); }
      });
    });

    root.querySelectorAll('[data-del-room]').forEach(function (el) {
      el.addEventListener('click', async function () {
        var code = el.dataset.delRoom;
        if (el.dataset.armed !== '1') {
          el.dataset.armed = '1';
          el.textContent = 'Confirmer ?';
          setTimeout(function () { el.dataset.armed = ''; el.textContent = 'Supprimer'; }, 3500);
          return;
        }
        try {
          await api('/rooms/' + encodeURIComponent(code), { method: 'DELETE' });
          toast('Salon ' + code + ' supprimé');
          loadTabData(false);
        } catch (e) { toast(e.message); }
      });
    });

    var maintPurge = document.getElementById('maint-purge-rooms');
    if (maintPurge) {
      maintPurge.addEventListener('click', async function () {
        try {
          var r = await api('/maintenance/purge-rooms', { method: 'POST', body: '{}' });
          toast('Nettoyage : ' + r.expiredRooms + ' salon(s), ' + r.expiredTransfers + ' transfert(s)');
          loadTabData(false);
        } catch (e) { toast(e.message); }
      });
    }

    var maintPrune = document.getElementById('maint-prune-tel');
    if (maintPrune) {
      maintPrune.addEventListener('click', async function () {
        try {
          var r = await api('/maintenance/prune-telemetry', { method: 'POST', body: JSON.stringify({ maxAgeDays: 14 }) });
          toast('Supprimé : ' + r.removedEvents + ' évts, ' + r.removedIssues + ' incidents');
          loadTabData(false);
        } catch (e) { toast(e.message); }
      });
    }

    var pwForm = document.getElementById('adm-pw-form');
    if (pwForm) {
      pwForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        var cur = document.getElementById('pw-cur').value || '';
        var nw = document.getElementById('pw-new').value || '';
        try {
          await api('/password', { method: 'POST', body: JSON.stringify({ currentPasscode: cur, newPasscode: nw }) });
          pwForm.reset();
          toast('Mot de passe administrateur mis à jour');
        } catch (err) { toast(err.message); }
      });
    }

    root.querySelectorAll('[data-unban]').forEach(function (el) {
      el.addEventListener('click', async function () {
        try {
          await api('/ipbans/' + encodeURIComponent(el.dataset.unban), { method: 'DELETE' });
          toast('IP débloquée');
          loadTabData(false);
        } catch (e) { toast(e.message); }
      });
    });

    root.querySelectorAll('[data-adm-theme]').forEach(function (el) {
      el.addEventListener('click', function () {
        applyAdminTheme(el.dataset.admTheme);
        render();
      });
    });

    var togLive = document.getElementById('toggle-live');
    if (togLive) {
      togLive.addEventListener('click', function () {
        state.live = !state.live;
        if (state.live) connectSse();
        else closeSse();
        render();
      });
    }

    var closeModal = document.getElementById('close-modal');
    var modalBg = document.getElementById('modal-bg');
    function clearModals() {
      state.selectedIssue = null;
      state.selectedEvent = null;
      state.selectedSession = null;
      render();
    }
    if (closeModal) closeModal.addEventListener('click', clearModals);
    if (modalBg) {
      modalBg.addEventListener('click', function (e) {
        if (e.target === modalBg) clearModals();
      });
    }

    root.querySelectorAll('[data-sample]').forEach(function (el) {
      el.addEventListener('click', function () {
        state.selectedSampleIdx = Number(el.dataset.sample || 0);
        render();
      });
    });

    var saveNoteBtn = document.getElementById('save-issue-note');
    if (saveNoteBtn && state.selectedIssue) {
      saveNoteBtn.addEventListener('click', async function () {
        var note = document.getElementById('issue-note-input')?.value || '';
        try {
          var r = await api('/issues/' + encodeURIComponent(state.selectedIssue.id), {
            method: 'PATCH',
            body: JSON.stringify({ note: note }),
          });
          state.selectedIssue = r.issue;
          toast('Note enregistrée');
          loadTabData(true);
        } catch (e) { toast(e.message); }
      });
    }

    root.querySelectorAll('[data-set-issue]').forEach(function (el) {
      el.addEventListener('click', async function () {
        if (!state.selectedIssue) return;
        try {
          var r = await api('/issues/' + encodeURIComponent(state.selectedIssue.id), {
            method: 'PATCH',
            body: JSON.stringify({ status: el.dataset.setIssue }),
          });
          state.selectedIssue = r.issue;
          toast('Statut mis à jour');
          loadTabData(true);
        } catch (e) { toast(e.message); }
      });
    });

    var copyBtn = document.getElementById('copy-issue');
    if (copyBtn && state.selectedIssue) {
      copyBtn.addEventListener('click', function () {
        var iss = state.selectedIssue;
        var sp = (iss.samples && iss.samples[state.selectedSampleIdx || 0]) || {};
        var txt = [
          'DUOVA Crashlytics Report',
          'Issue: ' + iss.title + ' — ' + iss.message,
          'Severity: ' + iss.severity + ' | Status: ' + iss.status + ' | Count: ' + iss.count + (iss.regressed ? ' | REGRESSION' : ''),
          'Note: ' + (iss.note || '—'),
          'Source: ' + (sp.source || iss.source || 'n/a'),
          'Device: ' + JSON.stringify(sp.device || {}),
          'App Context: ' + JSON.stringify(sp.app || {}),
          'Stack:\n' + (sp.stack || iss.stack || ''),
          'Breadcrumbs:\n' + JSON.stringify(sp.breadcrumbs || [], null, 2),
        ].join('\n');
        navigator.clipboard?.writeText(txt).then(function () {
          toast('Rapport copié dans le presse-papiers');
        }).catch(function () {
          toast('Copie impossible sur ce navigateur');
        });
      });
    }
  }

  async function init() {
    try {
      var st = await fetch(API_BASE + '/status').then(function (r) { return r.json(); });
      state.configured = Boolean(st.configured);
      state.envLocked = Boolean(st.envLocked);
    } catch (e) {
      state.configured = true;
    }
    render();
  }

  init();
})();
