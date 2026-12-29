(function () {
  'use strict';

  var POLL_INTERVAL_MS = 30000;
  var THEME_KEY = 'aov_theme';
  var elThemeBtn = document.getElementById('theme-toggle-btn');

  var SUN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var MOON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

  function readSavedTheme() {
    try {
      var v = localStorage.getItem(THEME_KEY);
      return v === 'light' || v === 'dark' ? v : '';
    } catch { return ''; }
  }

  function applyDownloadTheme(mode) {
    var clean = mode === 'light' || mode === 'dark' ? mode : '';
    if (clean) document.documentElement.dataset.theme = clean;
    else delete document.documentElement.dataset.theme;
    var isDark = clean === 'dark' || (!clean && Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches));
    var col = isDark ? '#060608' : '#f8f7f4';
    document.querySelectorAll('meta[name="theme-color"]').forEach(function (m) {
      m.setAttribute('content', col);
      if (clean) m.removeAttribute('media');
    });
    var cs = document.querySelector('meta[name="color-scheme"]');
    if (cs) cs.setAttribute('content', clean === 'dark' ? 'dark' : clean === 'light' ? 'light' : 'light dark');
    if (elThemeBtn) {
      elThemeBtn.innerHTML = isDark ? SUN_SVG : MOON_SVG;
      elThemeBtn.setAttribute('aria-label', isDark ? 'Passer en thème clair' : 'Passer en thème sombre');
      elThemeBtn.setAttribute('title', clean === 'light' ? 'Thème clair' : clean === 'dark' ? 'Thème sombre' : 'Thème auto');
    }
  }

  applyDownloadTheme(readSavedTheme());
  if (elThemeBtn) {
    elThemeBtn.addEventListener('click', function () {
      var cur = readSavedTheme();
      var isDarkNow = cur === 'dark' || (!cur && Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches));
      var next = isDarkNow ? 'light' : 'dark';
      try { localStorage.setItem(THEME_KEY, next); } catch {}
      applyDownloadTheme(next);
      showToast(next === 'dark' ? 'Thème sombre activé' : 'Thème clair activé');
    });
  }
  window.addEventListener('storage', function (e) {
    if (e.key === THEME_KEY) applyDownloadTheme(readSavedTheme());
  });
  try {
    window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
      if (!readSavedTheme()) applyDownloadTheme('');
    });
  } catch {}

  var currentSig = '';
  var currentSha = '';
  var isLoading = false;
  var toastTimer = null;

  var elNavProgress = document.getElementById('nav-progress');
  var elNavVer = document.getElementById('nav-ver');
  var elNavBtn = document.getElementById('nav-dl-btn');
  var elHeroVerTag = document.getElementById('hero-ver-tag');
  var elPrimaryBtn = document.getElementById('dl-primary-btn');
  var elBtnLabel = document.getElementById('dl-btn-label');
  var elSecondaryBtn = document.getElementById('dl-secondary-btn');
  var elSecondaryLabel = document.getElementById('dl-secondary-label');
  var elFooterBtn = document.getElementById('footer-dl-btn');
  var elMetaLine = document.getElementById('dl-meta-line');
  var elStudioStatus = document.getElementById('studio-status-txt');
  var elReleaseStatus = document.getElementById('release-status-line');

  var elCopyLink = document.getElementById('copy-link-btn');
  var elRefresh = document.getElementById('dl-refresh-btn');
  var elSpecVer = document.getElementById('spec-version');
  var elSpecSize = document.getElementById('spec-size');
  var elSpecOta = document.getElementById('spec-ota');
  var elSpecDate = document.getElementById('spec-date');
  var elSpecSha = document.getElementById('spec-sha');
  var elCopySha = document.getElementById('copy-sha-btn');
  var elReleases = document.getElementById('dl-releases-list');
  var elHistoryWrap = document.getElementById('dl-history-wrap');
  var elFileName = document.getElementById('apk-file-name');
  var elFileDesc = document.getElementById('apk-file-desc');
  var elFilePill = document.getElementById('apk-file-pill');
  var elToast = document.getElementById('ap-toast');

  var currentAvailable = false;
  var isDownloading = false;

  var segBar = document.querySelector('.seg-bar');
  var segPill = document.getElementById('seg-pill');
  var segTabs = document.querySelectorAll('.seg-tab');
  var panels = document.querySelectorAll('.studio-panel');
  var studioFrame = document.getElementById('studio-frame');
  var studioSheen = document.getElementById('studio-sheen');
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var activeView = 0;
  var poolApi = null;
  var poolGame = null;
  var poolRulesMod = null;
  var ludoApi = null;

  function showToast(msg) {
    if (!elToast) return;
    elToast.textContent = msg;
    elToast.hidden = false;
    requestAnimationFrame(function () {
      elToast.classList.add('is-shown');
    });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      elToast.classList.remove('is-shown');
      setTimeout(function () { elToast.hidden = true; }, 240);
    }, 2500);
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return '—';
      return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
    } catch {
      return '—';
    }
  }

  function setBtn(el, lbl, data, text) {
    if (!el || !lbl) return;
    if (data.available) {
      el.removeAttribute('aria-disabled');
      el.href = data.directUrl || '/api/apk/download';
      el.setAttribute('download', data.assetName || 'DUOVA.apk');
      if (!isDownloading) lbl.textContent = text;
    } else {
      el.setAttribute('aria-disabled', 'true');
      el.removeAttribute('download');
      el.href = '#versions';
      lbl.textContent = 'Fichier APK en attente';
    }
  }

  function setDownloadBusy(busy, labelText) {
    isDownloading = busy;
    var pairs = [
      [elPrimaryBtn, elBtnLabel, 'Télécharger DUOVA.apk'],
      [elSecondaryBtn, elSecondaryLabel, 'Télécharger DUOVA.apk'],
      [elNavBtn, elNavBtn, 'Télécharger'],
    ];
    for (var i = 0; i < pairs.length; i++) {
      var btn = pairs[i][0];
      var lbl = pairs[i][1];
      var idle = pairs[i][2];
      if (!btn || !lbl) continue;
      btn.classList.toggle('is-downloading', busy);
      lbl.textContent = busy ? (labelText || 'Préparation…') : idle;
    }
  }

  async function triggerApkDownload(e) {
    if (!currentSig) {
      e.preventDefault();
      await fetchLatest(false);
    }
    if (!currentAvailable) {
      e.preventDefault();
      showToast('Aucun fichier APK disponible pour le moment');
      return;
    }
    if (isDownloading) {
      e.preventDefault();
      return;
    }

    var inIframe = false;
    try { inIframe = window.self !== window.top; } catch { inIframe = true; }
    var isAndroid = /Android/i.test(navigator.userAgent || '');

    if (window.DUOVA_OPEN_EXTERNAL) {
      e.preventDefault();
      window.DUOVA_OPEN_EXTERNAL(window.location.origin + '/api/apk/download');
      showToast('Téléchargement de DUOVA.apk lancé…');
      return;
    }

    if (isAndroid && !inIframe) {
      setDownloadBusy(true, 'Lancement…');
      showToast('Téléchargement de DUOVA.apk lancé…');
      setTimeout(function () { setDownloadBusy(false); }, 2600);
      return;
    }

    e.preventDefault();
    setDownloadBusy(true, 'Préparation…');
    showToast('Préparation de DUOVA.apk…');

    try {
      var res = await fetch('/api/apk/download', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);

      var total = Number(res.headers.get('content-length') || 0);
      var blob;
      if (res.body && typeof res.body.getReader === 'function') {
        var reader = res.body.getReader();
        var chunks = [];
        var loaded = 0;
        while (true) {
          var step = await reader.read();
          if (step.done) break;
          if (step.value) {
            chunks.push(step.value);
            loaded += step.value.byteLength;
            if (total > 0) {
              var pct = Math.min(99, Math.round((loaded / total) * 100));
              setDownloadBusy(true, 'Téléchargement ' + pct + '%');
            } else {
              setDownloadBusy(true, (loaded / (1024 * 1024)).toFixed(1).replace('.', ',') + ' Mo…');
            }
          }
        }
        blob = new Blob(chunks, { type: 'application/vnd.android.package-archive' });
      } else {
        blob = await res.blob();
      }

      var blobUrl = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = blobUrl;
      a.download = (elFileName && elFileName.textContent) || 'DUOVA.apk';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(blobUrl); }, 15000);
      showToast('DUOVA.apk téléchargé');
    } catch {
      window.location.assign('/api/apk/download');
    } finally {
      setDownloadBusy(false);
    }
  }

  if (elPrimaryBtn) elPrimaryBtn.addEventListener('click', triggerApkDownload);
  if (elSecondaryBtn) elSecondaryBtn.addEventListener('click', triggerApkDownload);
  if (elNavBtn) elNavBtn.addEventListener('click', triggerApkDownload);
  if (elFooterBtn) elFooterBtn.addEventListener('click', triggerApkDownload);

  function renderHistory(data) {
    if (!elReleases || !elHistoryWrap) return;
    elReleases.textContent = '';
    var list = Array.isArray(data.history) ? data.history.slice(0, 5) : [];
    if (!list.length) {
      elHistoryWrap.hidden = true;
      return;
    }

    elHistoryWrap.hidden = false;
    for (var i = 0; i < list.length; i++) {
      var rel = list[i];
      var row = document.createElement('div');
      row.className = 'rel-row';

      var left = document.createElement('div');
      var title = document.createElement('strong');
      title.textContent = (rel.title || 'DUOVA Android') + (rel.versionName ? ' · v' + rel.versionName : '');
      var meta = document.createElement('span');
      var parts = [];
      if (rel.sizeLabel) parts.push(rel.sizeLabel);
      if (rel.publishedAt) parts.push(fmtDate(rel.publishedAt));
      if (rel.commitSha) parts.push('Build ' + rel.commitSha);
      meta.textContent = parts.join(' · ');

      left.appendChild(title);
      left.appendChild(meta);

      var badge = document.createElement('span');
      badge.className = 'rel-archived';
      badge.textContent = 'Archivée';

      row.appendChild(left);
      row.appendChild(badge);
      elReleases.appendChild(row);
    }
  }

  function applyData(data, fromManual) {
    var sig = [data.available ? '1' : '0', data.tag, data.versionName, data.versionCode, data.sizeBytes, data.publishedAt, data.otaBuild].join('|');
    var updated = Boolean(currentSig && currentSig !== sig && data.available);
    currentSig = sig;
    currentAvailable = Boolean(data.available);

    var ver = 'v' + (data.versionName || '1.0.0');
    if (elNavVer) elNavVer.textContent = ver;
    if (elHeroVerTag) elHeroVerTag.textContent = ver;
    if (elStudioStatus) elStudioStatus.textContent = 'OTA ' + ver;

    if (elNavBtn) {
      elNavBtn.href = data.available ? (data.directUrl || '/api/apk/download') : '#versions';
      if (!data.available) {
        elNavBtn.setAttribute('aria-disabled', 'true');
        elNavBtn.removeAttribute('download');
      } else {
        elNavBtn.removeAttribute('aria-disabled');
        elNavBtn.setAttribute('download', data.assetName || 'DUOVA.apk');
      }
    }

    setBtn(elPrimaryBtn, elBtnLabel, data, 'Télécharger DUOVA.apk');
    setBtn(elSecondaryBtn, elSecondaryLabel, data, 'Télécharger DUOVA.apk');

    if (elFileName) elFileName.textContent = data.assetName || 'DUOVA.apk';
    if (elFileDesc) {
      elFileDesc.textContent = data.available
        ? [ver, data.sizeLabel || 'Android', data.publishedAt ? 'Publié le ' + fmtDate(data.publishedAt) : ''].filter(Boolean).join(' · ')
        : 'Le paquet d’installation DUOVA.apk n’a pas encore été déposé sur ce serveur.';
    }
    if (elFilePill) {
      elFilePill.classList.toggle('is-ready', Boolean(data.available));
      elFilePill.classList.toggle('is-missing', !data.available);
      elFilePill.textContent = data.available ? 'Prêt au téléchargement' : 'Non déposé';
    }

    if (elMetaLine) {
      if (data.available) {
        var m = [ver];
        if (data.sizeLabel) m.push(data.sizeLabel);
        if (data.publishedAt) m.push('Publiée le ' + fmtDate(data.publishedAt));
        m.push('Android 8.0+');
        elMetaLine.textContent = m.join(' · ');
      } else {
        elMetaLine.textContent = 'Version ' + ver + ' · Fichier DUOVA.apk en attente de mise en ligne · Android 8.0+';
      }
    }

    if (elReleaseStatus) {
      elReleaseStatus.textContent = data.available
        ? 'Distribution directe active pour Android.'
        : 'Aucune build Android active sur cette instance pour le moment.';
    }

    if (elSpecVer) elSpecVer.textContent = ver + (data.versionCode ? ' (#' + data.versionCode + ')' : '');
    if (elSpecSize) elSpecSize.textContent = data.sizeLabel || 'Non disponible';
    if (elSpecOta) elSpecOta.textContent = data.otaBuild || '—';
    if (elSpecDate) elSpecDate.textContent = fmtDate(data.publishedAt);

    currentSha = data.sha256 || '';
    if (elSpecSha) elSpecSha.textContent = currentSha || 'Calculée dès la mise en ligne du fichier';
    if (elCopySha) elCopySha.hidden = !currentSha;

    renderHistory(data);

    if (updated) showToast('Nouvelle version ' + ver + ' disponible');
    else if (fromManual) showToast('Vérifié à l’instant');
  }

  async function fetchLatest(force) {
    if (isLoading) return;
    isLoading = true;
    if (elRefresh) elRefresh.disabled = true;
    try {
      var url = force ? '/api/apk/latest?refresh=1' : '/api/apk/latest';
      var res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      applyData(await res.json(), Boolean(force));
    } catch {
      // keep existing state quietly
    } finally {
      isLoading = false;
      if (elRefresh) elRefresh.disabled = false;
    }
  }

  // Sliding pill + Studio View switcher
  function positionPill(btn) {
    if (!segPill || !segBar || !btn) return;
    var left = btn.offsetLeft - 4;
    segPill.style.width = btn.offsetWidth + 'px';
    segPill.style.transform = 'translate3d(' + left + 'px,0,0)';
  }

  function setStudioView(idx) {
    activeView = idx;
    for (var i = 0; i < segTabs.length; i++) {
      var on = i === idx;
      segTabs[i].classList.toggle('is-active', on);
      segTabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) positionPill(segTabs[i]);
    }
    for (var j = 0; j < panels.length; j++) {
      panels[j].classList.toggle('is-active', j === idx);
    }
    if (idx === 2 && ludoApi && typeof ludoApi.resize === 'function') {
      requestAnimationFrame(function () { ludoApi.resize(); });
    }
  }

  for (var t = 0; t < segTabs.length; t++) {
    segTabs[t].addEventListener('click', (function (idx) {
      return function () { setStudioView(idx); };
    })(t));
  }
  window.addEventListener('resize', function () {
    positionPill(segTabs[activeView]);
  }, { passive: true });
  requestAnimationFrame(function () {
    positionPill(segTabs[0]);
  });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      positionPill(segTabs[activeView]);
    }).catch(function () {});
  }

  // Real DUOVA cards pulled from /cards.js
  function buildDemoCards() {
    var list = [];
    try {
      if (typeof BLACK_CARDS !== 'undefined' && Array.isArray(BLACK_CARDS)) {
        for (var i = 0; i < BLACK_CARDS.length && i < 4; i++) {
          list.push({ k: 'Carte Noire', q: String(BLACK_CARDS[i].q || '').replace(/\{autre\}/g, 'l’autre') });
        }
      }
      if (typeof CARD_POOL !== 'undefined' && Array.isArray(CARD_POOL)) {
        for (var j = 0; j < CARD_POOL.length && list.length < 8; j++) {
          var c = CARD_POOL[j];
          if (c && c.text && (c.type === 'verite' || c.type === 'action')) {
            list.push({ k: c.type === 'verite' ? 'Vérité' : 'Action', q: String(c.text).replace(/\{autre\}/g, 'ton duo') });
          }
        }
      }
    } catch {
      // ignore
    }
    if (!list.length) {
      list.push({ k: 'Carte Noire', q: 'Quelle vérité sur ce que tu ressens ces derniers temps n’as-tu pas encore dite ?' });
    }
    return list;
  }

  var cardBtn = document.getElementById('interactive-card-btn');
  var cardType = document.getElementById('demo-card-type');
  var cardText = document.getElementById('demo-card-text');
  var cardIdxEl = document.getElementById('demo-card-idx');
  var salonBgs = document.querySelectorAll('.salon-bg');
  var cardsCache = null;
  var cardPos = 0;

  function showCardAt(nextPos) {
    if (!cardsCache) cardsCache = buildDemoCards();
    cardPos = nextPos % cardsCache.length;
    var item = cardsCache[cardPos];
    if (salonBgs.length) {
      for (var i = 0; i < salonBgs.length; i++) {
        salonBgs[i].classList.toggle('is-active', i === (cardPos % salonBgs.length));
      }
    }
    if (cardIdxEl) {
      cardIdxEl.textContent = String(cardPos + 1).padStart(2, '0') + ' / ' + String(cardsCache.length).padStart(2, '0');
    }
    if (cardType && cardText) {
      cardText.style.opacity = '0';
      setTimeout(function () {
        cardType.textContent = item.k;
        cardText.textContent = item.q;
        cardText.style.opacity = '1';
      }, 170);
    }
  }

  if (cardBtn) {
    cardBtn.addEventListener('click', function () {
      showCardAt(cardPos + 1);
    });
  }

  // Real Live 8-Ball Pool 2D & Ludo 2D engines
  async function mountGames() {
    var poolHost = document.getElementById('pool-stage');
    if (poolHost) {
      try {
        var poolBoardMod = await import('/pool/board2d.js');
        poolRulesMod = await import('/pool/rules.js');
        poolGame = poolRulesMod.createPoolGame({ mode: 'ai', aiLevel: 'master', playerNames: ['DUOVA', 'Duo'] });
        poolApi = poolBoardMod.createPoolBoard2D(poolHost, {});
        poolApi.setStudioTheme('obsidian');
        poolApi.setFeltTheme('tournament');
        poolApi.syncState(poolGame, { canInteract: false, autoAim: true });

        var runPoolStep = function () {
          if (document.hidden || activeView !== 1 || reducedMotion) {
            setTimeout(runPoolStep, 1200);
            return;
          }
          if (!poolGame || poolGame.phase === 'over') {
            poolGame = poolRulesMod.createPoolGame({ mode: 'ai', aiLevel: 'master', playerNames: ['DUOVA', 'Duo'] });
            poolApi.syncState(poolGame, { canInteract: false, autoAim: true });
            setTimeout(runPoolStep, 1200);
            return;
          }
          var shot = poolRulesMod.chooseAIShot(poolGame);
          if (!shot) {
            poolGame = poolRulesMod.createPoolGame({ mode: 'ai', aiLevel: 'master', playerNames: ['DUOVA', 'Duo'] });
            setTimeout(runPoolStep, 1200);
            return;
          }
          poolRulesMod.applyShot(poolGame, shot);
          poolApi.syncState(poolGame, {
            canInteract: false,
            animateShot: poolGame.lastShot,
            onShotSettled: function () {
              setTimeout(runPoolStep, 1500);
            }
          });
        };
        setTimeout(runPoolStep, 1100);
      } catch {
        // silent fallback
      }
    }

    var ludoHost = document.getElementById('ludo-stage');
    if (ludoHost) {
      try {
        var ludoBoardMod = await import('/ludo/board2d.js');
        var ludoEngineMod = await import('/ludo/engine.js');
        var ludoGame = ludoEngineMod.createGame({ mode: 'ai2', playerNames: ['Vous', 'Duo'] });
        ludoGame.players[0].pawns[0] = 6;
        ludoGame.players[0].pawns[1] = 14;
        ludoGame.players[1].pawns[0] = 9;
        ludoApi = ludoBoardMod.createLudoBoard2D(ludoHost, {});
        ludoApi.setStudioTheme('obsidian');
        ludoApi.syncState(ludoGame, [], { canInteract: false });

        if (!reducedMotion) {
          setInterval(function () {
            if (document.hidden || activeView !== 2) return;
            if (ludoGame.phase === 'over') {
              ludoGame = ludoEngineMod.createGame({ mode: 'ai2', playerNames: ['Vous', 'Duo'] });
              ludoGame.players[0].pawns[0] = 4;
              ludoGame.players[1].pawns[0] = 8;
              ludoApi.syncState(ludoGame, [], { canInteract: false });
              return;
            }
            var roll = ludoEngineMod.rollDice(ludoGame);
            if (roll.ok && !roll.noMoves) {
              var mv = ludoEngineMod.chooseAIMove(ludoGame);
              if (mv) {
                ludoEngineMod.applyMove(ludoGame, mv.pawnIdx);
                ludoApi.syncState(ludoGame, [], { canInteract: false, animateMove: ludoGame.lastMove });
                return;
              }
            }
            ludoApi.syncState(ludoGame, [], { canInteract: false });
          }, 2100);
        }
      } catch {
        // silent fallback
      }
    }
  }
  mountGames();

  var poolReplayBtn = document.getElementById('pool-replay-btn');
  if (poolReplayBtn) {
    poolReplayBtn.addEventListener('click', function () {
      if (!poolApi || !poolRulesMod) return;
      poolGame = poolRulesMod.createPoolGame({ mode: 'ai', aiLevel: 'master', playerNames: ['DUOVA', 'Duo'] });
      var shot = poolRulesMod.chooseAIShot(poolGame);
      if (shot) {
        poolRulesMod.applyShot(poolGame, shot);
        poolApi.syncState(poolGame, { canInteract: false, animateShot: poolGame.lastShot });
      }
    });
  }

  // Atmosphere Photo Switcher
  var atmoMainImg = document.getElementById('atmo-main-img');
  var atmoMainLbl = document.getElementById('atmo-main-label');
  var atmoBtns = document.querySelectorAll('.atmo-btn');

  for (var a = 0; a < atmoBtns.length; a++) {
    atmoBtns[a].addEventListener('click', function () {
      var src = this.getAttribute('data-src');
      var name = this.getAttribute('data-name');
      for (var k = 0; k < atmoBtns.length; k++) atmoBtns[k].classList.remove('is-active');
      this.classList.add('is-active');
      if (atmoMainImg && src) {
        atmoMainImg.style.transform = 'scale(1.04)';
        atmoMainImg.src = src;
        atmoMainImg.alt = 'Décor ' + (name || '') + ' dans DUOVA';
        requestAnimationFrame(function () {
          atmoMainImg.style.transform = 'scale(1)';
        });
      }
      if (atmoMainLbl && name) atmoMainLbl.textContent = name;
    });
  }

  // Tactile specular sheen on buttons & Studio Frame
  var primaryBtns = document.querySelectorAll('.btn-primary');
  for (var b = 0; b < primaryBtns.length; b++) {
    primaryBtns[b].addEventListener('pointermove', function (e) {
      var r = this.getBoundingClientRect();
      this.style.setProperty('--bx', (((e.clientX - r.left) / r.width) * 100).toFixed(1) + '%');
      this.style.setProperty('--by', (((e.clientY - r.top) / r.height) * 100).toFixed(1) + '%');
    });
  }

  if (!reducedMotion && studioFrame) {
    var rx = 0, ry = 0, curRx = 0, velRx = 0, curRy = 0, velRy = 0;
    var sx = 50, sy = 15, targetSx = 50, targetSy = 15;
    var lastT = performance.now();

    function stepSpring(v, vel, target, k, d, dt) {
      var f = (target - v) * k;
      vel = (vel + f * dt) * Math.exp(-d * dt);
      v += vel * dt;
      return [v, vel];
    }

    function frameLoop(now) {
      var dt = Math.min((now - lastT) / 1000, 0.05);
      lastT = now;

      var s1 = stepSpring(curRx, velRx, rx, 95, 16, dt); curRx = s1[0]; velRx = s1[1];
      var s2 = stepSpring(curRy, velRy, ry, 95, 16, dt); curRy = s2[0]; velRy = s2[1];
      sx += (targetSx - sx) * Math.min(1, dt * 8);
      sy += (targetSy - sy) * Math.min(1, dt * 8);

      studioFrame.style.transform = 'rotateX(' + curRx.toFixed(2) + 'deg) rotateY(' + curRy.toFixed(2) + 'deg)';
      if (studioSheen) {
        studioSheen.style.setProperty('--sx', sx.toFixed(1) + '%');
        studioSheen.style.setProperty('--sy', sy.toFixed(1) + '%');
      }

      if (elNavProgress) {
        var docH = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        var p = Math.max(0, Math.min(1, (window.scrollY || 0) / docH));
        elNavProgress.style.transform = 'scaleX(' + p.toFixed(4) + ')';
      }

      requestAnimationFrame(frameLoop);
    }

    studioFrame.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse') return;
      var r = studioFrame.getBoundingClientRect();
      var nx = ((e.clientX - r.left) / r.width) * 2 - 1;
      var ny = ((e.clientY - r.top) / r.height) * 2 - 1;
      ry = nx * 2.2;
      rx = -ny * 1.6;
      targetSx = ((e.clientX - r.left) / r.width) * 100;
      targetSy = ((e.clientY - r.top) / r.height) * 100;
    });
    studioFrame.addEventListener('pointerleave', function () {
      rx = 0; ry = 0; targetSx = 50; targetSy = 15;
    });

    requestAnimationFrame(frameLoop);
  }

  // Scroll reveals
  var revealEls = document.querySelectorAll('[data-reveal]');
  if ('IntersectionObserver' in window && !reducedMotion) {
    var io = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].isIntersecting) {
          entries[i].target.classList.add('is-in');
          io.unobserve(entries[i].target);
        }
      }
    }, { threshold: 0.12, rootMargin: '0px 0px -30px 0px' });
    for (var j = 0; j < revealEls.length; j++) io.observe(revealEls[j]);
  } else {
    for (var k = 0; k < revealEls.length; k++) revealEls[k].classList.add('is-in');
  }

  if (elRefresh) {
    elRefresh.addEventListener('click', function () { fetchLatest(true); });
  }

  if (elCopySha) {
    elCopySha.addEventListener('click', function () {
      if (!currentSha || !navigator.clipboard) return;
      navigator.clipboard.writeText(currentSha).then(function () {
        showToast('Empreinte SHA-256 copiée');
      }).catch(function () {});
    });
  }

  if (elCopyLink) {
    elCopyLink.addEventListener('click', function () {
      if (!navigator.clipboard) return;
      navigator.clipboard.writeText(window.location.origin + '/api/apk/download').then(function () {
        showToast('Lien direct copié');
      }).catch(function () {});
    });
  }

  var elQrBox = document.getElementById('apk-qr-box');
  var elQrUrl = document.getElementById('apk-qr-url');
  var elCopyPageUrl = document.getElementById('copy-page-url-btn');
  var pageUrl = window.location.origin + '/download';
  if (elQrUrl) elQrUrl.textContent = pageUrl;
  if (elQrBox && window.DUOVA_QR && typeof window.DUOVA_QR.toSvg === 'function') {
    elQrBox.innerHTML = window.DUOVA_QR.toSvg(pageUrl, {
      margin: 3,
      fg: '#111318',
      bg: '#ffffff',
      label: 'QR code DUOVA Android'
    });
  }
  if (elCopyPageUrl) {
    elCopyPageUrl.addEventListener('click', function () {
      if (!navigator.clipboard) return;
      navigator.clipboard.writeText(pageUrl).then(function () {
        showToast('Lien de téléchargement copié');
      }).catch(function () {});
    });
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) fetchLatest(false);
  });

  fetchLatest(false);
  setInterval(function () {
    if (!document.hidden) fetchLatest(false);
  }, POLL_INTERVAL_MS);
})();
