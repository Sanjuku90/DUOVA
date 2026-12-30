// DUOVA — Noyau léger des fonctionnalités avancées + chargeur à la demande
// Modules lazy-loadés : /modules/fx-stickers.js, /modules/fx-calls.js, /modules/fx-watch.js
(function () {
  'use strict';

  let ctx = null;
  let rootEl = null;

  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));

  const lsGet = (k, fb = '') => {
    try {
      const v = window.localStorage.getItem(k);
      return v === null ? fb : v;
    } catch {
      return fb;
    }
  };
  const lsSet = (k, v) => {
    try {
      window.localStorage.setItem(k, v);
    } catch {}
  };
  const lsDel = (k) => {
    try {
      window.localStorage.removeItem(k);
    } catch {}
  };
  const lsJson = (k, fb) => {
    try {
      const raw = lsGet(k, '');
      return raw ? JSON.parse(raw) : fb;
    } catch {
      return fb;
    }
  };

  function toast(msg) {
    if (ctx?.toast) ctx.toast(msg);
  }

  function ensureRoot() {
    if (rootEl && document.body.contains(rootEl)) return rootEl;
    rootEl = document.createElement('div');
    rootEl.id = 'duova-feats-root';
    document.body.appendChild(rootEl);
    return rootEl;
  }

  // Chargeur de modules lazy-loadés (dédupliqué, compatible CSP script-src 'self')
  const modPromises = new Map();
  function loadFxModule(name, src) {
    window.__DUOVA_FX_MODS__ = window.__DUOVA_FX_MODS__ || {};
    if (window.__DUOVA_FX_MODS__[name]) return Promise.resolve(window.__DUOVA_FX_MODS__[name]);
    if (modPromises.has(name)) return modPromises.get(name);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => {
        const mod = window.__DUOVA_FX_MODS__?.[name];
        if (mod) resolve(mod);
        else { modPromises.delete(name); reject(new Error(`Module ${name} introuvable`)); }
      };
      s.onerror = () => {
        modPromises.delete(name);
        s.remove();
        reject(new Error(`Impossible de charger ${src}`));
      };
      document.head.appendChild(s);
    });
    modPromises.set(name, p);
    return p;
  }

  const getLoadedMod = (name) => window.__DUOVA_FX_MODS__?.[name] || null;

  // ═══════════════════════════════════════════════════════════
  // 1. FORME D'ONDE VOCALE INTERACTIVE + REPRISE DE LECTURE
  // ═══════════════════════════════════════════════════════════
  const wfPeaks = new Map();
  const wfPending = new Set();
  const RESUME_KEY = 'aov_aud_resume';
  const WF_BARS = 34;

  function fallbackPeaks(id) {
    let seed = 0;
    const s = String(id || '');
    for (let i = 0; i < s.length; i++) seed = (seed * 31 + s.charCodeAt(i)) % 997;
    const arr = [];
    for (let i = 0; i < WF_BARS; i++) {
      const t = i / (WF_BARS - 1);
      const env = Math.sin(t * Math.PI) * 0.65 + 0.35;
      const pulse = Math.abs(Math.sin((i + (seed % 7)) * 0.78)) * 0.55 + Math.abs(Math.cos((i * 1.37 + seed) * 0.52)) * 0.45;
      const jitter = ((seed * (i + 3) + i * 19) % 100) / 100;
      const v = (pulse * 0.68 + jitter * 0.32) * env;
      arr.push(Math.max(0.18, Math.min(1, 0.16 + v * 0.88)));
    }
    return arr;
  }

  function decodeWaveform(id, dataUrl) {
    if (!id || !dataUrl || wfPeaks.has(id) || wfPending.has(id)) return;
    if (typeof AudioContext === 'undefined' && typeof webkitAudioContext === 'undefined') return;
    wfPending.add(id);
    (async () => {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        const ac = new AC();
        let buf;
        if (dataUrl.startsWith('data:')) {
          const comma = dataUrl.indexOf(',');
          const raw = atob(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl);
          const bytes = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
          buf = bytes.buffer;
        } else {
          const res = await fetch(dataUrl);
          buf = await res.arrayBuffer();
        }
        const decoded = await ac.decodeAudioData(buf);
        try { ac.close?.(); } catch {}
        const ch = decoded.getChannelData(0);
        const step = Math.max(1, Math.floor(ch.length / WF_BARS));
        const peaks = [];
        let maxP = 0.001;
        for (let i = 0; i < WF_BARS; i++) {
          let sum = 0;
          const start = i * step;
          const end = Math.min(ch.length, start + step);
          for (let j = start; j < end; j++) {
            const v = Math.abs(ch[j]);
            if (v > sum) sum = v;
          }
          peaks.push(sum);
          if (sum > maxP) maxP = sum;
        }
        if (wfPeaks.size > 80) wfPeaks.delete(wfPeaks.keys().next().value);
        wfPeaks.set(id, peaks.map((p) => Math.max(0.18, Math.min(1, p / maxP))));
        ctx?.refreshAudio?.(id);
      } catch {
        // Garde les barres déterministes en cas de format non décodable
      } finally {
        wfPending.delete(id);
      }
    })();
  }

  function getResumeMap() {
    return lsJson(RESUME_KEY, {});
  }

  function saveResume(id, cur, dur) {
    if (!id) return;
    const map = getResumeMap();
    if (!dur || cur < 0.8 || cur >= dur - 0.8) {
      delete map[id];
    } else {
      map[id] = { t: Math.round(cur * 10) / 10, d: Math.round(dur * 10) / 10, at: Date.now() };
      const keys = Object.keys(map);
      if (keys.length > 60) {
        keys.sort((a, b) => (map[a].at || 0) - (map[b].at || 0));
        while (keys.length > 50) delete map[keys.shift()];
      }
    }
    lsSet(RESUME_KEY, JSON.stringify(map));
  }

  function getResume(id) {
    const r = getResumeMap()[id];
    return r && r.t > 0.5 ? r : null;
  }

  function clearResume(id) {
    if (!id) return;
    const map = getResumeMap();
    if (map[id]) {
      delete map[id];
      lsSet(RESUME_KEY, JSON.stringify(map));
    }
  }

  function buildWaveBars(id, ratio, msgAudio) {
    if (msgAudio && !wfPeaks.has(id)) decodeWaveform(id, msgAudio);
    const peaks = wfPeaks.get(id) || fallbackPeaks(id);
    const res = getResume(id);
    const effRatio = ratio > 0 ? ratio : (res && res.d > 0 ? Math.min(1, res.t / res.d) : 0);
    let out = '';
    for (let i = 0; i < peaks.length; i++) {
      const h = Math.round(peaks[i] * 100);
      const on = effRatio > 0 && (i + 0.5) / peaks.length <= effRatio ? ' on' : '';
      out += `<span class="wbar${on}" style="height:${Math.max(16, h)}%"></span>`;
    }
    return out;
  }

  let scrubWave = null;
  document.addEventListener('pointerdown', (e) => {
    const wave = e.target.closest('.aplay-wave');
    if (!wave) return;
    const box = wave.closest('.aplay');
    const id = box?.dataset.aud;
    if (!id) return;
    scrubWave = { wave, id, moved: false };
    try { wave.setPointerCapture?.(e.pointerId); } catch {}
    const r = wave.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1)));
    ctx?.seekAudio?.(id, ratio, false);
  });
  document.addEventListener('pointermove', (e) => {
    if (!scrubWave) return;
    scrubWave.moved = true;
    const r = scrubWave.wave.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1)));
    ctx?.seekAudio?.(scrubWave.id, ratio, false);
  });
  document.addEventListener('pointerup', (e) => {
    if (!scrubWave) return;
    const { wave, id } = scrubWave;
    scrubWave = null;
    wave.classList.remove('is-scrubbing');
    const r = wave.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1)));
    ctx?.seekAudio?.(id, ratio, true);
  });
  document.addEventListener('pointercancel', () => {
    if (scrubWave) scrubWave.wave.classList.remove('is-scrubbing');
    scrubWave = null;
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('.aplay-wave')) e.stopPropagation();
  }, true);

  // ═══════════════════════════════════════════════════════════
  // 2. SIGNALISATION E2EE (APPELS + WATCH PARTY + RÉACTIONS)
  // ═══════════════════════════════════════════════════════════
  function makeSignalId() {
    try {
      const a = new Uint8Array(6);
      crypto.getRandomValues(a);
      return 's_' + Date.now().toString(36) + '_' + Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      return 's_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
    }
  }

  async function sendSignal(kind, payload, targetRoom, opts = null) {
    const room = targetRoom || ctx?.getRoom?.();
    const rkey = room ? ctx?.getRoomKey?.(room) : '';
    if (!room || !rkey || typeof window.encryptSignalPayload !== 'function') return false;
    try {
      const env = await window.encryptSignalPayload(payload, rkey);
      const joinTok = typeof window.deriveJoinToken === 'function' ? await window.deriveJoinToken(rkey) : '';
      const sid = kind === 'call' ? makeSignalId() : '';
      const bodyObj = {
        kind,
        env,
        ...(sid ? { sid } : {}),
        ...(opts?.notify ? { notify: String(opts.notify) } : {}),
      };
      const doPost = () => fetch(`/api/rooms/${encodeURIComponent(room)}/signal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(ctx?.authHeaders?.(joinTok) || {}) },
        body: JSON.stringify(bodyObj),
      });
      const res = await doPost();
      if (res.status === 404 && typeof ctx?.restoreRoom === 'function') {
        const restored = await ctx.restoreRoom(room).catch(() => false);
        if (restored) {
          const retry = await doPost();
          return retry.ok;
        }
      }
      return res.ok;
    } catch {
      return false;
    }
  }

  async function sendCallSignal(payload, opts = null) {
    const room = opts?.targetRoom || ctx?.getRoom?.();
    const rkey = room ? ctx?.getRoomKey?.(room) : '';
    if (!room || !rkey || typeof window.encryptSignalPayload !== 'function') {
      return { ok: false, delivered: 0, cloudOk: false };
    }
    try {
      const env = await window.encryptSignalPayload(payload, rkey);
      const joinTok = typeof window.deriveJoinToken === 'function' ? await window.deriveJoinToken(rkey) : '';
      const sid = makeSignalId();
      const bodyObj = {
        kind: 'call',
        sid,
        env,
        ...(opts?.notify ? { notify: String(opts.notify) } : {}),
      };

      const httpPromise = (async () => {
        try {
          const doPost = () => fetch(`/api/rooms/${encodeURIComponent(room)}/signal`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(ctx?.authHeaders?.(joinTok) || {}) },
            body: JSON.stringify(bodyObj),
          });
          let res = await doPost();
          if (res.status === 404 && typeof ctx?.restoreRoom === 'function') {
            const restored = await ctx.restoreRoom(room).catch(() => false);
            if (restored) res = await doPost();
          }
          if (!res.ok) return { ok: false, delivered: 0 };
          const data = await res.json().catch(() => ({}));
          return { ok: true, delivered: Number(data?.delivered) || 0 };
        } catch {
          return { ok: false, delivered: 0 };
        }
      })();

      const cloudPromise = (
        window.DUOVA_CLOUD?.getState?.().signedIn &&
        typeof window.DUOVA_CLOUD?.pushSignal === 'function'
      )
        ? window.DUOVA_CLOUD.pushSignal(room, joinTok, sid, 'call', env, ctx?.getMe?.() || '').catch(() => false)
        : Promise.resolve(false);

      const [httpRes, cloudOk] = await Promise.all([httpPromise, cloudPromise]);
      return {
        ok: Boolean(httpRes.ok || cloudOk),
        delivered: httpRes.delivered,
        httpOk: httpRes.ok,
        cloudOk: Boolean(cloudOk),
      };
    } catch {
      return { ok: false, delivered: 0, cloudOk: false };
    }
  }

  // ═══════════════════════════════════════════════════════════
  // 3. SAFETY NUMBER (EMPREINTE CRYPTOGRAPHIQUE) + ROTATION CLÉS
  // ═══════════════════════════════════════════════════════════
  const secState = { open: null, sn: null, verified: null, rotateDays: 0, rotating: false };

  function snVerifyKey(code) {
    return `aov_sn_verified_${String(code || '').toUpperCase()}`;
  }

  async function openSafetyNumber() {
    const code = ctx?.getRoom?.();
    const g = ctx?.getState?.();
    const rkey = code ? ctx?.getRoomKey?.(code) : '';
    if (!code || !g || !rkey) return toast('Ouvre un salon chiffré pour vérifier l’empreinte.');
    secState.open = 'safety';
    secState.sn = null;
    secState.verified = lsJson(snVerifyKey(code), null);
    renderOverlay();
    if (typeof window.computeSafetyNumber === 'function') {
      secState.sn = await window.computeSafetyNumber(code, rkey, g.players, g.keyGen || 0);
      renderOverlay();
    }
  }

  function markSafetyVerified() {
    const code = ctx?.getRoom?.();
    if (!code || !secState.sn) return;
    const rec = { digest: secState.sn.digest, keyGen: secState.sn.keyGen, at: Date.now() };
    lsSet(snVerifyKey(code), JSON.stringify(rec));
    secState.verified = rec;
    toast('Empreinte marquée comme vérifiée.');
    renderOverlay();
  }

  function checkPastedSafetyCode(raw) {
    const clean = String(raw || '').trim();
    if (!secState.sn) return;
    const normDigits = clean.replace(/\s+/g, '');
    const mineDigits = secState.sn.digits.replace(/\s+/g, '');
    if (clean === secState.sn.qr || normDigits === mineDigits) markSafetyVerified();
    else toast('Les empreintes ne correspondent pas !');
  }

  function openKeyRotation() {
    const g = ctx?.getState?.();
    if (!g) return toast('Ouvre un salon pour gérer la clé de session.');
    secState.open = 'rotate';
    secState.rotateDays = Number(g.keyRotateDays) || 0;
    renderOverlay();
  }

  async function rotateRoomKeyNow() {
    if (secState.rotating) return;
    const code = ctx?.getRoom?.();
    const g = ctx?.getState?.();
    const oldKey = code ? ctx?.getRoomKey?.(code) : '';
    if (!code || !g || !oldKey) return;
    if (typeof window.b64uEnc !== 'function' || typeof window.hashKeyEpoch !== 'function') return;
    secState.rotating = true;
    renderOverlay();
    try {
      const nextKey = window.b64uEnc(crypto.getRandomValues(new Uint8Array(32)));
      const nextGen = (Number(g.keyGen) || 0) + 1;
      const fromHash = await window.hashKeyEpoch(oldKey);
      const notice = { nextKey, nextGen, fromHash, at: Date.now(), by: ctx?.getMe?.() || '' };
      await ctx.mutateRoom((st) => {
        st.keyRotation = notice;
        st.keyRotateDays = secState.rotateDays;
        st.msgs = st.msgs || [];
        st.msgs.push({ id: 'kr_' + Date.now(), k: 'sys', t: `Clé de session renouvelée (génération #${nextGen}).`, ts: Date.now() });
      });
      ctx.setRoomKey(code, nextKey);
      lsDel(snVerifyKey(code));
      if (typeof ctx.rekeyRoom === 'function') {
        await ctx.rekeyRoom((st) => {
          st.keyGen = nextGen;
          st.keyRotatedAt = Date.now();
          st.keyRotateDays = secState.rotateDays;
          delete st.keyRotation;
        });
      } else {
        await ctx.mutateRoom((st) => {
          st.keyGen = nextGen;
          st.keyRotatedAt = Date.now();
          st.keyRotateDays = secState.rotateDays;
          delete st.keyRotation;
        }, nextKey);
      }
      toast(`Clé renouvelée (génération #${nextGen}) !`);
      secState.open = null;
    } catch {
      toast('Échec du renouvellement de la clé.');
    } finally {
      secState.rotating = false;
      renderOverlay();
    }
  }

  async function saveRotateSchedule(days) {
    secState.rotateDays = Number(days) || 0;
    await ctx.mutateRoom((st) => { st.keyRotateDays = secState.rotateDays; });
    toast(secState.rotateDays ? `Rotation auto réglée sur ${secState.rotateDays} jours.` : 'Rotation automatique désactivée.');
    renderOverlay();
  }

  // ═══════════════════════════════════════════════════════════
  // 4. ÉCRAN DISCRET / CAMÉLÉON
  // ═══════════════════════════════════════════════════════════
  const STEALTH_KEY = 'aov_stealth_preset';
  const origTitle = document.title;
  const origFavicon = document.querySelector('link[rel="icon"]')?.getAttribute('href') || '/icon.svg';
  const stealth = { active: false, preset: lsGet(STEALTH_KEY, 'calc'), calcExpr: '0', calcDone: false, taps: 0, tapTimer: 0 };

  function makeFaviconData(emoji) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#0f172a"/><text x="32" y="34" font-size="36" text-anchor="middle" dominant-baseline="central">${emoji}</text></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }

  function applyStealthChrome(on) {
    const meta = {
      calc: { title: 'Calculatrice', ico: '🧮' },
      notes: { title: 'Notes', ico: '📝' },
      meteo: { title: 'Météo', ico: '🌤️' },
    }[stealth.preset] || { title: 'Calculatrice', ico: '🧮' };
    document.title = on ? meta.title : origTitle;
    let link = document.querySelector('link[rel="icon"]');
    if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.appendChild(link); }
    link.setAttribute('href', on ? makeFaviconData(meta.ico) : origFavicon);
  }

  function toggleStealth(force) {
    stealth.active = typeof force === 'boolean' ? force : !stealth.active;
    stealth.calcExpr = '0';
    stealth.calcDone = false;
    applyStealthChrome(stealth.active);
    renderStealthCurtain();
  }

  function setStealthPreset(p) {
    if (!['calc', 'notes', 'meteo'].includes(p)) return;
    stealth.preset = p;
    lsSet(STEALTH_KEY, p);
    if (stealth.active) applyStealthChrome(true);
    renderStealthCurtain();
    renderOverlay();
  }

  function evalSafeExpr(expr) {
    const tokens = String(expr || '0').replace(/\s+/g, '').match(/(\d+(?:\.\d+)?|\.\d+|[+\-*/()])/g);
    if (!tokens || !tokens.length) return 0;
    let idx = 0;
    function parseNum() {
      const tk = tokens[idx];
      if (tk === '+') { idx++; return parseNum(); }
      if (tk === '-') { idx++; return -parseNum(); }
      if (tk === '(') { idx++; const v = parseAdd(); if (tokens[idx] === ')') idx++; return v; }
      idx++;
      const n = parseFloat(tk);
      return Number.isFinite(n) ? n : 0;
    }
    function parseMul() {
      let left = parseNum();
      while (tokens[idx] === '*' || tokens[idx] === '/') {
        const op = tokens[idx++];
        const right = parseNum();
        left = op === '*' ? left * right : (right === 0 ? 0 : left / right);
      }
      return left;
    }
    function parseAdd() {
      let left = parseMul();
      while (tokens[idx] === '+' || tokens[idx] === '-') {
        const op = tokens[idx++];
        const right = parseMul();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }
    const res = parseAdd();
    return Number.isFinite(res) ? Math.round(res * 1e6) / 1e6 : 0;
  }

  function calcPress(val) {
    if (val === 'C') { stealth.calcExpr = '0'; stealth.calcDone = false; }
    else if (val === '=') {
      if (stealth.calcExpr === '0000') { toggleStealth(false); return; }
      stealth.calcExpr = String(evalSafeExpr(stealth.calcExpr));
      stealth.calcDone = true;
    } else {
      if (stealth.calcExpr === '0' && val !== '.' && !'+-*/'.includes(val)) stealth.calcExpr = val;
      else if (stealth.calcDone && !'+-*/'.includes(val)) { stealth.calcExpr = val; stealth.calcDone = false; }
      else { stealth.calcExpr = (stealth.calcExpr + val).slice(0, 18); stealth.calcDone = false; }
    }
    const scr = document.getElementById('st-calc-val');
    if (scr) scr.textContent = stealth.calcExpr;
  }

  function renderStealthCurtain() {
    let cur = document.getElementById('duova-stealth');
    if (!stealth.active) { cur?.remove(); return; }
    if (!cur) {
      cur = document.createElement('div');
      cur.id = 'duova-stealth';
      cur.className = `stealth-ov is-${stealth.preset}`;
      document.body.appendChild(cur);
    } else {
      cur.className = `stealth-ov is-${stealth.preset}`;
    }
    if (stealth.preset === 'notes') {
      cur.innerHTML = `<div class="st-top" data-fx="st-tap"><b>Notes</b><span>Aujourd’hui</span></div><div class="st-notes"><h3>Liste de courses</h3><ul><li>☐ Pain complet</li><li>☐ Lait d’avoine</li><li>☐ Tomates cerises</li><li>☐ Café en grain</li><li>☑ Pâtes complètes</li><li>☐ Huile d’olive</li></ul><p class="st-hint">Triple-touche sur « Notes » pour revenir.</p></div>`;
    } else if (stealth.preset === 'meteo') {
      cur.innerHTML = `<div class="st-top" data-fx="st-tap"><b>Météo</b><span>Local</span></div><div class="st-meteo"><div class="st-temp">19°</div><div class="st-cond">🌤️ Partiellement nuageux</div><div class="st-grid"><div><b>Mar</b><span>20° / 12°</span></div><div><b>Mer</b><span>18° / 11°</span></div><div><b>Jeu</b><span>22° / 14°</span></div><div><b>Ven</b><span>21° / 13°</span></div></div><p class="st-hint">Triple-touche sur « Météo » pour revenir.</p></div>`;
    } else {
      const keys = ['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '.', '=', '+', 'C'];
      cur.innerHTML = `<div class="st-top" data-fx="st-tap"><b>Calculatrice</b><span>Standard</span></div><div class="st-calc"><div class="st-calc-scr" id="st-calc-val">${esc(stealth.calcExpr)}</div><div class="st-calc-grid">${keys.map((k) => `<button class="st-key${'+-*/='.includes(k) ? ' op' : ''}${k === 'C' ? ' clr' : ''}" data-fx="st-calc:${k}">${k === '*' ? '×' : k === '/' ? '÷' : k}</button>`).join('')}</div><p class="st-hint">Tape 0000 = ou triple-touche « Calculatrice ».</p></div>`;
    }
  }

  function renderOverlay() {
    const root = ensureRoot();
    if (!secState.open) {
      if (root.dataset.owner === 'sec') { root.innerHTML = ''; root.dataset.owner = ''; }
      return;
    }
    getLoadedMod('stickers')?.close?.();
    root.dataset.owner = 'sec';
    if (secState.open === 'safety') {
      const sn = secState.sn;
      const ver = secState.verified;
      const isValid = Boolean(sn && ver && ver.digest === sn.digest && ver.keyGen === sn.keyGen);
      const changed = Boolean(sn && ver && !isValid);
      const qrSvg = sn && window.DUOVA_QR?.toSvg ? window.DUOVA_QR.toSvg(sn.qr, { size: 170 }) : '';
      const grid = sn ? sn.groups.map((grp) => `<span>${esc(grp)}</span>`).join('') : '<span class="mut">Calcul en cours…</span>';
      root.innerHTML = `<div class="fx-backdrop" data-fx="fx-close"><div class="fx-sheet" data-stop="1"><div class="fx-hd"><b>Vérification cryptographique</b><button class="ibtn" data-fx="fx-close" aria-label="Fermer">✕</button></div><div class="fx-body"><p class="mut">Compare ce code de sécurité avec l’écran de ton proche (en face à face ou par appel) pour confirmer qu’aucun intermédiaire n’intercepte le salon.</p>${isValid ? '<div class="fx-badge ok">✓ Identité vérifiée pour cette clé</div>' : changed ? '<div class="fx-badge warn">⚠ La clé a changé — à revérifier</div>' : ''}<div class="sn-qr">${qrSvg}</div><div class="sn-grid">${grid}</div><div class="sn-cmp"><input id="sn-inp" type="text" placeholder="Coller l’empreinte ou le code QR à comparer"><button class="btn sm" data-fx="sn-cmp">Comparer</button></div><div class="fx-actions"><button class="btn primary" data-fx="sn-verify"${sn ? '' : ' disabled'}>Marquer comme vérifié</button><button class="btn" data-fx="open-rotate">Rotation des clés</button></div></div></div></div>`;
      return;
    }
    if (secState.open === 'rotate') {
      const g = ctx?.getState?.();
      const gen = Number(g?.keyGen) || 0;
      const lastStr = g?.keyRotatedAt ? new Date(g.keyRotatedAt).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Clé d’origine';
      root.innerHTML = `<div class="fx-backdrop" data-fx="fx-close"><div class="fx-sheet" data-stop="1"><div class="fx-hd"><b>Rotation des clés (Forward Secrecy)</b><button class="ibtn" data-fx="fx-close" aria-label="Fermer">✕</button></div><div class="fx-body"><div class="kr-stat"><div><span>Génération actuelle</span><b>#${gen}</b></div><div><span>Dernier renouvellement</span><b>${esc(lastStr)}</b></div></div><p class="mut">Renouveler la clé remplace immédiatement la clé de session par une nouvelle clé aléatoire 256 bits : une ancienne clé compromise ne pourra plus lire les futurs échanges.</p><div class="kr-sched"><label>Rotation automatique :</label><div class="kr-chips">${[[0, 'Off'], [7, '7 j'], [30, '30 j']].map(([d, l]) => `<button class="${secState.rotateDays === d ? 'on' : ''}" data-fx="kr-days:${d}">${l}</button>`).join('')}</div></div><button class="btn primary" data-fx="kr-now"${secState.rotating ? ' disabled' : ''}>${secState.rotating ? 'Renouvellement…' : 'Renouveler la clé maintenant'}</button></div></div></div>`;
      return;
    }
    if (secState.open === 'stealth') {
      root.innerHTML = `<div class="fx-backdrop" data-fx="fx-close"><div class="fx-sheet" data-fx="st-noop" data-stop="1"><div class="fx-hd"><b>Écran discret / Caméléon</b><button class="ibtn" data-fx="fx-close" aria-label="Fermer">✕</button></div><div class="fx-body"><p class="mut">Masque instantanément la conversation avec un faux écran neutre, en changeant aussi le titre et l’icône de l’onglet. Raccourci : <b>Ctrl+Shift+H</b> ou double <b>Échap</b>.</p><div class="kr-chips">${[['calc', '🧮 Calculatrice'], ['notes', '📝 Notes'], ['meteo', '🌤️ Météo']].map(([p, l]) => `<button class="${stealth.preset === p ? 'on' : ''}" data-fx="st-preset:${p}">${l}</button>`).join('')}</div><button class="btn primary" data-fx="st-activate">Activer l’écran discret</button></div></div></div>`;
    }
  }

  function syncAndroidWidget(g, code) {
    if (typeof window.DUOVA_SYNC_WIDGET !== 'function' || !g) return;
    try {
      const discreet = lsGet('aov_discreet_push', '') === '1';
      const me = ctx?.getMe?.();
      const other = (g.players || []).find((p) => p.id !== me);
      const duoName = g.duoName || other?.name || 'DUOVA';
      const streak = Number(g.streak?.n) || 0;
      const now = Date.now();
      let countdownLabel = '';
      let countdownDays = -1;
      if (Array.isArray(g.dates) && g.dates.length) {
        const upcoming = g.dates
          .map((d) => ({ title: String(d.title || ''), ts: new Date(d.date).getTime() }))
          .filter((d) => Number.isFinite(d.ts) && d.ts >= now - 86400000)
          .sort((a, b) => a.ts - b.ts)[0];
        if (upcoming) {
          countdownLabel = upcoming.title.slice(0, 28);
          countdownDays = Math.max(0, Math.ceil((upcoming.ts - now) / 86400000));
        }
      }
      const lastMsg = [...(g.msgs || [])].reverse().find((m) => m && m.k === 'm');
      const lastNote = discreet
        ? 'Mode discret activé'
        : lastMsg?.t
          ? String(lastMsg.t).slice(0, 54)
          : lastMsg?.sticker
            ? 'A envoyé un sticker'
            : lastMsg?.audio
              ? 'Message vocal'
              : lastMsg?.img
                ? 'A envoyé une photo'
                : 'Aucune note récente';
      window.DUOVA_SYNC_WIDGET({ code, duoName, streak, countdownLabel, countdownDays, lastNote, discreet });
    } catch {}
  }

  async function handleIncomingState(g, code) {
    if (!g || !code) return;
    if (g.keyRotation && typeof g.keyRotation.nextKey === 'string' && g.keyRotation.nextKey.length >= 24) {
      const nextGen = Number(g.keyRotation.nextGen) || 1;
      const curGen = Number(g.keyGen) || 0;
      const curKey = ctx?.getRoomKey?.(code);
      if (nextGen > curGen && g.keyRotation.nextKey !== curKey && g.keyRotation.by !== ctx?.getMe?.()) {
        const nextKey = g.keyRotation.nextKey;
        ctx.setRoomKey(code, nextKey);
        lsDel(snVerifyKey(code));
        toast(`Clé de session renouvelée (#${nextGen}).`);
      }
    }
    getLoadedMod('watch')?.onState?.();
    syncAndroidWidget(g, code);
  }

  // Proxies lazy-loadés
  async function openStickers(tab) {
    try {
      const mod = await loadFxModule('stickers', '/modules/fx-stickers.js');
      mod.openStickers(tab);
    } catch { toast('Impossible de charger les stickers.'); }
  }
  async function openWatchParty() {
    try {
      const mod = await loadFxModule('watch', '/modules/fx-watch.js');
      mod.openWatchParty();
    } catch { toast('Impossible de charger la Watch Party.'); }
  }
  async function startCall() {
    try {
      const mod = await loadFxModule('calls', '/modules/fx-calls.js');
      mod.startCall();
    } catch { toast('Impossible de charger le module d’appel.'); }
  }

  // Délégation des clics noyau (sécurité / écran discret)
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-fx]');
    if (!el) return;
    const raw = el.dataset.fx || '';
    const colon = raw.indexOf(':');
    const act = colon < 0 ? raw : raw.slice(0, colon);
    const arg = colon < 0 ? '' : raw.slice(colon + 1);
    if (act === 'fx-close') {
      if (el.classList.contains('fx-backdrop') && e.target !== el) return;
      if (secState.open) { secState.open = null; renderOverlay(); }
    } else if (act === 'open-safety') openSafetyNumber();
    else if (act === 'open-rotate') openKeyRotation();
    else if (act === 'sn-verify') markSafetyVerified();
    else if (act === 'sn-cmp') checkPastedSafetyCode(document.getElementById('sn-inp')?.value || '');
    else if (act === 'kr-days') saveRotateSchedule(arg);
    else if (act === 'kr-now') rotateRoomKeyNow();
    else if (act === 'st-preset') setStealthPreset(arg);
    else if (act === 'st-activate') { secState.open = null; renderOverlay(); toggleStealth(true); }
    else if (act === 'st-calc') calcPress(arg);
    else if (act === 'st-tap') {
      stealth.taps++;
      clearTimeout(stealth.tapTimer);
      if (stealth.taps >= 3) { stealth.taps = 0; toggleStealth(false); }
      else stealth.tapTimer = setTimeout(() => { stealth.taps = 0; }, 650);
    }
  });

  window.__DUOVA_FX_HOST__ = {
    esc,
    lsGet,
    lsSet,
    lsDel,
    lsJson,
    toast,
    ensureRoot,
    sendSignal,
    sendCallSignal,
    getCtx: () => ctx,
    openSafetyNumber,
    openKeyRotation,
    openStickers,
  };

  let callSignalChain = Promise.resolve();
  const seenCallSids = new Set();
  const seenCallSidOrder = [];
  function markCallSidSeen(sid) {
    if (!sid) return false;
    if (seenCallSids.has(sid)) return true;
    seenCallSids.add(sid);
    seenCallSidOrder.push(sid);
    if (seenCallSidOrder.length > 256) {
      const oldest = seenCallSidOrder.shift();
      if (oldest) seenCallSids.delete(oldest);
    }
    return false;
  }

  window.DUOVA_FEATS = {
    init(hooks) { ctx = hooks; },
    buildWaveBars,
    decodeWaveform,
    saveResume,
    getResume,
    clearResume,
    openStickers,
    openWatchParty,
    startCall,
    syncAndroidWidget,
    onState: handleIncomingState,
    async onSignal(ev, targetRoom) {
      if (!ev || !targetRoom) return;
      const activeRoom = ctx?.getRoom?.();
      const loadedWatch = getLoadedMod('watch');
      const isWatchForActive = ev.kind === 'watch' && targetRoom === activeRoom;
      const isWatchForDetached = ev.kind === 'watch' && loadedWatch?.getRoom?.() === targetRoom;
      if (targetRoom !== activeRoom && !isWatchForDetached) return;
      const rkey = ctx?.getRoomKey?.(targetRoom);
      if (!rkey || typeof window.decryptSignalPayload !== 'function') return;
      if (ev.kind === 'call') {
        if (ev.sid && markCallSidSeen(ev.sid)) return;
        callSignalChain = callSignalChain
          .then(async () => {
            const data = await window.decryptSignalPayload(ev.env, rkey);
            if (!data) return;
            const mod = await loadFxModule('calls', '/modules/fx-calls.js').catch(() => null);
            await mod?.handleCallSignal?.(data, ev.from);
          })
          .catch(() => {});
        return callSignalChain;
      }
      const data = await window.decryptSignalPayload(ev.env, rkey);
      if (!data) return;
      if ((isWatchForActive || isWatchForDetached) && ev.from !== ctx?.getMe?.()) {
        if (loadedWatch) {
          if (isWatchForDetached || !loadedWatch.getRoom?.() || loadedWatch.getRoom?.() === targetRoom) {
            loadedWatch.applyWpMediaAction(data, ev.from, targetRoom);
          }
        } else if (['load', 'load_media', 'play', 'queue_add', 'queue_sync'].includes(data.action)) {
          const mod = await loadFxModule('watch', '/modules/fx-watch.js').catch(() => null);
          mod?.applyWpMediaAction?.(data, ev.from, targetRoom);
        }
      }
    },
    onRoomLeave() {
      getLoadedMod('calls')?.onRoomLeave?.();
      getLoadedMod('watch')?.onRoomLeave?.();
    },
  };
})();
