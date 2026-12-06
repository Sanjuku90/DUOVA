(function () {
  'use strict';

  var POLL_INTERVAL_MS = 30000;
  var currentSig = '';
  var currentSha = '';
  var isLoading = false;
  var toastTimer = null;

  var elNavVer = document.getElementById('nav-ver');
  var elNavBtn = document.getElementById('nav-dl-btn');
  var elPrimaryBtn = document.getElementById('dl-primary-btn');
  var elBtnLabel = document.getElementById('dl-btn-label');
  var elSecondaryBtn = document.getElementById('dl-secondary-btn');
  var elSecondaryLabel = document.getElementById('dl-secondary-label');
  var elMetaLine = document.getElementById('dl-meta-line');
  var elPhoneOta = document.getElementById('phone-ota-text');
  var elOtaVer = document.getElementById('ota-screen-ver');
  var elBentoOta = document.getElementById('bento-ota-badge');

  var elCopyLink = document.getElementById('copy-link-btn');
  var elToggleSpecs = document.getElementById('toggle-specs-btn');
  var elSpecsDrawer = document.getElementById('specs-drawer');
  var elSpecVer = document.getElementById('spec-version');
  var elSpecSize = document.getElementById('spec-size');
  var elSpecOta = document.getElementById('spec-ota');
  var elSpecDate = document.getElementById('spec-date');
  var elSpecSha = document.getElementById('spec-sha');
  var elCopySha = document.getElementById('copy-sha-btn');
  var elRefresh = document.getElementById('dl-refresh-btn');
  var elReleases = document.getElementById('dl-releases-list');
  var elToast = document.getElementById('ap-toast');

  var heroSection = document.getElementById('hero-section');
  var trioStage = document.getElementById('trio-stage');
  var trioCenter = document.getElementById('trio-center');
  var trioLeft = document.getElementById('trio-left');
  var trioRight = document.getElementById('trio-right');

  var stickyWrap = document.getElementById('keynote-stage');
  var progressFill = document.getElementById('keynote-progress-fill');
  var heroRig = document.getElementById('hero-rig');
  var phoneSpec = document.getElementById('phone-specular');
  var tabs = document.querySelectorAll('.ap-tab');
  var chapters = document.querySelectorAll('.ap-chapter');
  var slides = document.querySelectorAll('.ap-slide');

  var filmSection = document.querySelector('.ap-gallery-section');
  var filmViewport = document.getElementById('filmstrip-viewport');
  var filmTrack = document.getElementById('filmstrip-track');
  var filmCards = document.querySelectorAll('.ap-photo-card');
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var activeChapter = 0;
  var heroVisible = true;
  var stickyVisible = false;
  var ludoApiSticky = null;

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
      setTimeout(function () { elToast.hidden = true; }, 260);
    }, 2600);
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

  function setButtonState(el, labelEl, data, idleText) {
    if (!el || !labelEl) return;
    if (data.available) {
      el.removeAttribute('aria-disabled');
      el.href = data.directUrl || '/api/apk/download';
      labelEl.textContent = idleText;
    } else {
      el.setAttribute('aria-disabled', 'true');
      el.href = '#';
      labelEl.textContent = 'APK bientôt disponible';
    }
  }

  function renderReleases(data) {
    if (!elReleases) return;
    elReleases.textContent = '';
    var list = Array.isArray(data.releases) ? data.releases.slice(0, 4) : [];
    if (!list.length) return;

    for (var i = 0; i < list.length; i++) {
      var rel = list[i];
      var row = document.createElement('div');
      row.className = 'ap-rel-row';

      var left = document.createElement('span');
      var parts = ['v' + (rel.versionName || data.versionName || '1.0.0')];
      if (rel.sizeLabel) parts.push(rel.sizeLabel);
      if (rel.publishedAt) parts.push(fmtDate(rel.publishedAt));
      left.textContent = parts.join(' · ');

      var link = document.createElement('a');
      link.href = rel.downloadUrl || '/api/apk/download';
      link.textContent = 'Télécharger';

      row.appendChild(left);
      row.appendChild(link);
      elReleases.appendChild(row);
    }
  }

  function applyData(data, fromManual) {
    var sig = [data.available ? '1' : '0', data.tag, data.versionName, data.versionCode, data.sizeBytes, data.publishedAt, data.otaBuild].join('|');
    var updated = Boolean(currentSig && currentSig !== sig && data.available);
    currentSig = sig;

    var ver = 'v' + (data.versionName || '1.0.0');
    if (elNavVer) elNavVer.textContent = ver;
    if (elNavBtn) {
      elNavBtn.href = data.available ? (data.directUrl || '/api/apk/download') : '#';
      if (!data.available) elNavBtn.setAttribute('aria-disabled', 'true');
      else elNavBtn.removeAttribute('aria-disabled');
    }

    setButtonState(elPrimaryBtn, elBtnLabel, data, 'Télécharger DUOVA.apk');
    setButtonState(elSecondaryBtn, elSecondaryLabel, data, 'Télécharger DUOVA.apk');

    if (elPhoneOta) elPhoneOta.textContent = data.available ? 'À jour · ' + ver : 'OTA prête';
    if (elOtaVer) elOtaVer.textContent = ver;
    if (elBentoOta) elBentoOta.textContent = 'OTA · ' + ver.toUpperCase();

    if (elMetaLine) {
      if (data.available) {
        var meta = [ver];
        if (data.sizeLabel) meta.push(data.sizeLabel);
        meta.push('Android 8.0+');
        elMetaLine.textContent = meta.join(' · ');
      } else {
        elMetaLine.textContent = ver + ' · Publication GitHub en attente · Android 8.0+';
      }
    }

    if (elSpecVer) elSpecVer.textContent = ver + (data.versionCode ? ' (#' + data.versionCode + ')' : '');
    if (elSpecSize) elSpecSize.textContent = data.sizeLabel || '—';
    if (elSpecOta) elSpecOta.textContent = data.otaBuild || '—';
    if (elSpecDate) elSpecDate.textContent = fmtDate(data.publishedAt);

    currentSha = data.sha256 || '';
    if (elSpecSha) elSpecSha.textContent = currentSha || 'SHA-256 généré à la publication';
    if (elCopySha) elCopySha.hidden = !currentSha;

    renderReleases(data);

    if (updated) showToast('Nouvelle version ' + ver + ' prête');
    else if (fromManual) showToast('Version vérifiée');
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
      // Quiet fallback
    } finally {
      isLoading = false;
      if (elRefresh) elRefresh.disabled = false;
    }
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
        for (var j = 0; j < CARD_POOL.length && list.length < 10; j++) {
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

  // Hero cover photo rotation
  var heroCovers = document.querySelectorAll('.ap-cover-img');
  var heroKicker = document.querySelector('.hero-card-kicker');
  var heroQuote = document.querySelector('.hero-card-quote');
  var heroCoverIdx = 0;
  var demoCards = null;

  if (heroCovers.length > 1 && !reducedMotion) {
    setInterval(function () {
      if (document.hidden || !heroVisible) return;
      if (!demoCards) demoCards = buildDemoCards();
      heroCovers[heroCoverIdx].classList.remove('is-active');
      heroCoverIdx = (heroCoverIdx + 1) % heroCovers.length;
      heroCovers[heroCoverIdx].classList.add('is-active');
      if (heroKicker && heroQuote && demoCards.length) {
        var card = demoCards[heroCoverIdx % demoCards.length];
        heroQuote.style.opacity = '0';
        setTimeout(function () {
          heroKicker.textContent = card.k;
          heroQuote.textContent = card.q;
          heroQuote.style.opacity = '1';
        }, 250);
      }
    }, 4500);
  }

  // Interactive card button in Chapter 01
  var interactiveCardBtn = document.getElementById('interactive-card-btn');
  var stickyCovers = document.querySelectorAll('.ap-cover-img-2');
  var stickyCardKicker = document.getElementById('demo-card-type');
  var stickyCardQuote = document.getElementById('demo-card-text');
  var stickyCardIdx = 0;

  if (interactiveCardBtn) {
    interactiveCardBtn.addEventListener('click', function () {
      if (!demoCards) demoCards = buildDemoCards();
      stickyCardIdx = (stickyCardIdx + 1) % demoCards.length;
      var card = demoCards[stickyCardIdx];
      if (stickyCovers.length) {
        for (var i = 0; i < stickyCovers.length; i++) {
          stickyCovers[i].classList.toggle('is-active', i === (stickyCardIdx % stickyCovers.length));
        }
      }
      if (stickyCardKicker && stickyCardQuote) {
        stickyCardQuote.style.opacity = '0';
        setTimeout(function () {
          stickyCardKicker.textContent = card.k;
          stickyCardQuote.textContent = card.q;
          stickyCardQuote.style.opacity = '1';
        }, 180);
      }
    });
  }

  function setChapter(idx) {
    if (idx === activeChapter) return;
    activeChapter = idx;
    for (var i = 0; i < tabs.length; i++) {
      var on = i === idx;
      tabs[i].classList.toggle('is-active', on);
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    for (var j = 0; j < chapters.length; j++) {
      chapters[j].classList.toggle('is-active', j === idx);
    }
    for (var k = 0; k < slides.length; k++) {
      slides[k].classList.toggle('is-active', k === idx);
    }
    if (idx === 2 && ludoApiSticky && typeof ludoApiSticky.resize === 'function') {
      requestAnimationFrame(function () { ludoApiSticky.resize(); });
    }
  }

  for (var t = 0; t < tabs.length; t++) {
    tabs[t].addEventListener('click', (function (idx) {
      return function () {
        setChapter(idx);
        if (stickyWrap && !reducedMotion) {
          var rect = stickyWrap.getBoundingClientRect();
          var docTop = window.scrollY + rect.top;
          var scrollable = Math.max(1, stickyWrap.offsetHeight - window.innerHeight);
          var targets = [0.06, 0.36, 0.66, 0.94];
          window.scrollTo({ top: docTop + targets[idx] * scrollable, behavior: 'smooth' });
        }
      };
    })(t));
  }

  // Subtle ambient champagne-gold light motes in backdrop
  function initAmbientCanvas() {
    var canvas = document.getElementById('ambient-canvas');
    if (!canvas || reducedMotion) return;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var w = 0, h = 0, dpr = 1;
    var motes = [];
    for (var i = 0; i < 34; i++) {
      motes.push({
        x: Math.random(),
        y: Math.random(),
        r: 0.7 + Math.random() * 1.5,
        vx: (Math.random() - 0.5) * 0.00012,
        vy: -0.0001 - Math.random() * 0.00018,
        a: 0.16 + Math.random() * 0.42
      });
    }

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth || 1200;
      h = window.innerHeight || 800;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    window.addEventListener('resize', resize, { passive: true });

    function draw() {
      if (!document.hidden) {
        ctx.clearRect(0, 0, w, h);
        var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        var col = dark ? '226, 194, 130' : '154, 111, 39';
        for (var j = 0; j < motes.length; j++) {
          var m = motes[j];
          m.x += m.vx;
          m.y += m.vy;
          if (m.y < -0.04) m.y = 1.04;
          if (m.x < -0.04) m.x = 1.04;
          if (m.x > 1.04) m.x = -0.04;
          ctx.beginPath();
          ctx.arc(m.x * w, m.y * h, m.r, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(' + col + ',' + m.a.toFixed(2) + ')';
          ctx.fill();
        }
      }
      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  }
  initAmbientCanvas();

  // Mount real Liquid Glass + real 2D Pool & Ludo engines
  async function mountRealEngines() {
    try {
      var lgMod = await import('/liquid-glass.js');
      if (lgMod && typeof lgMod.initLiquidGlass === 'function') {
        lgMod.initLiquidGlass({
          isActive: function () { return true; },
          isDark: function () {
            return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
          },
          rules: [
            { selector: '.ap-ota-island', profile: 'pill' },
            { selector: '.ap-nav', profile: 'bar' }
          ]
        });
      }
    } catch {
      // CSS backdrop fallback
    }

    var poolBoardMod = null, poolRulesMod = null;
    try {
      poolBoardMod = await import('/pool/board2d.js');
      poolRulesMod = await import('/pool/rules.js');
    } catch {
      // ignore
    }

    function createLivePoolDemo(hostId, isActiveFn) {
      var host = document.getElementById(hostId);
      if (!host || !poolBoardMod || !poolRulesMod) return null;
      var game = poolRulesMod.createPoolGame({ mode: 'ai', aiLevel: 'master', playerNames: ['DUOVA', 'Duo'] });
      var api = poolBoardMod.createPoolBoard2D(host, {});
      api.setStudioTheme('obsidian');
      api.setFeltTheme('tournament');
      api.syncState(game, { canInteract: false, autoAim: true });

      if (!reducedMotion) {
        var stepDemo = function () {
          if (document.hidden || !isActiveFn()) {
            setTimeout(stepDemo, 1300);
            return;
          }
          if (game.phase === 'over') {
            game = poolRulesMod.createPoolGame({ mode: 'ai', aiLevel: 'master', playerNames: ['DUOVA', 'Duo'] });
            api.syncState(game, { canInteract: false, autoAim: true });
            setTimeout(stepDemo, 1200);
            return;
          }
          var shot = poolRulesMod.chooseAIShot(game);
          if (!shot) {
            game = poolRulesMod.createPoolGame({ mode: 'ai', aiLevel: 'master', playerNames: ['DUOVA', 'Duo'] });
            setTimeout(stepDemo, 1200);
            return;
          }
          poolRulesMod.applyShot(game, shot);
          api.syncState(game, {
            canInteract: false,
            animateShot: game.lastShot,
            onShotSettled: function () {
              setTimeout(stepDemo, 1400);
            }
          });
        };
        setTimeout(stepDemo, 1200);
      }
      return api;
    }

    var ludoBoardMod = null, ludoEngineMod = null;
    try {
      ludoBoardMod = await import('/ludo/board2d.js');
      ludoEngineMod = await import('/ludo/engine.js');
    } catch {
      // ignore
    }

    function createLiveLudoDemo(hostId, isActiveFn) {
      var host = document.getElementById(hostId);
      if (!host || !ludoBoardMod || !ludoEngineMod) return null;
      var game = ludoEngineMod.createGame({ mode: 'ai2', playerNames: ['Vous', 'Duo'] });
      game.players[0].pawns[0] = 6;
      game.players[0].pawns[1] = 14;
      game.players[1].pawns[0] = 9;
      var api = ludoBoardMod.createLudoBoard2D(host, {});
      api.setStudioTheme('obsidian');
      api.syncState(game, [], { canInteract: false });

      if (!reducedMotion) {
        setInterval(function () {
          if (document.hidden || !isActiveFn()) return;
          if (game.phase === 'over') {
            game = ludoEngineMod.createGame({ mode: 'ai2', playerNames: ['Vous', 'Duo'] });
            game.players[0].pawns[0] = 4;
            game.players[1].pawns[0] = 8;
            api.syncState(game, [], { canInteract: false });
            return;
          }
          var roll = ludoEngineMod.rollDice(game);
          if (roll.ok && !roll.noMoves) {
            var mv = ludoEngineMod.chooseAIMove(game);
            if (mv) {
              ludoEngineMod.applyMove(game, mv.pawnIdx);
              api.syncState(game, [], { canInteract: false, animateMove: game.lastMove });
              return;
            }
          }
          api.syncState(game, [], { canInteract: false });
        }, 2100);
      }
      return api;
    }

    if (window.innerWidth > 860) {
      createLivePoolDemo('hero-pool-stage', function () { return heroVisible; });
      createLiveLudoDemo('hero-ludo-stage', function () { return heroVisible; });
    }
    createLivePoolDemo('pool-demo-stage', function () { return stickyVisible && activeChapter === 1; });
    ludoApiSticky = createLiveLudoDemo('ludo-demo-stage', function () { return stickyVisible && activeChapter === 2; });
  }
  mountRealEngines();

  // Tactile specular tracking on primary buttons + Bento cards
  var primaryBtns = document.querySelectorAll('.ap-btn-primary');
  for (var b = 0; b < primaryBtns.length; b++) {
    primaryBtns[b].addEventListener('pointermove', function (e) {
      var r = this.getBoundingClientRect();
      this.style.setProperty('--bx', (((e.clientX - r.left) / r.width) * 100).toFixed(1) + '%');
      this.style.setProperty('--by', (((e.clientY - r.top) / r.height) * 100).toFixed(1) + '%');
    });
  }

  var bentoTiles = document.querySelectorAll('.ap-bento-tile');
  for (var bt = 0; bt < bentoTiles.length; bt++) {
    bentoTiles[bt].addEventListener('pointermove', function (e) {
      var r = this.getBoundingClientRect();
      this.style.setProperty('--mx', (((e.clientX - r.left) / r.width) * 100).toFixed(1) + '%');
      this.style.setProperty('--my', (((e.clientY - r.top) / r.height) * 100).toFixed(1) + '%');
    });
  }

  // Visibility observers so offscreen canvases pause cleanly
  if ('IntersectionObserver' in window) {
    if (heroSection) {
      new IntersectionObserver(function (entries) {
        heroVisible = entries[0].isIntersecting;
      }, { threshold: 0.05 }).observe(heroSection);
    }
    if (stickyWrap) {
      new IntersectionObserver(function (entries) {
        stickyVisible = entries[0].isIntersecting;
      }, { threshold: 0.02 }).observe(stickyWrap);
    }
  }

  // Critically-damped spring physics engine for Hero Trio, Sticky Keynote & Flickable CoverFlow 3D
  if (!reducedMotion) {
    var trioRx = 0, trioRy = 0, curTrioRx = 0, velTrioRx = 0, curTrioRy = 0, velTrioRy = 0;
    var keyRx = 0, keyRy = -4, curKeyRx = 0, velKeyRx = 0, curKeyRy = -4, velKeyRy = 0;
    var keyP = 0, curKeyP = 0, velKeyP = 0;
    var specX = 50, specY = 25, targetSpecX = 50, targetSpecY = 25;

    var filmScrollX = 0, filmDragX = 0, curFilmX = 0, velFilmX = 0;
    var isDraggingFilm = false, dragStartX = 0, dragStartOffset = 0;
    var dragSamples = [];

    var lastTime = performance.now();

    function stepSpring(val, vel, target, stiffness, damping, dt) {
      var force = (target - val) * stiffness;
      vel = (vel + force * dt) * Math.exp(-damping * dt);
      val += vel * dt;
      return [val, vel];
    }

    function maxFilmShift() {
      if (!filmTrack) return 0;
      return Math.max(0, filmTrack.scrollWidth - window.innerWidth * 0.8);
    }

    function updateScrollTargets() {
      var vh = window.innerHeight || 800;

      if (stickyWrap) {
        var sr = stickyWrap.getBoundingClientRect();
        var scrollable = Math.max(1, stickyWrap.offsetHeight - vh);
        keyP = Math.max(0, Math.min(1, -sr.top / scrollable));
        var nextCh = keyP < 0.25 ? 0 : keyP < 0.52 ? 1 : keyP < 0.78 ? 2 : 3;
        setChapter(nextCh);
      }

      if (filmSection && filmTrack && !isDraggingFilm) {
        var fr = filmSection.getBoundingClientRect();
        var fp = Math.max(0, Math.min(1, (vh - fr.top) / (vh + fr.height)));
        filmScrollX = -fp * maxFilmShift();
      }
    }

    if (filmViewport) {
      filmViewport.addEventListener('pointerdown', function (e) {
        if (e.button && e.button !== 0) return;
        isDraggingFilm = true;
        filmViewport.setPointerCapture(e.pointerId);
        dragStartX = e.clientX;
        dragStartOffset = filmDragX;
        dragSamples = [{ x: e.clientX, t: performance.now() }];
      });
      filmViewport.addEventListener('pointermove', function (e) {
        if (!isDraggingFilm) return;
        var dx = e.clientX - dragStartX;
        var raw = dragStartOffset + dx;
        var minBound = -maxFilmShift() - filmScrollX;
        var maxBound = -filmScrollX;
        if (raw > maxBound) {
          var over = raw - maxBound;
          raw = maxBound + (over * 180 * 0.5) / (180 + 0.5 * Math.abs(over));
        } else if (raw < minBound) {
          var under = minBound - raw;
          raw = minBound - (under * 180 * 0.5) / (180 + 0.5 * Math.abs(under));
        }
        filmDragX = raw;
        dragSamples.push({ x: e.clientX, t: performance.now() });
        if (dragSamples.length > 5) dragSamples.shift();
      });
      var endDrag = function () {
        if (!isDraggingFilm) return;
        isDraggingFilm = false;
        var vx = 0;
        if (dragSamples.length >= 2) {
          var first = dragSamples[0];
          var last = dragSamples[dragSamples.length - 1];
          var dtMs = Math.max(12, last.t - first.t);
          vx = ((last.x - first.x) / dtMs) * 1000;
        }
        // Apple exponential deceleration projection
        var projected = filmDragX + (vx / 1000) * (0.996 / (1 - 0.996)) * 0.35;
        var minBound = -maxFilmShift() - filmScrollX;
        var maxBound = -filmScrollX;
        filmDragX = Math.max(minBound, Math.min(maxBound, projected));
        velFilmX = vx * 0.5;
      };
      filmViewport.addEventListener('pointerup', endDrag);
      filmViewport.addEventListener('pointercancel', endDrag);
    }

    function tick(now) {
      var dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      var t1 = stepSpring(curTrioRx, velTrioRx, trioRx, 95, 16, dt); curTrioRx = t1[0]; velTrioRx = t1[1];
      var t2 = stepSpring(curTrioRy, velTrioRy, trioRy, 95, 16, dt); curTrioRy = t2[0]; velTrioRy = t2[1];
      var k1 = stepSpring(curKeyRx, velKeyRx, keyRx, 95, 16, dt); curKeyRx = k1[0]; velKeyRx = k1[1];
      var k2 = stepSpring(curKeyRy, velKeyRy, keyRy, 95, 16, dt); curKeyRy = k2[0]; velKeyRy = k2[1];
      var kp = stepSpring(curKeyP, velKeyP, keyP, 110, 20, dt); curKeyP = kp[0]; velKeyP = kp[1];

      var targetFilm = filmScrollX + filmDragX;
      if (isDraggingFilm) {
        curFilmX = targetFilm;
      } else {
        var fs = stepSpring(curFilmX, velFilmX, targetFilm, 78, 15, dt);
        curFilmX = fs[0]; velFilmX = fs[1];
      }

      specX += (targetSpecX - specX) * Math.min(1, dt * 8);
      specY += (targetSpecY - specY) * Math.min(1, dt * 8);

      if (trioCenter) {
        trioCenter.style.transform =
          'translate3d(0,0,40px) rotateX(' + curTrioRx.toFixed(2) + 'deg) rotateY(' + curTrioRy.toFixed(2) + 'deg)';
      }
      if (trioLeft) {
        trioLeft.style.transform =
          'translate3d(' + (curTrioRy * -0.7).toFixed(2) + 'px,18px,-40px) rotateX(' + (curTrioRx * 0.7).toFixed(2) + 'deg) rotateY(' + (14 + curTrioRy * 0.55).toFixed(2) + 'deg) scale(.92)';
      }
      if (trioRight) {
        trioRight.style.transform =
          'translate3d(' + (curTrioRy * -0.7).toFixed(2) + 'px,18px,-40px) rotateX(' + (curTrioRx * 0.7).toFixed(2) + 'deg) rotateY(' + (-14 + curTrioRy * 0.55).toFixed(2) + 'deg) scale(.92)';
      }

      if (progressFill) {
        progressFill.style.transform = 'scaleX(' + Math.max(0.05, curKeyP).toFixed(3) + ')';
      }

      if (heroRig) {
        var scrollRotY = (curKeyP - 0.5) * -14;
        var scrollRotX = Math.sin(curKeyP * Math.PI) * 3.5;
        heroRig.style.transform =
          'rotateX(' + (curKeyRx + scrollRotX).toFixed(2) + 'deg) ' +
          'rotateY(' + (curKeyRy + scrollRotY).toFixed(2) + 'deg)';
      }

      if (phoneSpec) {
        phoneSpec.style.setProperty('--sx', specX.toFixed(1) + '%');
        phoneSpec.style.setProperty('--sy', specY.toFixed(1) + '%');
      }

      if (filmTrack) {
        filmTrack.style.transform = 'translate3d(' + curFilmX.toFixed(2) + 'px,0,0)';
        var vw = window.innerWidth || 1000;
        var vCenter = vw / 2;
        for (var i = 0; i < filmCards.length; i++) {
          var cr = filmCards[i].getBoundingClientRect();
          var cCenter = cr.left + cr.width / 2;
          var dist = (cCenter - vCenter) / (vw * 0.6);
          var clamped = Math.max(-1.2, Math.min(1.2, dist));
          var sc = 1 - Math.abs(clamped) * 0.09;
          var ry = clamped * -13;
          filmCards[i].style.transform = 'scale(' + sc.toFixed(3) + ') rotateY(' + ry.toFixed(2) + 'deg)';
        }
      }

      requestAnimationFrame(tick);
    }

    if (trioStage) {
      trioStage.addEventListener('pointermove', function (e) {
        if (e.pointerType !== 'mouse') return;
        var r = trioStage.getBoundingClientRect();
        trioRy = (((e.clientX - r.left) / r.width) * 2 - 1) * 7.5;
        trioRx = -(((e.clientY - r.top) / r.height) * 2 - 1) * 5.5;
      });
      trioStage.addEventListener('pointerleave', function () {
        trioRx = 0;
        trioRy = 0;
      });
    }

    var phoneStage = document.getElementById('device-stage');
    if (phoneStage) {
      phoneStage.addEventListener('pointermove', function (e) {
        if (e.pointerType !== 'mouse') return;
        var r = phoneStage.getBoundingClientRect();
        keyRy = (((e.clientX - r.left) / r.width) * 2 - 1) * 9;
        keyRx = -(((e.clientY - r.top) / r.height) * 2 - 1) * 7;
        targetSpecX = ((e.clientX - r.left) / r.width) * 100;
        targetSpecY = ((e.clientY - r.top) / r.height) * 100;
      });
      phoneStage.addEventListener('pointerleave', function () {
        keyRx = 0;
        keyRy = -4;
        targetSpecX = 50;
        targetSpecY = 25;
      });
    }

    window.addEventListener('scroll', updateScrollTargets, { passive: true });
    window.addEventListener('resize', updateScrollTargets, { passive: true });
    updateScrollTargets();
    requestAnimationFrame(tick);
  }

  // Scroll-triggered reveals
  var scrubEls = document.querySelectorAll('[data-scrub]');
  if ('IntersectionObserver' in window && !reducedMotion) {
    var io = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].isIntersecting) {
          entries[i].target.classList.add('is-in');
          io.unobserve(entries[i].target);
        }
      }
    }, { threshold: 0.14, rootMargin: '0px 0px -30px 0px' });
    for (var j = 0; j < scrubEls.length; j++) io.observe(scrubEls[j]);
  } else {
    for (var k = 0; k < scrubEls.length; k++) scrubEls[k].classList.add('is-in');
  }

  if (elToggleSpecs && elSpecsDrawer) {
    elToggleSpecs.addEventListener('click', function () {
      var open = elToggleSpecs.getAttribute('aria-expanded') === 'true';
      elToggleSpecs.setAttribute('aria-expanded', open ? 'false' : 'true');
      elSpecsDrawer.hidden = open;
    });
  }

  if (elRefresh) {
    elRefresh.addEventListener('click', function () {
      fetchLatest(true);
    });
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

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) fetchLatest(false);
  });

  fetchLatest(false);
  setInterval(function () {
    if (!document.hidden) fetchLatest(false);
  }, POLL_INTERVAL_MS);
})();
