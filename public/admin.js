(function () {
  'use strict';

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
    issues: [],
    events: [],
    devices: [],
    roomsData: null,
    selectedIssue: null,
    selectedSampleIdx: 0,
    selectedEvent: null,
    filters: {
      issueStatus: 'open',
      issueSeverity: 'all',
      issueModel: '',
      issueQ: '',
      evCategory: 'all',
      evSource: 'all',
      evSeverity: 'all',
      evModel: '',
      evQ: '',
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

  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('on'); }, 2600);
  }

  function applyAdminTheme(mode) {
    state.theme = mode === 'light' || mode === 'dark' ? mode : '';
    try {
      if (state.theme) localStorage.setItem('duova_admin_theme', state.theme);
      else localStorage.removeItem('duova_admin_theme');
    } catch (e) {}
    if (state.theme) document.documentElement.dataset.theme = state.theme;
    else delete document.documentElement.dataset.theme;
  }
  applyAdminTheme(state.theme);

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

  async function api(url, opts) {
    opts = opts || {};
    var headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    var res = await fetch(url, Object.assign({}, opts, { headers: headers }));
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
      var res = await api('/api/admin/sse-token', { method: 'POST', body: '{}' });
      if (!res.ticket || !state.token || !state.live) return;
      var es = new EventSource('/api/admin/events/stream?t=' + encodeURIComponent(res.ticket));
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
    }, 600);
  }

  async function loadTabData(silent) {
    if (!state.token) return;
    if (!silent) { state.loading = true; render(); }
    try {
      if (state.tab === 'overview') {
        state.overview = await api('/api/admin/overview');
      } else if (state.tab === 'crashlytics') {
        var f = state.filters;
        var q = new URLSearchParams({ status: f.issueStatus, severity: f.issueSeverity, model: f.issueModel, q: f.issueQ });
        var resI = await api('/api/admin/issues?' + q.toString());
        state.issues = resI.issues || [];
      } else if (state.tab === 'events') {
        var fe = state.filters;
        var qe = new URLSearchParams({ category: fe.evCategory, source: fe.evSource, severity: fe.evSeverity, model: fe.evModel, q: fe.evQ, limit: '250' });
        var resE = await api('/api/admin/events?' + qe.toString());
        state.events = resE.events || [];
      } else if (state.tab === 'devices') {
        var resD = await api('/api/admin/devices');
        state.devices = resD.devices || [];
      } else if (state.tab === 'rooms') {
        state.roomsData = await api('/api/admin/rooms');
      }
      if (!state.overview) {
        state.overview = await api('/api/admin/overview');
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
      '<div class="adm-brand"><h1 class="adm-brand-title">DUOVA Console</h1><span class="adm-badge gold">Observabilité</span></div>' +
      '<p class="adm-muted">' +
      (claimMode
        ? 'Première ouverture : choisis un mot de passe administrateur (6 caractères min.) pour verrouiller l’accès à Crashlytics, aux événements et aux appareils.'
        : 'Entre ton mot de passe administrateur pour consulter les crashs, modèles de téléphone, événements et l’activité du projet.') +
      '</p>' +
      '<input id="adm-pass" class="adm-inp" type="password" autocomplete="' + (claimMode ? 'new-password' : 'current-password') + '" placeholder="' + (claimMode ? 'Créer le mot de passe console (6+ car.)' : 'Mot de passe console') + '" required minlength="6">' +
      '<button type="submit" class="adm-btn">' + (claimMode ? 'Activer et accéder à la console' : 'Déverrouiller la console') + '</button>' +
      '<a class="adm-btn line" href="/">Retour à DUOVA</a>' +
      '</form></div>';

    var form = document.getElementById('adm-auth-form');
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var pass = document.getElementById('adm-pass').value || '';
      try {
        var endpoint = claimMode ? '/api/admin/claim' : '/api/admin/login';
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

  function renderOverview() {
    var ov = state.overview;
    if (!ov) return '<div class="adm-empty">Chargement des métriques…</div>';
    var k = ov.kpis || {};
    var srv = ov.server || {};
    var maxBar = Math.max(1, Math.max.apply(null, (ov.timeline || []).map(function (b) { return b.events || 0; })));

    var barsHtml = (ov.timeline || []).map(function (b) {
      var hEv = Math.round(((b.events || 0) / maxBar) * 100);
      var hEr = b.events > 0 ? Math.round(((b.errors || 0) / b.events) * hEv) : 0;
      return '<div class="adm-bar-col" title="' + esc(b.label + ' : ' + b.events + ' évts / ' + b.errors + ' err') + '">' +
        '<div class="adm-bar-track">' +
        '<div class="adm-bar-ev" style="height:' + hEv + '%"></div>' +
        (hEr > 0 ? '<div class="adm-bar-err" style="height:' + hEr + '%"></div>' : '') +
        '</div>' +
        '<span class="adm-bar-lbl">' + esc(b.label.slice(0, 2)) + 'h</span></div>';
    }).join('');

    var topIssuesHtml = (ov.topIssues && ov.topIssues.length)
      ? ov.topIssues.map(function (i) {
        var devKeys = Object.keys(i.affectedDevices || {});
        return '<button class="adm-row" data-issue="' + esc(i.id) + '">' +
          '<div class="adm-row-top"><span class="adm-row-title">' + esc(i.title) + ' — ' + esc(i.message) + '</span>' + sevBadge(i.severity) + '</div>' +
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
      '<div class="adm-kpi"><span class="adm-kpi-lbl">Incidents Crashlytics</span><span class="adm-kpi-val">' + (k.openIssues || 0) + '</span><span class="adm-kpi-sub">' + (k.fatalOpen || 0) + ' critique(s) · ' + (k.totalIssuesOccurrences || 0) + ' total</span></div>' +
      '<div class="adm-kpi"><span class="adm-kpi-lbl">Activité (24 h)</span><span class="adm-kpi-val">' + (k.events24h || 0) + '</span><span class="adm-kpi-sub">' + (k.devicesCount || 0) + ' profil(s) d’appareils</span></div>' +
      '<div class="adm-kpi"><span class="adm-kpi-lbl">Temps réel & Salons</span><span class="adm-kpi-val">' + (srv.roomsCount || 0) + '</span><span class="adm-kpi-sub">' + (srv.onlineUsers || 0) + ' en ligne · ' + (srv.sseCount || 0) + ' SSE</span></div>' +
      '</div>' +

      '<div class="adm-grid2">' +
      '<section class="adm-card"><div class="adm-card-head"><h2 class="adm-card-title">Activité & Erreurs (24 dernières heures)</h2><span class="adm-badge">' + (k.events24h || 0) + ' événements</span></div><div class="adm-bars">' + barsHtml + '</div></section>' +
      '<section class="adm-card"><div class="adm-card-head"><h2 class="adm-card-title">Santé du serveur</h2><span class="adm-badge ok">En ligne · ' + esc(fmtUptime(srv.uptimeSec)) + '</span></div>' +
      '<div class="adm-kv">' +
      '<div class="adm-kv-box"><small>Runtime</small><b>' + esc(srv.nodeVersion || '—') + '</b></div>' +
      '<div class="adm-kv-box"><small>Mémoire RAM</small><b>' + (srv.rssMb || 0) + ' Mo RSS (' + (srv.heapUsedMb || 0) + ' Mo Heap)</b></div>' +
      '<div class="adm-kv-box"><small>Push Web (VAPID)</small><b>' + (srv.vapidReady ? 'Actif · ' + (srv.pushSubsCount || 0) + ' abo(s)' : 'Inactif') + '</b></div>' +
      '<div class="adm-kv-box"><small>Sécurité IP</small><b>' + (srv.ipBansCount || 0) + ' blocage(s) actif(s)</b></div>' +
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
        '<div class="adm-row-top"><span class="adm-row-title">' + esc(i.title) + ' — ' + esc(i.message) + '</span><span style="display:flex;gap:6px">' + sevBadge(i.severity) + statusBadge(i.status) + '</span></div>' +
        '<div class="adm-row-meta"><span class="adm-mono">' + esc(i.source || i.kind) + '</span><span>' + i.count + '×</span><span>' + (i.affectedPids ? i.affectedPids.length : 0) + ' utilisateur(s)</span><span>Téléphones : ' + esc(devs || '—') + '</span><span>' + esc(fmtAgo(i.lastSeen)) + '</span></div>' +
        '</button>';
    }).join('');

    return '<section class="adm-card">' +
      '<div class="adm-card-head"><h2 class="adm-card-title">Crashlytics — Bugs & Erreurs groupées</h2><button class="adm-btn line sm" id="purge-resolved">Purger les résolus</button></div>' +
      '<div class="adm-toolbar">' +
      '<input id="f-issue-q" class="adm-inp" placeholder="Rechercher erreur, fichier, modèle…" value="' + esc(f.issueQ) + '">' +
      '<input id="f-issue-model" class="adm-inp" style="max-width:190px" placeholder="Modèle (ex: iPhone, SM-…)" value="' + esc(f.issueModel) + '">' +
      '<select id="f-issue-status" class="adm-sel"><option value="open"' + (f.issueStatus === 'open' ? ' selected' : '') + '>Ouverts</option><option value="resolved"' + (f.issueStatus === 'resolved' ? ' selected' : '') + '>Résolus</option><option value="ignored"' + (f.issueStatus === 'ignored' ? ' selected' : '') + '>Ignorés</option><option value="all"' + (f.issueStatus === 'all' ? ' selected' : '') + '>Tous</option></select>' +
      '<select id="f-issue-sev" class="adm-sel"><option value="all"' + (f.issueSeverity === 'all' ? ' selected' : '') + '>Toutes gravités</option><option value="fatal"' + (f.issueSeverity === 'fatal' ? ' selected' : '') + '>Fatal</option><option value="error"' + (f.issueSeverity === 'error' ? ' selected' : '') + '>Erreur</option><option value="warn"' + (f.issueSeverity === 'warn' ? ' selected' : '') + '>Avertissement</option></select>' +
      '<button class="adm-btn sm" id="apply-issue-filters">Filtrer</button>' +
      '</div>' +
      '<div class="adm-list">' + (rows || '<div class="adm-empty">Aucun incident ne correspond aux filtres.</div>') + '</div>' +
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
      '<div class="adm-card-head"><h2 class="adm-card-title">Journal détaillé des événements & activités</h2><button class="adm-btn line sm" id="clear-events">Vider le journal</button></div>' +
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
      var modeLbl = d.displayMode === 'pwa' ? 'PWA installée' : d.displayMode === 'iframe' ? 'Aperçu' : 'Navigateur';
      return '<tr>' +
        '<td><b>' + esc(d.model) + '</b>' + (d.brand ? ' <small class="adm-muted">(' + esc(d.brand) + ')</small>' : '') + '</td>' +
        '<td>' + esc(d.os) + '</td>' +
        '<td>' + esc(d.browser) + '</td>' +
        '<td><span class="adm-badge">' + esc(modeLbl) + '</span></td>' +
        '<td class="adm-mono">' + esc(d.screen || '—') + '</td>' +
        '<td>' + (d.sessionsCount || 0) + '</td>' +
        '<td>' + (d.eventsCount || 0) + '</td>' +
        '<td>' + ((d.crashesCount + d.errorsCount) > 0 ? '<span class="adm-badge ko">' + d.crashesCount + ' crash / ' + d.errorsCount + ' err</span>' : '<span class="adm-badge ok">0</span>') + '</td>' +
        '<td>' + esc(fmtAgo(d.lastSeen)) + '</td>' +
        '<td><button class="adm-btn line sm" data-dev-bugs="' + esc(d.model) + '">Inspecter</button></td>' +
        '</tr>';
    }).join('');

    return '<section class="adm-card">' +
      '<div class="adm-card-head"><h2 class="adm-card-title">Modèles de téléphone & Environnements</h2><span class="adm-badge">' + (state.devices || []).length + ' profil(s)</span></div>' +
      '<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Modèle</th><th>OS</th><th>Navigateur</th><th>Mode</th><th>Écran</th><th>Sessions</th><th>Évts</th><th>Bugs</th><th>Vu</th><th></th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="10" class="adm-empty">Aucun appareil détecté pour l’instant.</td></tr>') +
      '</tbody></table></div></section>';
  }

  function renderRooms() {
    var rd = state.roomsData || { rooms: [], ipBans: [] };
    var roomRows = (rd.rooms || []).map(function (r) {
      return '<tr>' +
        '<td class="adm-mono"><b>' + esc(r.code) + '</b></td>' +
        '<td>' + r.playersCount + ' / 2</td>' +
        '<td>' + (r.ciphered ? '<span class="adm-badge ok">E2EE chiffré</span>' : '<span class="adm-badge">Standard</span>') + '</td>' +
        '<td>' + r.onlineCount + ' en ligne · ' + r.sseCount + ' SSE</td>' +
        '<td>' + r.pushCount + ' abo(s)</td>' +
        '<td>rev ' + r.rev + '</td>' +
        '<td>' + esc(fmtAgo(r.lastActiveAt)) + '</td>' +
        '</tr>';
    }).join('');

    var banRows = (rd.ipBans || []).map(function (b) {
      return '<tr><td class="adm-mono">' + esc(b.key) + '</td><td>' + b.strikes + '</td><td>' + Math.ceil((b.remainingMs || 0) / 60000) + ' min</td><td><button class="adm-btn line sm" data-unban="' + esc(b.key) + '">Débloquer</button></td></tr>';
    }).join('');

    return '<section class="adm-card">' +
      '<div class="adm-card-head"><h2 class="adm-card-title">Salons actifs (métadonnées zéro-connaissance)</h2><span class="adm-badge">' + (rd.rooms || []).length + ' salon(s)</span></div>' +
      '<p class="adm-muted">Les messages, photos et défis restent chiffrés de bout en bout côté client : seules les métadonnées techniques apparaissent ici.</p>' +
      '<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Code</th><th>Joueurs</th><th>Chiffrement</th><th>Présence / SSE</th><th>Push</th><th>Révision</th><th>Activité</th></tr></thead><tbody>' +
      (roomRows || '<tr><td colspan="7" class="adm-empty">Aucun salon actif actuellement.</td></tr>') +
      '</tbody></table></div></section>' +
      '<section class="adm-card">' +
      '<div class="adm-card-head"><h2 class="adm-card-title">Blocages IP actifs (anti brute-force)</h2><span class="adm-badge">' + (rd.ipBans || []).length + '</span></div>' +
      '<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Portée / IP</th><th>Récidives</th><th>Restant</th><th></th></tr></thead><tbody>' +
      (banRows || '<tr><td colspan="4" class="adm-empty">Aucun blocage IP en cours.</td></tr>') +
      '</tbody></table></div></section>';
  }

  function renderSettings() {
    return '<section class="adm-card">' +
      '<div class="adm-card-head"><h2 class="adm-card-title">Paramètres de la console</h2></div>' +
      '<div class="adm-kv">' +
      '<div class="adm-kv-box"><small>Thème console</small><div style="display:flex;gap:6px;margin-top:6px"><button class="adm-btn sm ' + (state.theme === '' ? '' : 'line') + '" data-adm-theme="">Auto</button><button class="adm-btn sm ' + (state.theme === 'light' ? '' : 'line') + '" data-adm-theme="light">Clair</button><button class="adm-btn sm ' + (state.theme === 'dark' ? '' : 'line') + '" data-adm-theme="dark">Sombre</button></div></div>' +
      '<div class="adm-kv-box"><small>Flux temps réel (SSE)</small><div style="display:flex;gap:6px;margin-top:6px"><button class="adm-btn sm ' + (state.live ? '' : 'line') + '" id="toggle-live">' + (state.live ? 'Activé' : 'En pause') + '</button></div></div>' +
      '<div class="adm-kv-box"><small>Export diagnostic</small><div style="display:flex;gap:6px;margin-top:6px"><button class="adm-btn line sm" id="export-json-2">Télécharger JSON</button></div></div>' +
      '</div>' +
      '<p class="adm-muted">Conseil production : définis la variable d’environnement <span class="adm-mono">ADMIN_PASSCODE</span> dans les secrets du déploiement pour verrouiller l’accès avec un secret serveur dédié.</p>' +
      '</section>';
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
      sevBadge(iss.severity) + statusBadge(iss.status) +
      '<span class="adm-badge">' + iss.count + ' occurrence(s)</span>' +
      '<span class="adm-badge">' + (iss.affectedPids ? iss.affectedPids.length : 0) + ' appareil(s)</span>' +
      '<span class="adm-muted">Dernier : ' + esc(fmtTime(iss.lastSeen)) + '</span>' +
      '</div>' +
      sampleBtns +
      '<div class="adm-kv">' +
      '<div class="adm-kv-box"><small>Modèle de téléphone</small><b>' + esc(dev.model || '—') + (dev.brand ? ' (' + esc(dev.brand) + ')' : '') + '</b></div>' +
      '<div class="adm-kv-box"><small>Système & Navigateur</small><b>' + esc((dev.os || '—') + ' · ' + (dev.browser || '—')) + '</b></div>' +
      '<div class="adm-kv-box"><small>Écran & Mode</small><b>' + esc((dev.screen || '—') + ' · ' + (dev.displayMode || '—')) + '</b></div>' +
      '<div class="adm-kv-box"><small>Réseau & Vue app</small><b>' + esc((dev.network || (dev.online ? 'En ligne' : 'Hors ligne')) + ' · vue:' + (sp.view || '—')) + '</b></div>' +
      '</div>' +
      '<div><small class="adm-muted">Stack trace</small><pre class="adm-pre">' + esc(sp.stack || iss.stack || 'Aucune stack disponible') + '</pre></div>' +
      '<div><small class="adm-muted">Fil d’actions avant le bug (Breadcrumbs)</small><div class="adm-crumbs">' + crumbsHtml + '</div></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between">' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
      (iss.status !== 'resolved' ? '<button class="adm-btn sm" data-set-issue="resolved">Marquer résolu</button>' : '<button class="adm-btn line sm" data-set-issue="open">Rouvrir</button>') +
      (iss.status !== 'ignored' ? '<button class="adm-btn line sm" data-set-issue="ignored">Ignorer</button>' : '') +
      '</div>' +
      '<button class="adm-btn line sm" id="copy-issue">Copier le rapport complet</button>' +
      '</div>' +
      '</div></div>';
  }

  function renderEventModal() {
    var ev = state.selectedEvent;
    if (!ev) return '';
    return '<div class="adm-modal-bg" id="modal-bg"><div class="adm-modal">' +
      '<div class="adm-card-head"><div><h2 class="adm-card-title adm-mono">' + esc(ev.name) + '</h2><p class="adm-muted">' + esc(fmtTime(ev.ts)) + ' · ' + esc(ev.source) + ' / ' + esc(ev.category) + '</p></div><button class="adm-btn line sm" id="close-modal">Fermer</button></div>' +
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
      { id: 'events', label: 'Événements & Activités' },
      { id: 'devices', label: 'Appareils & Modèles' },
      { id: 'rooms', label: 'Salons & Serveur' },
      { id: 'settings', label: 'Paramètres' },
    ];

    var body = '';
    if (state.tab === 'overview') body = renderOverview();
    else if (state.tab === 'crashlytics') body = renderCrashlytics();
    else if (state.tab === 'events') body = renderEvents();
    else if (state.tab === 'devices') body = renderDevices();
    else if (state.tab === 'rooms') body = renderRooms();
    else if (state.tab === 'settings') body = renderSettings();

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

    async function doExport() {
      try {
        var data = await api('/api/admin/export');
        var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'duova-diagnostics-' + new Date().toISOString().slice(0, 10) + '.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
        toast('Export diagnostic téléchargé');
      } catch (e) { toast(e.message); }
    }
    var btnExp = document.getElementById('btn-export');
    if (btnExp) btnExp.addEventListener('click', doExport);
    var btnExp2 = document.getElementById('export-json-2');
    if (btnExp2) btnExp2.addEventListener('click', doExport);

    var applyIss = document.getElementById('apply-issue-filters');
    if (applyIss) {
      applyIss.addEventListener('click', function () {
        state.filters.issueQ = document.getElementById('f-issue-q').value || '';
        state.filters.issueModel = document.getElementById('f-issue-model').value || '';
        state.filters.issueStatus = document.getElementById('f-issue-status').value || 'open';
        state.filters.issueSeverity = document.getElementById('f-issue-sev').value || 'all';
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
          var r = await api('/api/admin/issues?scope=resolved', { method: 'DELETE' });
          toast((r.removed || 0) + ' incident(s) purgé(s)');
          loadTabData(false);
        } catch (e) { toast(e.message); }
      });
    }

    var clearEvBtn = document.getElementById('clear-events');
    if (clearEvBtn) {
      clearEvBtn.addEventListener('click', async function () {
        try {
          var r = await api('/api/admin/events', { method: 'DELETE' });
          toast((r.removed || 0) + ' événement(s) vidé(s)');
          loadTabData(false);
        } catch (e) { toast(e.message); }
      });
    }

    root.querySelectorAll('[data-issue]').forEach(function (el) {
      el.addEventListener('click', async function () {
        try {
          var d = await api('/api/admin/issues/' + encodeURIComponent(el.dataset.issue));
          state.selectedIssue = d.issue;
          state.selectedSampleIdx = 0;
          render();
        } catch (e) { toast(e.message); }
      });
    });

    root.querySelectorAll('[data-ev]').forEach(function (el) {
      el.addEventListener('click', function () {
        var found = (state.events || []).find(function (x) { return x.id === el.dataset.ev; }) ||
          (state.overview?.recentEvents || []).find(function (x) { return x.id === el.dataset.ev; });
        if (found) { state.selectedEvent = found; render(); }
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

    root.querySelectorAll('[data-unban]').forEach(function (el) {
      el.addEventListener('click', async function () {
        try {
          await api('/api/admin/ipbans/' + encodeURIComponent(el.dataset.unban), { method: 'DELETE' });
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
    if (closeModal) {
      closeModal.addEventListener('click', function () {
        state.selectedIssue = null;
        state.selectedEvent = null;
        render();
      });
    }
    if (modalBg) {
      modalBg.addEventListener('click', function (e) {
        if (e.target === modalBg) {
          state.selectedIssue = null;
          state.selectedEvent = null;
          render();
        }
      });
    }

    root.querySelectorAll('[data-sample]').forEach(function (el) {
      el.addEventListener('click', function () {
        state.selectedSampleIdx = Number(el.dataset.sample || 0);
        render();
      });
    });

    root.querySelectorAll('[data-set-issue]').forEach(function (el) {
      el.addEventListener('click', async function () {
        if (!state.selectedIssue) return;
        try {
          var r = await api('/api/admin/issues/' + encodeURIComponent(state.selectedIssue.id), {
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
          'Severity: ' + iss.severity + ' | Status: ' + iss.status + ' | Count: ' + iss.count,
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
      var st = await fetch('/api/admin/status').then(function (r) { return r.json(); });
      state.configured = Boolean(st.configured);
      state.envLocked = Boolean(st.envLocked);
    } catch (e) {
      state.configured = true;
    }
    render();
  }

  init();
})();
