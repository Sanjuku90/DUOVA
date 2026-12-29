// DUOVA — Fonctionnalités avancées : forme d'onde vocale, stickers téléchargeables,
// Watch Party synchronisé, appel vocal P2P chiffré, Safety Number, rotation des clés,
// écran discret / caméléon et synchronisation du widget Android.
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

  // ═══════════════════════════════════════════════════════════
  // 1. FORME D'ONDE VOCALE INTERACTIVE + REPRISE DE LECTURE
  // ═══════════════════════════════════════════════════════════
  const wfPeaks = new Map();
  const wfPending = new Set();
  const RESUME_KEY = 'aov_aud_resume';
  const WF_BARS = 24;

  function fallbackPeaks(id) {
    let seed = 0;
    const s = String(id || '');
    for (let i = 0; i < s.length; i++) seed = (seed * 31 + s.charCodeAt(i)) % 997;
    const arr = [];
    for (let i = 0; i < WF_BARS; i++) {
      const v = (seed * (i + 3) + i * 19) % 100;
      arr.push(0.24 + (v / 100) * 0.72);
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
      const h = Math.round(peaks[i] * 92);
      const on = effRatio > 0 && (i + 0.5) / peaks.length <= effRatio ? ' on' : '';
      out += `<span class="wbar${on}" style="height:${Math.max(18, h)}%"></span>`;
    }
    return out;
  }

  // Glisser sur la forme d'onde pour chercher précisément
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
    const r = wave.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1)));
    ctx?.seekAudio?.(id, ratio, true);
  });
  document.addEventListener('pointercancel', () => { scrubWave = null; });

  // ═══════════════════════════════════════════════════════════
  // 2. SIGNALISATION E2EE (APPELS + WATCH PARTY + RÉACTIONS)
  // ═══════════════════════════════════════════════════════════
  async function sendSignal(kind, payload) {
    const room = ctx?.getRoom?.();
    const rkey = room ? ctx?.getRoomKey?.(room) : '';
    if (!room || !rkey || typeof window.encryptSignalPayload !== 'function') return false;
    try {
      const env = await window.encryptSignalPayload(payload, rkey);
      const joinTok = typeof window.deriveJoinToken === 'function' ? await window.deriveJoinToken(rkey) : '';
      const res = await fetch(`/api/rooms/${encodeURIComponent(room)}/signal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(ctx?.authHeaders?.(joinTok) || {}) },
        body: JSON.stringify({ kind, env }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  // ═══════════════════════════════════════════════════════════
  // 3. PACKS DE STICKERS (5 packs demandés + import multi-fichiers)
  // ═══════════════════════════════════════════════════════════
  const STK_PREFIX = 'aov_stk_pack_';
  const STK_CUSTOM_KEY = 'aov_stk_custom';
  const LEGACY_STK_IDS = ['reactions', 'amour', 'soiree', 'kawaii'];
  const CURATED_PACK_FALLBACK = [
    { id: 'meme-pack-1', name: 'Meme Pack 1', desc: 'Mèmes classiques & réactions', sourceUrl: 'https://getstickerpack.com/stickers/meme-pack-1', ready: true, count: 30, animatedCount: 0, bytes: 0, previews: [] },
    { id: 'peppe', name: 'Peppe', desc: 'Pack Peppe expressif', sourceUrl: 'https://getstickerpack.com/stickers/peppe', ready: true, count: 17, animatedCount: 0, bytes: 0, previews: [] },
    { id: 'stickthing-2', name: 'Stickthing 2', desc: 'Stickthing minimalistes', sourceUrl: 'https://getstickerpack.com/stickers/stickthing-2', ready: true, count: 29, animatedCount: 0, bytes: 0, previews: [] },
    { id: 'meme-pack-3', name: 'Meme Pack 3', desc: 'Mèmes populaires', sourceUrl: 'https://getstickerpack.com/stickers/meme-pack-3', ready: true, count: 30, animatedCount: 0, bytes: 0, previews: [] },
    { id: 'kitties-2', name: 'Kitties 2', desc: 'Chats mignons animés', sourceUrl: 'https://getstickerpack.com/stickers/kitties-2', ready: true, count: 30, animatedCount: 29, bytes: 0, previews: [] },
    { id: 'funny-stickers-for-whatsapp-2025', name: 'Funny Stickers 2025', desc: 'Stickers drôles & animés', sourceUrl: 'https://getstickerpack.com/stickers/funny-stickers-for-whatsapp-2025', ready: true, count: 30, animatedCount: 22, bytes: 0, previews: [] },
  ];
  const stkState = {
    open: false,
    tab: 'store',
    catalog: null,
    loading: false,
    downloading: null,
    importing: '',
    importTarget: 'custom',
    activePack: 'meme-pack-1',
  };

  function purgeLegacyStickerPacks() {
    for (const id of LEGACY_STK_IDS) lsDel(STK_PREFIX + id);
  }
  purgeLegacyStickerPacks();

  function getDownloadedPackIds() {
    const ids = [];
    try {
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (!k || !k.startsWith(STK_PREFIX)) continue;
        const id = k.slice(STK_PREFIX.length);
        if (LEGACY_STK_IDS.includes(id)) continue;
        ids.push(id);
      }
    } catch {}
    return ids;
  }

  function getDownloadedPack(id) {
    if (LEGACY_STK_IDS.includes(id)) return null;
    return lsJson(STK_PREFIX + id, null);
  }

  function getCustomStickers() {
    return lsJson(STK_CUSTOM_KEY, []);
  }

  function findPackMeta(id) {
    return (stkState.catalog || CURATED_PACK_FALLBACK).find((p) => p.id === id) || null;
  }

  async function fetchStickerCatalog() {
    stkState.loading = true;
    renderOverlay();
    try {
      const res = await fetch('/api/stickers/packs', { cache: 'no-cache' });
      if (res.ok) {
        const data = await res.json();
        stkState.catalog = Array.isArray(data.packs) && data.packs.length ? data.packs : CURATED_PACK_FALLBACK;
      } else {
        stkState.catalog = CURATED_PACK_FALLBACK;
      }
    } catch {
      stkState.catalog = CURATED_PACK_FALLBACK;
    } finally {
      stkState.loading = false;
      renderOverlay();
    }
  }

  async function downloadStickerPack(id) {
    if (stkState.downloading) return;
    stkState.downloading = id;
    renderOverlay();
    try {
      const res = await fetch(`/api/stickers/packs/${encodeURIComponent(id)}`);
      if (!res.ok) throw new Error('Pack non disponible sur le serveur');
      const pack = await res.json();
      try {
        lsSet(STK_PREFIX + id, JSON.stringify(pack));
      } catch {
        toast('Espace de stockage local saturé.');
        return;
      }
      stkState.activePack = id;
      stkState.tab = 'send';
      toast(`Pack « ${pack.name} » téléchargé !`);
    } catch {
      toast('Importe les images de ce pack depuis GetStickerPack.');
    } finally {
      stkState.downloading = null;
      renderOverlay();
    }
  }

  function removeStickerPack(id) {
    lsDel(STK_PREFIX + id);
    const left = getDownloadedPackIds();
    if (stkState.activePack === id) stkState.activePack = left[0] || 'custom';
    toast('Pack retiré.');
    renderOverlay();
  }

  function convertImageFileToSticker(file) {
    return new Promise((resolve) => {
      if (!file || !String(file.type || '').startsWith('image/')) return resolve(null);
      const fr = new FileReader();
      fr.onerror = () => resolve(null);
      fr.onload = () => {
        const raw = String(fr.result || '');
        if (file.type === 'image/gif' && raw.length <= 210000) {
          return resolve({
            id: 's_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            label: (file.name || 'Sticker').replace(/\.[^.]+$/, '').slice(0, 18),
            dataUrl: raw,
          });
        }
        const img = new Image();
        img.onerror = () => resolve(null);
        img.onload = () => {
          try {
            const max = 256;
            const scale = Math.min(1, max / Math.max(img.width || 1, img.height || 1));
            const w = Math.max(32, Math.round((img.width || 128) * scale));
            const h = Math.max(32, Math.round((img.height || 128) * scale));
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            const g = c.getContext('2d');
            g.clearRect(0, 0, w, h);
            g.drawImage(img, 0, 0, w, h);
            let out = c.toDataURL('image/webp', 0.8);
            if (!out.startsWith('data:image/webp')) out = c.toDataURL('image/png');
            if (out.length > 220000) return resolve(null);
            resolve({
              id: 's_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
              label: (file.name || 'Sticker').replace(/\.[^.]+$/, '').slice(0, 18),
              dataUrl: out,
            });
          } catch {
            resolve(null);
          }
        };
        img.src = raw;
      };
      fr.readAsDataURL(file);
    });
  }

  async function handleCustomStickerFiles(fileList, targetPackId) {
    const files = Array.from(fileList || []).filter((f) => String(f.type || '').startsWith('image/')).slice(0, 40);
    if (!files.length) return toast('Choisis des images (.webp, .png ou .gif).');
    const target = targetPackId || 'custom';
    stkState.importing = target;
    renderOverlay();
    let added = 0;
    let skipped = 0;
    try {
      const converted = [];
      for (const f of files) {
        const item = await convertImageFileToSticker(f);
        if (item) converted.push(item);
        else skipped++;
      }
      if (!converted.length) return toast('Aucune image valide n’a pu être importée.');
      if (target === 'custom') {
        const list = getCustomStickers();
        for (const it of converted) {
          if (list.length >= 60) { skipped++; continue; }
          list.unshift(it);
          added++;
        }
        try {
          lsSet(STK_CUSTOM_KEY, JSON.stringify(list));
        } catch {
          return toast('Espace local saturé — importe moins de stickers à la fois.');
        }
        stkState.activePack = 'custom';
      } else {
        const meta = findPackMeta(target) || { id: target, name: target };
        const existing = getDownloadedPack(target) || { id: target, name: meta.name, stickers: [] };
        const list = Array.isArray(existing.stickers) ? [...existing.stickers] : [];
        for (const it of converted) {
          if (list.length >= 60) { skipped++; continue; }
          list.push(it);
          added++;
        }
        existing.name = meta.name;
        existing.stickers = list;
        existing.count = list.length;
        try {
          lsSet(STK_PREFIX + target, JSON.stringify(existing));
        } catch {
          return toast('Espace local saturé — importe moins de stickers à la fois.');
        }
        stkState.activePack = target;
      }
      stkState.tab = 'send';
      toast(added > 1 ? `${added} stickers ajoutés !` : 'Sticker ajouté !');
      if (skipped > 0 && added > 0) toast(`${skipped} image(s) ignorée(s).`);
    } finally {
      stkState.importing = '';
      renderOverlay();
    }
  }

  function openStickers(tab) {
    purgeLegacyStickerPacks();
    const dl = getDownloadedPackIds();
    const hasCustom = getCustomStickers().length > 0;
    stkState.open = true;
    stkState.tab = tab || (dl.length || hasCustom ? 'send' : 'store');
    if (!dl.includes(stkState.activePack) && stkState.activePack !== 'custom') {
      stkState.activePack = dl[0] || (hasCustom ? 'custom' : 'meme-pack-1');
    }
    if (!stkState.catalog) fetchStickerCatalog();
    renderOverlay();
  }

  // ═══════════════════════════════════════════════════════════
  // 4. WATCH PARTY SYNCHRONISÉ (VIDÉO / AUDIO + RÉACTIONS LIVE)
  // ═══════════════════════════════════════════════════════════
  const wp = {
    open: false,
    minimized: false,
    dockBottom: false,
    landscape: false,
    url: '',
    kind: '', // 'youtube' | 'video' | 'audio'
    mime: '',
    title: '',
    embedId: '',
    blobUrl: '',
    mediaId: '',
    uploading: '',
    uploadPct: 0,
    loadingRemote: false,
    playing: false,
    muted: false,
    volume: 100,
    rate: 1,
    time: 0,
    duration: 0,
    portrait: false,
    aspect: 0,
    reactions: [],
    suppress: false,
    suppressUntil: 0,
    lastSyncAt: 0,
    ytPrevTime: 0,
    pendingYtStart: 0,
    pendingYtPlay: false,
    ytStarted: false,
    ytNeedTap: false,
    ytTapTimer: 0,
    settingsOpen: false,
    hudVisible: true,
    hudTimer: 0,
    seeking: false,
    hall: false,
    hallChatOpen: true,
    hallMoreReacts: false,
    cc: (() => { try { return localStorage.getItem('duova_wp_cc') === '1'; } catch { return false; } })(),
    ambilight: (() => { try { return localStorage.getItem('duova_wp_amb') !== '0'; } catch { return true; } })(),
    ambTimer: 0,
    ambRaf: 0,
    ambRvfc: 0,
    ambLastDraw: 0,
    ambTainted: false,
    ambImgId: '',
    ambYtTimer: 0,
    ambYtFrameIdx: 0,
    ambYtActiveLayer: 'a',
    ambSampleCanvas: null,
    ambColors: null,
    ambResizeObs: null,
    ambPaletteId: '',
    viewers: new Map(), // pid -> ts
    pingTimer: 0,
    tickTimer: 0,
    lastTapAt: 0,
    lastTapSide: '',
  };

  const WP_RATES = [0.75, 1, 1.25, 1.5, 2];
  const WP_ICO = {
    film: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9.5 5 2.5-5 2.5z" fill="currentColor" stroke="none"/></svg>',
    upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4m0 0-4 4m4-4 4 4"/><path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8.5 5.2v13.6L19.2 12z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5" width="3.8" height="14" rx="1.4"/><rect x="13.7" y="5" width="3.8" height="14" rx="1.4"/></svg>',
    rew: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m11 17-5-5 5-5"/><path d="m18 17-5-5 5-5"/></svg>',
    fwd: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 17 5-5-5-5"/><path d="m13 17 5-5-5-5"/></svg>',
    vol: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"/></svg>',
    mute: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="m16 9 5 6m0-6-5 6"/></svg>',
    full: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>',
    rotate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="13" height="9" rx="2"/><path d="M16 5a5 5 0 0 1 5 5v1"/><path d="m18.5 8.5 2.5 2.5 2.5-2.5"/></svg>',
    unrotate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3H5a2 2 0 0 0-2 2v4m12 12h4a2 2 0 0 0 2-2v-4M3 15v4a2 2 0 0 0 2 2h4M21 9V5a2 2 0 0 0-2-2h-4"/><path d="m9 9 6 6m0-6-6 6"/></svg>',
    min: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M6 12h12"/></svg>',
    change: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h12m0 0-3.5-3.5M16 7l-3.5 3.5"/><path d="M20 17H8m0 0 3.5-3.5M8 17l3.5 3.5"/></svg>',
    ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 5h5v5"/><path d="M10 14 19 5"/><path d="M19 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>',
    sync: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 1-15.5 6.3L3 16m0-4a9 9 0 0 1 15.5-6.3L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    pos: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m7 10 5-5 5 5M7 14l5 5 5-5"/></svg>',
    cc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M10.5 10.2a2 2 0 1 0 0 3.6M16.5 10.2a2 2 0 1 0 0 3.6"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
    brand: '<svg viewBox="0 0 512 512" aria-hidden="true"><path d="M389 138A186 186 0 0 0 81 320L48 416L176 312A96 96 0 0 1 322 199Z" fill="#f5f5f7"/><path d="M123 374A186 186 0 0 0 431 192L464 96L336 200A96 96 0 0 1 190 313Z" fill="#f5f5f7"/><rect x="228" y="228" width="56" height="56" transform="rotate(45 256 256)" fill="#d8b878"/></svg>',
    userMini: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8.2" r="4.1"/><path d="M4.5 19.6c0-3.5 3.3-5.8 7.5-5.8s7.5 2.3 7.5 5.8a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5.5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18.5" cy="12" r="1.8"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 14a3 3 0 0 1-3 3H8l-4 3.5V6a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3z"/></svg>',
    chevDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    smile: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5s1.3 2 3.5 2 3.5-2 3.5-2"/><circle cx="9.2" cy="9.8" r="1" fill="currentColor" stroke="none"/><circle cx="14.8" cy="9.8" r="1" fill="currentColor" stroke="none"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/></svg>',
    clapper: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="12" rx="2.6"/><path d="M4 8 6.5 3.5h13L21 8"/><path d="m8 3.5 2 4.5m4-4.5 2 4.5"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    arrowRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>',
    ambilight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="7" width="12" height="10" rx="2"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5 5l1.4 1.4M17.6 17.6 19 19M19 5l-1.4 1.4M6.4 17.6 5 19"/></svg>',
  };

  function fmtWpTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return h > 0
      ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
      : `${m}:${String(r).padStart(2, '0')}`;
  }

  const WP_MAX_FILE_BYTES = 38 * 1024 * 1024;
  const WP_ALLOWED_MIMES = new Set([
    'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp',
    'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/aac',
  ]);

  function clearWpLocalMedia(deleteRemote) {
    if (wp.blobUrl) {
      try { URL.revokeObjectURL(wp.blobUrl); } catch {}
      wp.blobUrl = '';
    }
    if (deleteRemote && wp.mediaId) {
      const code = ctx?.getRoom?.();
      const mid = wp.mediaId;
      wp.mediaId = '';
      if (code) {
        fetch(`/api/rooms/${encodeURIComponent(code)}/watch-media/${encodeURIComponent(mid)}`, {
          method: 'DELETE',
          headers: ctx?.authHeaders?.() || {},
        }).catch(() => {});
      }
    } else {
      wp.mediaId = '';
    }
  }

  function guessWpMime(file) {
    const raw = String(file?.type || '').split(';')[0].trim().toLowerCase();
    if (WP_ALLOWED_MIMES.has(raw)) return raw;
    const nm = String(file?.name || '').toLowerCase();
    if (nm.endsWith('.mov')) return 'video/quicktime';
    if (nm.endsWith('.webm')) return 'video/webm';
    if (nm.endsWith('.mp3')) return 'audio/mpeg';
    if (nm.endsWith('.m4a')) return 'audio/mp4';
    if (nm.endsWith('.wav')) return 'audio/wav';
    if (nm.endsWith('.ogg')) return 'audio/ogg';
    if (nm.endsWith('.aac')) return 'audio/aac';
    return 'video/mp4';
  }

  async function encryptRawMedia(buffer, rkey) {
    const key = await deriveE2eeKey(rkey);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, buffer));
    const out = new Uint8Array(12 + ct.length);
    out.set(iv, 0);
    out.set(ct, 12);
    return out;
  }

  async function decryptRawMedia(buffer, rkey) {
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 28) throw new Error('Flux trop court');
    const key = await deriveE2eeKey(rkey);
    const iv = bytes.subarray(0, 12);
    const ct = bytes.subarray(12);
    return await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  }

  async function uploadWatchPartyFile(file) {
    if (!file) return;
    const code = ctx?.getRoom?.();
    const rkey = code ? ctx?.getRoomKey?.(code) : '';
    if (!code || !rkey || typeof deriveE2eeKey !== 'function') {
      return toast('Rejoins d’abord un salon chiffré.');
    }
    if (file.size > WP_MAX_FILE_BYTES) {
      return toast('Vidéo trop lourde (max 38 Mo). Choisis un clip plus court.');
    }
    const mime = guessWpMime(file);
    const kind = mime.startsWith('audio/') ? 'audio' : 'video';
    clearWpLocalMedia(true);
    const localUrl = URL.createObjectURL(file);
    wp.blobUrl = localUrl;
    wp.url = localUrl;
    wp.kind = kind;
    wp.mime = mime;
    wp.title = String(file.name || (kind === 'audio' ? 'Audio partagé' : 'Vidéo partagée')).replace(/\.[^.]+$/, '').slice(0, 32);
    wp.embedId = '';
    wp.playing = false;
    wp.time = 0;
    wp.duration = 0;
    wp.portrait = false;
    wp.aspect = 0;
    wp.minimized = false;
    wp.uploading = 'Chiffrement…';
    wp.uploadPct = 10;
    renderWatchOverlay();

    try {
      const buf = await file.arrayBuffer();
      const encBytes = await encryptRawMedia(buf, rkey);
      wp.uploading = 'Envoi sécurisé…';
      wp.uploadPct = 18;
      renderWatchStatus();
      const joinTok = typeof deriveJoinToken === 'function' ? await deriveJoinToken(rkey) : '';
      const hdrs = {
        'Content-Type': 'application/octet-stream',
        'X-Duova-Mime': mime,
        ...(ctx?.authHeaders?.(joinTok) || {}),
      };
      const data = await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `/api/rooms/${encodeURIComponent(code)}/watch-media`, true);
        Object.entries(hdrs).forEach(([k, v]) => { if (v) xhr.setRequestHeader(k, String(v)); });
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            wp.uploadPct = Math.min(99, 18 + Math.round((ev.loaded / ev.total) * 80));
            wp.uploading = `Envoi sécurisé · ${wp.uploadPct}%`;
            renderWatchStatus();
          }
        };
        xhr.onload = () => {
          let json = {};
          try { json = JSON.parse(xhr.responseText || '{}'); } catch {}
          if (xhr.status >= 200 && xhr.status < 300 && json?.id) resolve(json);
          else reject(new Error(json?.error || 'Échec de l’envoi vidéo.'));
        };
        xhr.onerror = () => reject(new Error('Connexion interrompue pendant l’envoi.'));
        xhr.send(encBytes);
      });
      wp.mediaId = data.id;
      wp.uploading = '';
      wp.uploadPct = 0;
      await sendSignal('watch', {
        action: 'load_media',
        mediaId: data.id,
        mime,
        kind,
        title: wp.title,
        playing: false,
        time: 0,
      });
      renderWatchStatus();
      toast('Vidéo partagée et chiffrée !');
    } catch (e) {
      wp.uploading = '';
      wp.uploadPct = 0;
      renderWatchStatus();
      toast(e?.message || 'Envoi impossible.');
    }
  }

  async function downloadWatchPartyMedia(msg) {
    const code = ctx?.getRoom?.();
    const rkey = code ? ctx?.getRoomKey?.(code) : '';
    if (!code || !rkey || !msg?.mediaId || typeof deriveE2eeKey !== 'function') return;
    if (wp.mediaId === msg.mediaId && wp.blobUrl) return;
    clearWpLocalMedia(false);
    wp.open = true;
    wp.minimized = false;
    wp.kind = msg.kind === 'audio' ? 'audio' : 'video';
    wp.title = String(msg.title || (wp.kind === 'audio' ? 'Audio partagé' : 'Vidéo partagée')).slice(0, 32);
    wp.embedId = '';
    wp.url = '';
    wp.mediaId = msg.mediaId;
    wp.playing = Boolean(msg.playing);
    wp.time = Number(msg.time) || 0;
    wp.duration = 0;
    wp.portrait = false;
    wp.aspect = 0;
    wp.loadingRemote = true;
    renderWatchOverlay();

    try {
      const joinTok = typeof deriveJoinToken === 'function' ? await deriveJoinToken(rkey) : '';
      const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/watch-media/${encodeURIComponent(msg.mediaId)}`, {
        headers: ctx?.authHeaders?.(joinTok) || {},
      });
      if (!res.ok) throw new Error('Vidéo expirée ou indisponible.');
      const encBuf = await res.arrayBuffer();
      const plainBuf = await decryptRawMedia(encBuf, rkey);
      const mime = WP_ALLOWED_MIMES.has(String(msg.mime || '').toLowerCase()) ? msg.mime : 'video/mp4';
      const url = URL.createObjectURL(new Blob([plainBuf], { type: mime }));
      if (wp.mediaId !== msg.mediaId || !wp.open) {
        URL.revokeObjectURL(url);
        return;
      }
      wp.blobUrl = url;
      wp.url = url;
      wp.mime = mime;
      wp.loadingRemote = false;
      renderWatchOverlay();
    } catch (e) {
      wp.loadingRemote = false;
      wp.mediaId = '';
      renderWatchOverlay();
      toast(e?.message || 'Impossible de charger la vidéo.');
    }
  }

  const YT_EMBED_ORIGIN = 'https://www.youtube-nocookie.com';
  const YT_ID_RE = /^[A-Za-z0-9_-]{6,16}$/;

  function isWpSuppressed() {
    return wp.suppress || Date.now() < (wp.suppressUntil || 0);
  }

  function suppressWp(ms = 650) {
    wp.suppress = true;
    wp.suppressUntil = Math.max(wp.suppressUntil || 0, Date.now() + ms);
    setTimeout(() => {
      if (Date.now() >= (wp.suppressUntil || 0)) wp.suppress = false;
    }, ms + 30);
  }

  function buildYtEmbedUrl(id) {
    const hasOrigin = typeof location !== 'undefined' && /^https?:/i.test(location.origin || '');
    const originParam = hasOrigin ? `&origin=${encodeURIComponent(location.origin)}` : '';
    const ccParam = wp.cc ? '&cc_load_policy=1' : '&cc_load_policy=0';
    return `${YT_EMBED_ORIGIN}/embed/${id}?enablejsapi=1&controls=0&disablekb=1&fs=0&iv_load_policy=3&rel=0&playsinline=1${ccParam}&modestbranding=1&color=white${originParam}`;
  }

  function syncYtCaptions(iframe) {
    if (!iframe) return;
    if (wp.cc) {
      const lang = (typeof navigator !== 'undefined' ? (navigator.language || 'fr') : 'fr').slice(0, 2).toLowerCase();
      postYtCmd(iframe, 'loadModule', ['captions']);
      postYtCmd(iframe, 'loadModule', ['cc']);
      postYtCmd(iframe, 'setOption', ['captions', 'track', { languageCode: lang }]);
      postYtCmd(iframe, 'setOption', ['cc', 'track', { languageCode: lang }]);
    } else {
      postYtCmd(iframe, 'unloadModule', ['captions']);
      postYtCmd(iframe, 'unloadModule', ['cc']);
      postYtCmd(iframe, 'setOption', ['captions', 'track', {}]);
      postYtCmd(iframe, 'setOption', ['cc', 'track', {}]);
    }
  }

  function applyWpVolumeAndRate() {
    const media = document.getElementById('wp-media');
    if (media) {
      media.muted = Boolean(wp.muted);
      media.volume = Math.max(0, Math.min(1, (wp.volume ?? 100) / 100));
      media.playbackRate = wp.rate || 1;
    }
    const iframe = document.getElementById('wp-yt');
    if (iframe) {
      if (wp.muted) postYtCmd(iframe, 'mute', []);
      else {
        postYtCmd(iframe, 'unMute', []);
        postYtCmd(iframe, 'setVolume', [Math.max(0, Math.min(100, Math.round(wp.volume ?? 100)))]);
      }
      postYtCmd(iframe, 'setPlaybackRate', [wp.rate || 1]);
    }
  }

  function getActiveWpViewers() {
    const now = Date.now();
    for (const [pid, ts] of wp.viewers.entries()) {
      if (now - ts > 36000) wp.viewers.delete(pid);
    }
    const members = ctx?.getWatchMembers?.() || [];
    const me = ctx?.getMe?.() || '';
    const map = new Map(members.map((m) => [m.id, m]));
    const out = [];
    const myInfo = map.get(me) || { id: me, name: ctx?.getMyName?.() || 'Toi', color: '#7c3aed', img: '', online: true };
    if (wp.open) out.push({ ...myInfo, isMe: true });
    for (const pid of wp.viewers.keys()) {
      if (pid === me) continue;
      const m = map.get(pid);
      out.push(m ? { ...m, isMe: false } : { id: pid, name: 'Ami', color: '#d8b878', img: '', online: true, isMe: false });
    }
    return out;
  }

  function renderWpViewers() {
    const viewers = getActiveWpViewers();
    const count = Math.max(1, viewers.length);
    const hallCount = document.getElementById('wp-hall-count');
    if (hallCount) hallCount.textContent = String(count);
    const hallAvs = document.getElementById('wp-hall-avs');
    if (hallAvs) {
      hallAvs.innerHTML = viewers.slice(0, 3).map((v) => {
        const ini = esc([...(String(v.name || '?').trim() || '?')][0].toUpperCase());
        const style = `background:${esc(v.color || '#3f3f46')}`;
        return v.img
          ? `<span class="wp-hall-av" title="${esc(v.name)}" style="${style}"><img src="${esc(v.img)}" alt=""></span>`
          : `<span class="wp-hall-av" title="${esc(v.name)}" style="${style}">${ini}</span>`;
      }).join('');
    }
    const wrap = document.getElementById('wp-viewers');
    if (!wrap) return;
    const avHtml = viewers.slice(0, 4).map((v) => {
      const ini = esc([...(String(v.name || '?').trim() || '?')][0].toUpperCase());
      const style = `background:${esc(v.color || '#7c3aed')}`;
      return v.img
        ? `<span class="wp-av" title="${esc(v.name)}" style="${style}"><img src="${esc(v.img)}" alt=""></span>`
        : `<span class="wp-av" title="${esc(v.name)}" style="${style}">${ini}</span>`;
    }).join('');
    const extra = viewers.length > 4 ? `<span class="wp-av wp-av-more">+${viewers.length - 4}</span>` : '';
    const lbl = count === 1 ? '1 personne regarde' : `${count} personnes regardent`;
    wrap.innerHTML = `<span class="wp-av-stack">${avHtml}${extra}</span><span class="wp-vcount">${lbl}</span>`;
  }

  function fmtWpMsgTime(ts) {
    if (!ts) return '';
    try {
      const d = new Date(ts);
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    } catch { return ''; }
  }

  function renderWpHallChat() {
    const listEl = document.getElementById('wp-hall-msgs');
    const msgs = ctx?.getWatchMessages?.() || [];
    const cntEl = document.getElementById('wp-hall-msgcount');
    if (cntEl) cntEl.textContent = msgs.length > 0 ? String(msgs.length) : '';
    if (!listEl) return;
    const sig = msgs.length
      ? msgs.map((m) => `${m.id}|${m.ts}|${m.mediaKind}|${m.sticker ? m.sticker.length : 0}|${m.text}`).join('§')
      : '__empty__';
    if (listEl.dataset.sig === sig) return;
    const liveStks = new Map();
    listEl.querySelectorAll('img.wp-hmsg-stk[data-stk-id]').forEach((el) => {
      if (el.complete && el.naturalWidth > 0) liveStks.set(el.dataset.stkId, el);
    });
    const nearBottom = (listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight) < 84 || !listEl.dataset.seeded;
    if (!msgs.length) {
      listEl.innerHTML = `<div class="wp-hall-empty"><span class="wp-hall-empty-ico">${WP_ICO.chat}</span><b>Le salon est calme</b><span>Envoie le premier message pour lancer la discussion.</span></div>`;
    } else {
      listEl.innerHTML = msgs.map((m) => {
        const ini = esc([...(String(m.name || '?').trim() || '?')][0].toUpperCase());
        const avStyle = `background:${esc(m.color || '#3f3f46')}`;
        const avHtml = m.img
          ? `<span class="wp-hmsg-av" style="${avStyle}"><img src="${esc(m.img)}" alt=""></span>`
          : `<span class="wp-hmsg-av" style="${avStyle}">${ini}</span>`;
        let bodyHtml = '';
        if (m.mediaKind === 'sticker' && m.sticker) {
          bodyHtml = `<img class="wp-hmsg-stk" data-stk-id="${esc(m.id)}" src="${esc(m.sticker)}" alt="${esc(m.text || 'Sticker')}" width="64" height="64" decoding="sync" draggable="false">`;
        } else if (m.mediaKind === 'img') {
          bodyHtml = `<span class="wp-hmsg-txt">${m.text ? esc(m.text) : '📷 Photo'}</span>`;
        } else if (m.mediaKind === 'video') {
          bodyHtml = `<span class="wp-hmsg-txt">${m.text ? esc(m.text) : '🎬 Vidéo'}</span>`;
        } else if (m.mediaKind === 'audio') {
          bodyHtml = `<span class="wp-hmsg-txt">🎤 Message vocal</span>`;
        } else {
          bodyHtml = `<span class="wp-hmsg-txt">${esc(m.text)}</span>`;
        }
        return `<div class="wp-hmsg">${avHtml}<div class="wp-hmsg-b"><div class="wp-hmsg-meta"><b style="color:${esc(m.color || '#f5f5f7')}">${esc(m.name)}</b><span>${fmtWpMsgTime(m.ts)}</span></div>${bodyHtml}</div></div>`;
      }).join('');
      if (liveStks.size) {
        listEl.querySelectorAll('img.wp-hmsg-stk[data-stk-id]').forEach((el) => {
          const prev = liveStks.get(el.dataset.stkId);
          if (prev && prev.getAttribute('src') === el.getAttribute('src')) el.replaceWith(prev);
        });
      }
    }
    listEl.dataset.sig = sig;
    listEl.dataset.seeded = '1';
    if (nearBottom) {
      const stickToBottom = () => { listEl.scrollTop = listEl.scrollHeight; };
      requestAnimationFrame(stickToBottom);
      listEl.querySelectorAll('img.wp-hmsg-stk').forEach((img) => {
        if (!img.complete) img.addEventListener('load', stickToBottom, { once: true });
      });
    }
  }

  function buildWpSettingsPopHtml() {
    const effVol = wp.muted ? 0 : Math.round(wp.volume ?? 100);
    const ccItem = wp.kind === 'youtube'
      ? `<button type="button" id="wp-cc-btn" class="wp-pop-chip${wp.cc ? ' is-active' : ''}" data-fx="wp-cc" aria-pressed="${wp.cc ? 'true' : 'false'}" title="Sous-titres individuels">${WP_ICO.cc}<span>CC</span></button>`
      : '';
    const ytExtItem = wp.kind === 'youtube' && wp.embedId
      ? `<a id="wp-yt-ext" class="wp-pop-chip" href="https://www.youtube.com/watch?v=${esc(wp.embedId)}" target="_blank" rel="noopener noreferrer" title="Ouvrir sur YouTube">${WP_ICO.ext}<span>YouTube</span></a>`
      : '';
    const posItem = wp.hall
      ? `<button type="button" class="wp-pop-chip" data-fx="wp-close" title="Fermer la Watch Party">${WP_ICO.close}<span>Fermer</span></button>`
      : `<button type="button" class="wp-pop-chip" data-fx="wp-pos" title="${wp.dockBottom ? 'Placer en haut' : 'Placer en bas'}">${WP_ICO.pos}<span>${wp.dockBottom ? 'Haut' : 'Bas'}</span></button>`;
    const ambItem = `<button type="button" id="wp-amb-btn" class="wp-pop-chip${wp.ambilight ? ' is-active' : ''}" data-fx="wp-amb" aria-pressed="${wp.ambilight ? 'true' : 'false'}" title="Rétroéclairage immersif">${WP_ICO.ambilight}<span>Ambilight</span></button>`;
    return `<div class="wp-pop" id="wp-pop">
      <div class="wp-pop-vol">
        ${WP_ICO.vol}
        <input id="wp-vol" class="wp-seek wp-vol-range" type="range" min="0" max="100" step="1" value="${effVol}" style="--wp-pct:${effVol}%" aria-label="Volume">
        <b id="wp-vol-lbl">${effVol}%</b>
      </div>
      <div class="wp-rate-row" role="group" aria-label="Vitesse">
        ${WP_RATES.map((r) => `<button type="button" class="wp-rate-chip${r === wp.rate ? ' on' : ''}" data-fx="wp-setrate:${r}">${r}×</button>`).join('')}
      </div>
      <div class="wp-pop-grid">
        ${ambItem}
        ${ccItem}
        <button type="button" class="wp-pop-chip" data-fx="wp-sync-req" title="Synchroniser">${WP_ICO.sync}<span>Sync</span></button>
        <button type="button" class="wp-pop-chip" data-fx="wp-change" title="Changer de vidéo">${WP_ICO.change}<span>Changer</span></button>
        ${posItem}
        ${ytExtItem}
      </div>
    </div>`;
  }

  function bindWpVolSlider() {
    const volInp = document.getElementById('wp-vol');
    if (!volInp) return;
    volInp.oninput = () => {
      const v = Math.max(0, Math.min(100, Math.round(Number(volInp.value) || 0)));
      wp.volume = v;
      wp.muted = v === 0;
      applyWpVolumeAndRate();
      renderWatchStatus();
    };
  }

  function syncWpSettingsPop() {
    const existing = document.getElementById('wp-pop');
    const deck = document.querySelector('#duova-wp-box .wp-deck');
    document.querySelectorAll('#duova-wp-box [data-fx="wp-settings"]').forEach((el) => {
      el.classList.toggle('is-on', Boolean(wp.settingsOpen));
    });
    if (!wp.settingsOpen) {
      existing?.remove();
      return;
    }
    if (!deck) return;
    if (existing) existing.remove();
    deck.insertAdjacentHTML('beforeend', buildWpSettingsPopHtml());
    bindWpVolSlider();
  }

  async function submitWpHallChat() {
    const inp = document.getElementById('wp-hall-inp');
    const txt = String(inp?.value || '').trim();
    if (!txt) return;
    if (inp) inp.value = '';
    const ok = await ctx?.sendWatchChat?.(txt);
    if (!ok && inp && !inp.value) {
      inp.value = txt;
      toast('Message non envoyé.');
    }
    renderWpHallChat();
  }

  function getWpAmbilightEl({ create = false } = {}) {
    let amb = document.getElementById('wp-ambilight');
    if (!amb && create && document.body) {
      amb = document.createElement('div');
      amb.id = 'wp-ambilight';
      amb.className = 'wp-ambilight-host';
      amb.setAttribute('aria-hidden', 'true');
      amb.innerHTML = `<div class="wp-amb-base"></div><div class="wp-amb-core" id="wp-amb-core"><div class="wp-amb-layer wp-amb-glow"></div><img class="wp-amb-layer wp-amb-img" id="wp-amb-img-a" alt="" decoding="async"><img class="wp-amb-layer wp-amb-img" id="wp-amb-img-b" alt="" decoding="async"><canvas class="wp-amb-layer wp-amb-canvas" id="wp-amb-canvas" width="32" height="18"></canvas></div>`;
      const box = document.getElementById('duova-wp-box');
      if (box && box.parentNode) box.parentNode.insertBefore(amb, box);
      else document.body.appendChild(amb);
    }
    return amb;
  }

  function removeWpAmbilightEl() {
    stopWpAmbilightLoop();
    if (wp.ambResizeObs) {
      try { wp.ambResizeObs.disconnect(); } catch {}
      wp.ambResizeObs = null;
    }
    document.getElementById('wp-ambilight')?.remove();
  }

  function stopWpAmbilightLoop() {
    if (wp.ambRaf) {
      cancelAnimationFrame(wp.ambRaf);
      wp.ambRaf = 0;
    }
    if (wp.ambRvfc) {
      const media = document.getElementById('wp-media');
      try { media?.cancelVideoFrameCallback?.(wp.ambRvfc); } catch {}
      wp.ambRvfc = 0;
    }
    if (wp.ambTimer) {
      clearInterval(wp.ambTimer);
      wp.ambTimer = 0;
    }
    if (wp.ambYtTimer) {
      clearInterval(wp.ambYtTimer);
      wp.ambYtTimer = 0;
    }
  }

  function boostAmbRgb(r, g, b) {
    const avg = (r + g + b) / 3;
    const sat = 1.65;
    let br = avg + (r - avg) * sat;
    let bg = avg + (g - avg) * sat;
    let bb = avg + (b - avg) * sat;
    const maxC = Math.max(br, bg, bb, 1);
    const minBright = 92;
    if (maxC < minBright) {
      const lift = maxC > 18 ? (minBright / maxC) : 1;
      br *= lift; bg *= lift; bb *= lift;
    }
    return [
      Math.max(12, Math.min(255, Math.round(br))),
      Math.max(12, Math.min(255, Math.round(bg))),
      Math.max(12, Math.min(255, Math.round(bb))),
    ];
  }

  function extractAmbQuadrants(sourceEl) {
    if (!wp.ambSampleCanvas) {
      const c = document.createElement('canvas');
      c.width = 16;
      c.height = 9;
      wp.ambSampleCanvas = c;
    }
    const sc = wp.ambSampleCanvas;
    const sg = sc.getContext('2d', { alpha: false, willReadFrequently: true });
    if (!sg) return null;
    sg.drawImage(sourceEl, 0, 0, 16, 9);
    const data = sg.getImageData(0, 0, 16, 9).data;
    const zones = [[0, 0, 8, 5], [8, 0, 16, 5], [0, 4, 8, 9], [8, 4, 16, 9]];
    return zones.map(([x0, y0, x1, y1]) => {
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * 16 + x) * 4;
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          n++;
        }
      }
      return n ? boostAmbRgb(r / n, g / n, b / n) : [216, 184, 120];
    });
  }

  function applyAmbColors(quads, instant = false) {
    const amb = getWpAmbilightEl();
    if (!amb || !quads || quads.length !== 4) return;
    if (!wp.ambColors || instant) {
      wp.ambColors = quads.map((q) => [...q]);
    } else {
      const k = 0.34;
      for (let z = 0; z < 4; z++) {
        for (let c = 0; c < 3; c++) {
          wp.ambColors[z][c] = Math.round(wp.ambColors[z][c] + (quads[z][c] - wp.ambColors[z][c]) * k);
        }
      }
    }
    const [tl, tr, bl, br] = wp.ambColors;
    amb.style.setProperty('--amb-tl', `rgb(${tl[0]},${tl[1]},${tl[2]})`);
    amb.style.setProperty('--amb-tr', `rgb(${tr[0]},${tr[1]},${tr[2]})`);
    amb.style.setProperty('--amb-bl', `rgb(${bl[0]},${bl[1]},${bl[2]})`);
    amb.style.setProperty('--amb-br', `rgb(${br[0]},${br[1]},${br[2]})`);
  }

  function sampleYtPalette(embedId) {
    if (!embedId || wp.ambPaletteId === embedId) return;
    wp.ambPaletteId = embedId;
    const probe = new Image();
    probe.crossOrigin = 'anonymous';
    probe.decoding = 'async';
    probe.onload = () => {
      if (wp.embedId !== embedId || wp.kind !== 'youtube') return;
      try {
        const quads = extractAmbQuadrants(probe);
        if (quads) applyAmbColors(quads, true);
      } catch {
        // Silently rely on blurred thumbnail layers if CORS palette sampling is unavailable
      }
    };
    probe.src = `https://i.ytimg.com/vi/${encodeURIComponent(embedId)}/hqdefault.jpg`;
  }

  function showYtAmbFrame(embedId, frameIdx) {
    const names = ['hqdefault.jpg', 'hq1.jpg', 'hq2.jpg', 'hq3.jpg'];
    const name = names[Math.abs(frameIdx) % names.length];
    const nextSrc = `https://i.ytimg.com/vi/${encodeURIComponent(embedId)}/${name}`;
    const imgA = document.getElementById('wp-amb-img-a');
    const imgB = document.getElementById('wp-amb-img-b');
    if (!imgA || !imgB) return;
    const curLayer = wp.ambYtActiveLayer === 'b' ? imgB : imgA;
    const nextLayer = wp.ambYtActiveLayer === 'b' ? imgA : imgB;
    if (curLayer.getAttribute('src') === nextSrc && curLayer.classList.contains('is-ready')) return;
    nextLayer.onload = () => {
      if (wp.embedId !== embedId || wp.kind !== 'youtube') return;
      nextLayer.classList.add('is-ready');
      curLayer.classList.remove('is-ready');
      wp.ambYtActiveLayer = nextLayer === imgB ? 'b' : 'a';
    };
    nextLayer.onerror = () => {
      if (name !== 'hqdefault.jpg') showYtAmbFrame(embedId, 0);
    };
    nextLayer.src = nextSrc;
  }

  function syncWpAmbilightRect() {
    const box = document.getElementById('duova-wp-box');
    const amb = getWpAmbilightEl();
    const core = document.getElementById('wp-amb-core');
    if (!box || !amb || !core) return;
    if (wp.landscape) {
      core.style.removeProperty('left');
      core.style.removeProperty('top');
      core.style.removeProperty('width');
      core.style.removeProperty('height');
      return;
    }
    const target = wp.hall ? (box.querySelector('.wp-stage') || box) : box;
    const r = target.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    core.style.left = `${Math.round(r.left)}px`;
    core.style.top = `${Math.round(r.top)}px`;
    core.style.width = `${Math.round(r.width)}px`;
    core.style.height = `${Math.round(r.height)}px`;
  }

  function observeWpAmbilightTargets() {
    if (typeof ResizeObserver === 'undefined') return;
    const box = document.getElementById('duova-wp-box');
    if (!box) return;
    if (wp.ambResizeObs) {
      try { wp.ambResizeObs.disconnect(); } catch {}
    }
    wp.ambResizeObs = new ResizeObserver(() => {
      if (wp.open && wp.ambilight && !wp.minimized) syncWpAmbilightRect();
    });
    wp.ambResizeObs.observe(box);
    const stage = box.querySelector('.wp-stage');
    if (stage) wp.ambResizeObs.observe(stage);
  }

  function drawWpAmbilightFrame() {
    if (!wp.open || !wp.ambilight || wp.minimized || wp.kind !== 'video') return false;
    const media = document.getElementById('wp-media');
    const canvas = document.getElementById('wp-amb-canvas');
    if (!media || !canvas || media.readyState < 2 || !(media.videoWidth > 0 && media.videoHeight > 0)) return false;
    const g = canvas.getContext('2d', { alpha: false, willReadFrequently: false });
    if (g) {
      try {
        g.drawImage(media, 0, 0, canvas.width, canvas.height);
        canvas.classList.add('is-ready');
      } catch {
        canvas.classList.remove('is-ready');
      }
    }
    if (!wp.ambTainted) {
      try {
        const quads = extractAmbQuadrants(media);
        if (quads) {
          applyAmbColors(quads, false);
          getWpAmbilightEl()?.classList.add('has-live-colors');
        }
      } catch {
        wp.ambTainted = true;
        getWpAmbilightEl()?.classList.remove('has-live-colors');
      }
    }
    return true;
  }

  function isWpVideoActuallyPlaying() {
    const media = document.getElementById('wp-media');
    if (media && wp.kind === 'video') return Boolean(!media.paused && !media.ended && media.readyState >= 2);
    return Boolean(wp.playing);
  }

  function tickWpAmbilight(now) {
    wp.ambRaf = 0;
    if (!wp.open || !wp.ambilight || wp.minimized || wp.kind !== 'video' || !isWpVideoActuallyPlaying()) return;
    if (now - wp.ambLastDraw >= 85) {
      wp.ambLastDraw = now;
      drawWpAmbilightFrame();
    }
    wp.ambRaf = requestAnimationFrame(tickWpAmbilight);
  }

  function scheduleWpAmbVideoLoop() {
    if (wp.ambRaf || wp.ambRvfc) return;
    const media = document.getElementById('wp-media');
    if (media && typeof media.requestVideoFrameCallback === 'function') {
      const onFrame = (now) => {
        wp.ambRvfc = 0;
        if (!wp.open || !wp.ambilight || wp.minimized || wp.kind !== 'video' || !isWpVideoActuallyPlaying()) return;
        if (now - wp.ambLastDraw >= 75) {
          wp.ambLastDraw = now;
          drawWpAmbilightFrame();
        }
        wp.ambRvfc = media.requestVideoFrameCallback(onFrame);
      };
      wp.ambRvfc = media.requestVideoFrameCallback(onFrame);
    }
    wp.ambLastDraw = 0;
    wp.ambRaf = requestAnimationFrame(tickWpAmbilight);
  }

  function updateWpAmbilight({ drawNow = false } = {}) {
    const box = document.getElementById('duova-wp-box');
    if (!box || !wp.open) {
      removeWpAmbilightEl();
      return;
    }
    const active = Boolean(wp.open && wp.ambilight && wp.url && !wp.minimized && !wp.loadingRemote);
    const isYt = active && wp.kind === 'youtube' && Boolean(wp.embedId);
    const isVid = active && wp.kind === 'video';
    const isAud = active && wp.kind === 'audio';
    const isPlayingNow = Boolean(active && !wp.ytNeedTap && (isVid ? isWpVideoActuallyPlaying() : wp.playing));

    const amb = getWpAmbilightEl({ create: true });
    if (amb && box.parentNode && amb.nextElementSibling !== box) {
      box.parentNode.insertBefore(amb, box);
    }

    box.classList.toggle('is-ambilight', active);
    box.classList.toggle('is-amb-video', isVid);
    box.classList.toggle('is-amb-yt', isYt);
    box.classList.toggle('is-amb-audio', isAud);

    if (amb) {
      amb.classList.toggle('is-active', active);
      amb.classList.toggle('is-hall', Boolean(wp.hall && !wp.landscape));
      amb.classList.toggle('is-landscape', Boolean(wp.landscape));
      amb.classList.toggle('is-playing', isPlayingNow);
      amb.classList.toggle('is-yt', isYt);
      amb.classList.toggle('is-video', isVid);
      amb.classList.toggle('is-audio', isAud);
      amb.classList.toggle('is-tainted', isVid && wp.ambTainted);
    }

    document.querySelectorAll('#duova-wp-box [data-fx="wp-amb"]').forEach((el) => {
      el.classList.toggle('is-active', Boolean(wp.ambilight));
      el.classList.toggle('is-on', Boolean(wp.ambilight));
      el.setAttribute('aria-pressed', wp.ambilight ? 'true' : 'false');
    });

    const imgA = document.getElementById('wp-amb-img-a');
    const imgB = document.getElementById('wp-amb-img-b');
    if (isYt) {
      if (wp.ambImgId !== wp.embedId) {
        wp.ambImgId = wp.embedId;
        wp.ambYtFrameIdx = 0;
        wp.ambColors = null;
        amb?.classList.remove('has-live-colors');
        showYtAmbFrame(wp.embedId, 0);
        sampleYtPalette(wp.embedId);
      } else if (imgA && imgB && !imgA.classList.contains('is-ready') && !imgB.classList.contains('is-ready')) {
        showYtAmbFrame(wp.embedId, wp.ambYtFrameIdx);
      }
      if (isPlayingNow) {
        if (!wp.ambYtTimer) {
          wp.ambYtTimer = setInterval(() => {
            if (!wp.open || !wp.ambilight || wp.minimized || wp.kind !== 'youtube' || !wp.playing || wp.ytNeedTap || !wp.embedId) return;
            const prog = wp.duration > 0 ? Math.max(0, Math.min(0.99, wp.time / wp.duration)) : -1;
            if (prog >= 0) {
              const target = prog < 0.2 ? 0 : prog < 0.45 ? 1 : prog < 0.72 ? 2 : 3;
              wp.ambYtFrameIdx = target === wp.ambYtFrameIdx ? (target + 1) % 4 : target;
            } else {
              wp.ambYtFrameIdx = (wp.ambYtFrameIdx + 1) % 4;
            }
            showYtAmbFrame(wp.embedId, wp.ambYtFrameIdx);
          }, 4200);
        }
      } else if (wp.ambYtTimer) {
        clearInterval(wp.ambYtTimer);
        wp.ambYtTimer = 0;
      }
    } else {
      if (wp.ambYtTimer) {
        clearInterval(wp.ambYtTimer);
        wp.ambYtTimer = 0;
      }
      wp.ambImgId = '';
      wp.ambPaletteId = '';
      imgA?.classList.remove('is-ready');
      imgB?.classList.remove('is-ready');
      if (imgA?.getAttribute('src')) imgA.removeAttribute('src');
      if (imgB?.getAttribute('src')) imgB.removeAttribute('src');
    }

    const canvas = document.getElementById('wp-amb-canvas');
    if (!isVid && canvas) {
      canvas.classList.remove('is-ready');
      amb?.classList.remove('has-live-colors');
    }

    if (active) {
      syncWpAmbilightRect();
      requestAnimationFrame(syncWpAmbilightRect);
    }

    if (isVid) {
      if (drawNow) drawWpAmbilightFrame();
      if (isPlayingNow) {
        scheduleWpAmbVideoLoop();
      } else {
        if (wp.ambRaf) { cancelAnimationFrame(wp.ambRaf); wp.ambRaf = 0; }
        if (wp.ambRvfc) {
          const media = document.getElementById('wp-media');
          try { media?.cancelVideoFrameCallback?.(wp.ambRvfc); } catch {}
          wp.ambRvfc = 0;
        }
      }
    } else {
      if (wp.ambRaf) { cancelAnimationFrame(wp.ambRaf); wp.ambRaf = 0; }
      if (wp.ambRvfc) {
        const media = document.getElementById('wp-media');
        try { media?.cancelVideoFrameCallback?.(wp.ambRvfc); } catch {}
        wp.ambRvfc = 0;
      }
    }
  }

  function stopWpTimers() {
    if (wp.pingTimer) { clearInterval(wp.pingTimer); wp.pingTimer = 0; }
    if (wp.tickTimer) { clearInterval(wp.tickTimer); wp.tickTimer = 0; }
    if (wp.hudTimer) { clearTimeout(wp.hudTimer); wp.hudTimer = 0; }
    if (wp.ytTapTimer) { clearTimeout(wp.ytTapTimer); wp.ytTapTimer = 0; }
    stopWpAmbilightLoop();
  }

  function sendWpPing() {
    if (!wp.open || !ctx?.getRoom?.()) return;
    const media = document.getElementById('wp-media');
    const t = media ? media.currentTime : wp.time;
    const payload = { action: 'ping', viewing: true, playing: Boolean(wp.playing), time: t || 0 };
    if (wp.mediaId) {
      payload.mediaId = wp.mediaId;
      payload.kind = wp.kind;
      payload.mime = wp.mime || undefined;
      payload.title = wp.title || undefined;
    } else if (wp.url) {
      payload.url = wp.url;
      payload.title = wp.title || undefined;
    }
    sendSignal('watch', payload);
  }

  function ensureWpTimers() {
    if (!wp.open) { stopWpTimers(); return; }
    if (!wp.pingTimer) {
      wp.pingTimer = setInterval(() => {
        if (!wp.open) { stopWpTimers(); return; }
        sendWpPing();
        renderWpViewers();
      }, 12000);
    }
    if (!wp.tickTimer) {
      wp.tickTimer = setInterval(() => {
        if (!wp.open || !wp.playing || wp.kind !== 'youtube' || !wp.ytStarted || wp.ytNeedTap || wp.seeking) return;
        wp.time = wp.duration > 0 ? Math.min(wp.duration, (wp.time || 0) + 0.25 * (wp.rate || 1)) : (wp.time || 0) + 0.25 * (wp.rate || 1);
        renderWatchStatus();
      }, 250);
    }
  }

  function kickWpHud(autoHide = true) {
    wp.hudVisible = true;
    const box = document.getElementById('duova-wp-box');
    box?.classList.remove('is-hud-hidden');
    if (wp.hudTimer) { clearTimeout(wp.hudTimer); wp.hudTimer = 0; }
    if (autoHide && wp.landscape && wp.playing && !wp.settingsOpen && !wp.seeking) {
      wp.hudTimer = setTimeout(() => {
        if (wp.landscape && wp.playing && !wp.settingsOpen && !wp.seeking) {
          wp.hudVisible = false;
          document.getElementById('duova-wp-box')?.classList.add('is-hud-hidden');
        }
      }, 3400);
    }
  }

  function showWpSeekRipple(side, label) {
    const layer = document.querySelector('#duova-wp-box .wp-react-layer');
    if (!layer) return;
    const el = document.createElement('div');
    el.className = `wp-ripple ${side === 'left' ? 'is-left' : 'is-right'}`;
    el.textContent = label;
    layer.appendChild(el);
    setTimeout(() => el.remove(), 580);
  }

  function clearYtTapTimer() {
    if (wp.ytTapTimer) { clearTimeout(wp.ytTapTimer); wp.ytTapTimer = 0; }
  }

  function armYtFirstTapCheck() {
    if (wp.kind !== 'youtube' || wp.ytStarted) return;
    clearYtTapTimer();
    wp.ytTapTimer = setTimeout(() => {
      if (wp.open && wp.kind === 'youtube' && !wp.ytStarted && wp.playing) {
        wp.ytNeedTap = true;
        wp.playing = false;
        updateWpShieldState();
        renderWatchStatus();
      }
    }, 1800);
  }

  function updateWpShieldState() {
    const shield = document.getElementById('wp-shield');
    if (shield) {
      shield.classList.toggle('is-paused', !wp.playing && !wp.ytNeedTap);
      shield.classList.toggle('is-passthrough', Boolean(wp.ytNeedTap));
    }
    const stage = document.querySelector('#duova-wp-box .wp-stage');
    if (stage) {
      stage.classList.toggle('is-paused', !wp.playing);
      stage.classList.toggle('is-passthrough', Boolean(wp.ytNeedTap));
    }
  }

  function postYtCmd(iframe, func, args = []) {
    if (!iframe?.contentWindow) return;
    try {
      iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args }), YT_EMBED_ORIGIN);
    } catch {}
  }

  function subscribeYtIframe(iframe) {
    if (!iframe?.contentWindow) return;
    try {
      iframe.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'wp-yt', channel: 'widget' }), YT_EMBED_ORIGIN);
      postYtCmd(iframe, 'addEventListener', ['onStateChange']);
    } catch {}
  }

  function syncWpTitleMarquee() {
    requestAnimationFrame(() => {
      const meta = document.querySelector('#duova-wp-box .wp-hall-vmeta');
      const track = meta?.querySelector('.wp-now-track');
      const titleEl = document.getElementById('wp-hall-vtitle');
      if (!meta || !track || !titleEl) return;
      meta.classList.toggle('is-playing', Boolean(wp.playing && !wp.ytNeedTap));
      const overflow = Math.max(0, titleEl.scrollWidth - track.clientWidth);
      if (overflow > 8) {
        const dist = overflow + 18;
        const dur = Math.max(6, Math.min(18, Math.round(dist / 22)));
        titleEl.style.setProperty('--wp-dx', `-${dist}px`);
        titleEl.style.setProperty('--wp-tdur', `${dur}s`);
        meta.classList.add('is-marquee');
      } else {
        titleEl.style.removeProperty('--wp-dx');
        titleEl.style.removeProperty('--wp-tdur');
        meta.classList.remove('is-marquee');
      }
    });
  }

  function applyWpStageAspect(media) {
    const box = document.getElementById('duova-wp-box');
    const stage = box?.querySelector('.wp-stage');
    if (media && media.videoWidth > 0 && media.videoHeight > 0) {
      const ratio = media.videoWidth / media.videoHeight;
      wp.portrait = ratio < 0.88;
      wp.aspect = Math.max(0.48, Math.min(2.2, ratio));
    }
    const isPortrait = Boolean(wp.portrait && wp.kind !== 'audio');
    const ar = wp.aspect > 0 ? wp.aspect : (isPortrait ? 9 / 16 : 16 / 9);
    if (stage) {
      stage.classList.toggle('is-portrait', isPortrait);
      stage.style.setProperty('--wp-ar', ar.toFixed(4));
    }
    box?.classList.toggle('is-portrait-stage', isPortrait);
    requestAnimationFrame(syncWpAmbilightRect);
  }

  function updateWpHeaderMeta() {
    const stageTitle = wp.title || (wp.kind === 'youtube' ? 'YouTube' : wp.kind === 'audio' ? 'Audio' : wp.kind === 'video' ? 'Vidéo' : 'Watch Party');
    const titleEl = document.getElementById('wp-title');
    if (titleEl) titleEl.textContent = wp.url ? stageTitle : 'Watch Party';
    const hallTitleEl = document.getElementById('wp-hall-vtitle');
    if (hallTitleEl) hallTitleEl.textContent = wp.url ? stageTitle : '';
    const hallMetaEl = document.querySelector('#duova-wp-box .wp-hall-vmeta');
    if (hallMetaEl) hallMetaEl.hidden = !wp.url;
    const extEl = document.getElementById('wp-yt-ext');
    if (extEl && wp.kind === 'youtube' && wp.embedId) {
      extEl.href = `https://www.youtube.com/watch?v=${encodeURIComponent(wp.embedId)}`;
    }
    syncWpTitleMarquee();
    updateWpAmbilight();
  }

  window.addEventListener('resize', () => {
    if (wp.open && wp.ambilight && !wp.minimized) syncWpAmbilightRect();
  });
  window.addEventListener('orientationchange', () => {
    if (wp.open && wp.ambilight && !wp.minimized) {
      setTimeout(syncWpAmbilightRect, 120);
      setTimeout(syncWpAmbilightRect, 320);
    }
  });

  window.addEventListener('message', (ev) => {
    if (!wp.open || wp.kind !== 'youtube') return;
    if (ev.origin !== YT_EMBED_ORIGIN && ev.origin !== 'https://www.youtube.com') return;
    let data = ev.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch { return; }
    }
    if (!data || typeof data !== 'object') return;
    const iframe = document.getElementById('wp-yt');
    if (!iframe) return;

    if (data.event === 'onReady' || (data.event === 'initialDelivery' && wp.pendingYtStart > 0)) {
      applyWpVolumeAndRate();
      syncYtCaptions(iframe);
      if (wp.pendingYtStart > 0) {
        const startAt = wp.pendingYtStart;
        const shouldPlay = wp.pendingYtPlay;
        wp.pendingYtStart = 0;
        wp.pendingYtPlay = false;
        suppressWp(1200);
        postYtCmd(iframe, 'seekTo', [startAt, true]);
        if (shouldPlay) { postYtCmd(iframe, 'playVideo', []); armYtFirstTapCheck(); }
        return;
      } else if (wp.pendingYtPlay) {
        wp.pendingYtPlay = false;
        suppressWp(900);
        postYtCmd(iframe, 'playVideo', []);
        armYtFirstTapCheck();
        return;
      }
    }

    const info = data.info && typeof data.info === 'object' ? data.info : null;

    if (info && info.videoData && typeof info.videoData === 'object') {
      const nextId = String(info.videoData.video_id || '').trim();
      const nextTitle = String(info.videoData.title || '').trim().slice(0, 48);
      if (nextId && YT_ID_RE.test(nextId)) {
        if (nextId !== wp.embedId) {
          wp.embedId = nextId;
          wp.url = buildYtEmbedUrl(nextId);
          wp.title = nextTitle || 'YouTube';
          wp.time = Number.isFinite(info.currentTime) ? info.currentTime : 0;
          wp.ytPrevTime = wp.time;
          wp.duration = Number.isFinite(info.duration) && info.duration > 0 ? info.duration : 0;
          updateWpHeaderMeta();
          if (!isWpSuppressed()) {
            wp.lastSyncAt = Date.now();
            sendSignal('watch', {
              action: 'load',
              url: wp.url,
              title: wp.title,
              playing: Boolean(info.playerState === 1 || wp.playing),
              time: wp.time,
            });
          }
          renderWatchStatus();
        } else if (nextTitle && (!wp.title || wp.title === 'YouTube')) {
          wp.title = nextTitle;
          updateWpHeaderMeta();
        }
      }
    }

    if (info && Number.isFinite(info.duration) && info.duration > 0) {
      wp.duration = info.duration;
    }

    if (info && Number.isFinite(info.currentTime) && !wp.seeking) {
      const cur = info.currentTime;
      const prev = wp.ytPrevTime || 0;
      if (!isWpSuppressed() && Date.now() - wp.lastSyncAt > 900 && prev > 0 && Math.abs(cur - prev) > 2.5) {
        wp.lastSyncAt = Date.now();
        wp.time = cur;
        sendSignal('watch', { action: 'seek', time: cur });
      } else {
        wp.time = cur;
      }
      wp.ytPrevTime = cur;
    }

    const pState = data.event === 'onStateChange' ? data.info : (info && Number.isFinite(info.playerState) ? info.playerState : null);
    if (pState === 1 || pState === 3) {
      wp.ytStarted = true;
      wp.ytNeedTap = false;
      clearYtTapTimer();
      syncYtCaptions(iframe);
    } else if (pState === 2 && wp.ytNeedTap) {
      wp.ytNeedTap = false;
      clearYtTapTimer();
    }
    if (pState === 1) {
      const wasPlaying = wp.playing;
      wp.playing = true;
      if (!wasPlaying && !isWpSuppressed()) {
        wp.lastSyncAt = Date.now();
        sendSignal('watch', { action: 'play', time: wp.time });
      }
      updateWpShieldState();
      renderWatchStatus();
      kickWpHud(true);
    } else if (pState === 2) {
      const wasPlaying = wp.playing;
      wp.playing = false;
      if (wasPlaying && !isWpSuppressed()) {
        wp.lastSyncAt = Date.now();
        sendSignal('watch', { action: 'pause', time: wp.time });
      }
      updateWpShieldState();
      renderWatchStatus();
      kickWpHud(false);
    } else if (pState === 0 && wp.playing) {
      wp.playing = false;
      updateWpShieldState();
      renderWatchStatus();
      kickWpHud(false);
    }
  });

  function extractUrlCandidate(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    const httpMatch = s.match(/https?:\/\/[^\s"'<>]+/i);
    if (httpMatch) return httpMatch[0];
    const bareMatch = s.match(/(?:www\.|m\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/[^\s"'<>]+/i);
    if (bareMatch) return `https://${bareMatch[0]}`;
    return s;
  }

  function parseWatchUrl(raw) {
    const s = extractUrlCandidate(raw);
    if (!s) return null;
    let u;
    try { u = new URL(s); } catch { return null; }
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
    if (host === 'youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
      let id = '';
      let isShorts = false;
      if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
      else if (u.pathname.startsWith('/embed/')) id = u.pathname.split('/')[2] || '';
      else if (u.pathname.startsWith('/shorts/')) { id = u.pathname.split('/')[2] || ''; isShorts = true; }
      else if (u.pathname.startsWith('/live/')) id = u.pathname.split('/')[2] || '';
      else id = u.searchParams.get('v') || '';
      if (YT_ID_RE.test(id)) {
        return {
          kind: 'youtube',
          embedId: id,
          portrait: isShorts,
          url: buildYtEmbedUrl(id),
        };
      }
      return null;
    }
    if (/\.(mp3|m4a|ogg|wav|aac)(\?|$)/i.test(u.pathname + u.search)) {
      return { kind: 'audio', embedId: '', url: u.href };
    }
    return { kind: 'video', embedId: '', url: u.href };
  }

  function spawnWpReaction(em, fromMe, senderName = '') {
    const layer = document.querySelector('#duova-wp-box .wp-react-layer');
    // Ajout direct dans le DOM : ne jamais recréer l'iframe/vidéo (aucune coupure)
    if (!layer) return;
    while (layer.children.length >= 22) layer.firstElementChild?.remove();
    const x = 14 + Math.round(Math.random() * 72);
    const dx = Math.round((Math.random() - 0.5) * 44);
    const rot = Math.round((Math.random() - 0.5) * 26);
    const dur = 1050 + Math.round(Math.random() * 250);
    const item = document.createElement('span');
    item.className = `wp-float${fromMe ? ' is-me' : ''}`;
    item.style.left = `${x}%`;
    item.style.setProperty('--wp-dx', `${dx}px`);
    item.style.setProperty('--wp-rot', `${rot}deg`);
    item.style.setProperty('--wp-dur', `${dur}ms`);
    const emEl = document.createElement('span');
    emEl.className = 'wp-float-em';
    emEl.textContent = em;
    item.appendChild(emEl);
    if (!fromMe && senderName) {
      const tag = document.createElement('span');
      tag.className = 'wp-float-tag';
      tag.textContent = String(senderName).slice(0, 12);
      item.appendChild(tag);
    }
    layer.appendChild(item);
    // Mini particules autour des réactions clés
    if (em === '❤️' || em === '🔥' || em === '👏' || em === '🥰') {
      for (let i = 0; i < 3; i++) {
        const sp = document.createElement('span');
        sp.className = 'wp-spark';
        sp.style.left = `${x}%`;
        sp.style.setProperty('--sx', `${Math.round((Math.random() - 0.5) * 70)}px`);
        sp.style.setProperty('--sy', `${-60 - Math.round(Math.random() * 80)}px`);
        sp.style.background = em === '🔥' ? '#fb923c' : em === '👏' ? '#fbbf24' : '#fb7185';
        layer.appendChild(sp);
        setTimeout(() => sp.remove(), 540);
      }
    }
    setTimeout(() => item.remove(), dur + 40);
  }

  function applyWpMediaAction(msg, fromPid = '') {
    if (!msg) return;
    if (fromPid && fromPid !== ctx?.getMe?.()) {
      if (msg.action === 'leave' || msg.action === 'close') {
        wp.viewers.delete(fromPid);
      } else {
        wp.viewers.set(fromPid, Date.now());
      }
      renderWpViewers();
    }
    if (msg.action === 'leave') return;
    if (msg.action === 'ping') {
      // Synchronisation automatique si on ouvre une Watch Party vide alors qu'un ami regarde déjà
      if (wp.open && !wp.url && !wp.mediaId && !wp.loadingRemote) {
        if (msg.mediaId) {
          downloadWatchPartyMedia(msg);
          return;
        }
        if (msg.url) {
          applyWpMediaAction({ action: 'load', url: msg.url, title: msg.title, playing: msg.playing, time: msg.time }, fromPid);
          return;
        }
      }
      // Recalage doux si forte dérive pendant la lecture
      if (wp.open && wp.url && msg.playing && wp.playing && Number.isFinite(msg.time) && Date.now() - wp.lastSyncAt > 8000 && !wp.seeking) {
        const diff = Math.abs((msg.time || 0) - (wp.time || 0));
        const parsedMsg = !wp.mediaId && msg.url ? parseWatchUrl(msg.url) : null;
        const sameVideo = (wp.mediaId && msg.mediaId === wp.mediaId)
          || (!wp.mediaId && parsedMsg && (wp.embedId ? parsedMsg.embedId === wp.embedId : parsedMsg.url === wp.url));
        if (sameVideo && diff > 4.2) {
          const media = document.getElementById('wp-media');
          const iframe = document.getElementById('wp-yt');
          suppressWp(800);
          wp.lastSyncAt = Date.now();
          wp.time = msg.time;
          wp.ytPrevTime = msg.time;
          if (media) { try { media.currentTime = msg.time; } catch {} }
          else if (iframe) postYtCmd(iframe, 'seekTo', [msg.time, true]);
          renderWatchStatus();
        }
      }
      return;
    }

    const media = document.getElementById('wp-media');
    const iframe = document.getElementById('wp-yt');
    suppressWp(msg.action === 'load' ? 1400 : 750);

    if (msg.action === 'load') {
      const parsed = parseWatchUrl(msg.url);
      if (!parsed) return;
      const t = Number(msg.time) || 0;
      const shouldPlay = Boolean(msg.playing);
      const nextTitle = typeof msg.title === 'string' && msg.title.trim()
        ? msg.title.trim().slice(0, 48)
        : (parsed.kind === 'youtube' ? 'YouTube' : parsed.kind === 'audio' ? 'Audio' : 'Vidéo');
      if (
        wp.open &&
        wp.kind === 'youtube' &&
        parsed.kind === 'youtube' &&
        wp.embedId === parsed.embedId &&
        iframe
      ) {
        if (nextTitle !== 'YouTube') wp.title = nextTitle;
        wp.playing = shouldPlay;
        wp.time = t;
        wp.ytPrevTime = t;
        updateWpHeaderMeta();
        if (t > 0) postYtCmd(iframe, 'seekTo', [t, true]);
        postYtCmd(iframe, shouldPlay ? 'playVideo' : 'pauseVideo', []);
        if (shouldPlay) armYtFirstTapCheck();
        updateWpShieldState();
        renderWatchStatus();
        return;
      }
      clearWpLocalMedia(false);
      wp.open = true;
      wp.url = parsed.url;
      wp.kind = parsed.kind;
      wp.embedId = parsed.embedId;
      wp.title = nextTitle;
      wp.playing = shouldPlay;
      wp.time = t;
      wp.ytPrevTime = t;
      wp.duration = 0;
      wp.portrait = Boolean(parsed.portrait);
      wp.aspect = parsed.portrait ? (9 / 16) : 0;
      wp.ambTainted = false;
      wp.ambImgId = '';
      wp.ytStarted = false;
      wp.ytNeedTap = false;
      wp.settingsOpen = false;
      wp.pendingYtStart = parsed.kind === 'youtube' && t > 1 ? t : 0;
      wp.pendingYtPlay = parsed.kind === 'youtube' ? shouldPlay : false;
      ensureWpTimers();
      renderWatchOverlay();
      return;
    }
    if (msg.action === 'load_media') {
      ensureWpTimers();
      downloadWatchPartyMedia(msg);
      return;
    }
    if (msg.action === 'close') {
      clearWpLocalMedia(false);
      stopWpTimers();
      try { screen.orientation?.unlock?.(); } catch {}
      wp.open = false;
      wp.minimized = false;
      wp.hall = false;
      wp.hallMoreReacts = false;
      wp.landscape = false;
      wp.settingsOpen = false;
      wp.url = '';
      wp.kind = '';
      wp.title = '';
      wp.embedId = '';
      wp.loadingRemote = false;
      wp.uploading = '';
      wp.uploadPct = 0;
      wp.playing = false;
      wp.duration = 0;
      wp.portrait = false;
      wp.aspect = 0;
      wp.time = 0;
      wp.ytPrevTime = 0;
      wp.pendingYtStart = 0;
      wp.pendingYtPlay = false;
      wp.ytStarted = false;
      wp.ytNeedTap = false;
      wp.seeking = false;
      wp.viewers.clear();
      renderWatchOverlay();
      return;
    }
    if (msg.action === 'react' && typeof msg.em === 'string') {
      const m = (ctx?.getWatchMembers?.() || []).find((x) => x.id === fromPid);
      spawnWpReaction(msg.em.slice(0, 8), false, msg.name || m?.name || '');
      return;
    }
    if (msg.action === 'sync_req' && wp.open && (wp.url || wp.mediaId)) {
      const t = media ? media.currentTime : wp.time;
      if (wp.mediaId) {
        sendSignal('watch', { action: 'load_media', mediaId: wp.mediaId, mime: wp.mime || undefined, kind: wp.kind, title: wp.title || undefined, playing: wp.playing, time: t });
      } else {
        sendSignal('watch', { action: 'load', url: wp.url, title: wp.title || undefined, playing: wp.playing, time: t });
      }
      return;
    }
    if (msg.action === 'play' || msg.action === 'pause' || msg.action === 'seek') {
      const t = Number(msg.time) || 0;
      wp.time = t;
      wp.ytPrevTime = t;
      if (msg.action === 'play') wp.playing = true;
      if (msg.action === 'pause') wp.playing = false;
      if (media) {
        if (Math.abs((media.currentTime || 0) - t) > 1.2) {
          try { media.currentTime = t; } catch {}
        }
        if (msg.action === 'play') media.play?.().catch(() => {});
        if (msg.action === 'pause') media.pause?.();
      } else if (iframe && iframe.contentWindow) {
        if (msg.action === 'play') {
          if (t > 0) postYtCmd(iframe, 'seekTo', [t, true]);
          postYtCmd(iframe, 'playVideo', []);
          armYtFirstTapCheck();
        }
        if (msg.action === 'pause') postYtCmd(iframe, 'pauseVideo', []);
        if (msg.action === 'seek') postYtCmd(iframe, 'seekTo', [t, true]);
      }
      updateWpShieldState();
      renderWatchStatus();
    }
  }

  function renderWatchStatus() {
    const st = document.getElementById('wp-status');
    const statusTxt = wp.uploading || (wp.ytNeedTap ? 'Touche pour lire' : (wp.playing ? 'En lecture' : 'En pause'));
    if (st) {
      st.textContent = statusTxt;
      st.classList.toggle('is-playing', Boolean(wp.playing && !wp.ytNeedTap));
    }
    const dot = document.getElementById('wp-live-dot');
    if (dot) dot.classList.toggle('on', Boolean(wp.playing && !wp.ytNeedTap));
    const hallDot = document.getElementById('wp-hall-dot');
    if (hallDot) hallDot.classList.toggle('on', Boolean(wp.playing && !wp.ytNeedTap));
    const hallMetaEl = document.querySelector('#duova-wp-box .wp-hall-vmeta');
    if (hallMetaEl) hallMetaEl.classList.toggle('is-playing', Boolean(wp.playing && !wp.ytNeedTap));
    const pp = document.getElementById('wp-playbtn');
    if (pp) {
      const targetIco = wp.playing ? WP_ICO.pause : WP_ICO.play;
      if (pp.dataset.ico !== (wp.playing ? 'p' : 'l')) {
        pp.innerHTML = targetIco;
        pp.dataset.ico = wp.playing ? 'p' : 'l';
      }
      pp.setAttribute('aria-label', wp.playing ? 'Pause' : 'Lecture');
    }
    const prog = document.getElementById('wp-prog-bar');
    if (prog && wp.uploadPct > 0) prog.style.width = `${wp.uploadPct}%`;
    const upWrap = document.getElementById('wp-up-wrap');
    if (upWrap) upWrap.hidden = !wp.uploading;
    const seek = document.getElementById('wp-seek');
    if (seek && !wp.seeking) {
      const maxVal = wp.duration > 0 ? wp.duration : Math.max(100, wp.time || 0);
      seek.max = String(Math.round(maxVal * 10) / 10);
      seek.value = String(Math.round(wp.time * 10) / 10);
      const pct = maxVal > 0 ? Math.max(0, Math.min(100, (wp.time / maxVal) * 100)) : 0;
      seek.style.setProperty('--wp-pct', `${pct}%`);
    }
    const tEl = document.getElementById('wp-time');
    if (tEl) tEl.textContent = `${fmtWpTime(wp.time)}${wp.duration > 0 ? ` / ${fmtWpTime(wp.duration)}` : ''}`;
    const mBtn = document.getElementById('wp-mutebtn');
    if (mBtn) {
      const isMuted = wp.muted || wp.volume === 0;
      if (mBtn.dataset.ico !== (isMuted ? 'm' : 'v')) {
        mBtn.innerHTML = isMuted ? WP_ICO.mute : WP_ICO.vol;
        mBtn.dataset.ico = isMuted ? 'm' : 'v';
      }
      mBtn.setAttribute('aria-label', isMuted ? 'Activer le son' : 'Couper le son');
    }
    const volInp = document.getElementById('wp-vol');
    if (volInp) {
      const effVol = wp.muted ? 0 : Math.round(wp.volume ?? 100);
      volInp.value = String(effVol);
      volInp.style.setProperty('--wp-pct', `${effVol}%`);
    }
    const volLbl = document.getElementById('wp-vol-lbl');
    if (volLbl) volLbl.textContent = `${wp.muted ? 0 : Math.round(wp.volume ?? 100)}%`;
    const rBtn = document.getElementById('wp-ratebtn');
    if (rBtn) rBtn.textContent = `${wp.rate}×`;
    document.querySelectorAll('#duova-wp-box [data-fx^="wp-setrate:"]').forEach((el) => {
      el.classList.toggle('on', Number(el.dataset.fx.split(':')[1]) === wp.rate);
    });
    const art = document.getElementById('wp-eq');
    if (art) art.classList.toggle('on', Boolean(wp.playing));
    const miniSt = document.getElementById('wp-mini-st');
    if (miniSt) miniSt.textContent = statusTxt;
    const miniPlay = document.querySelector('#duova-wp-box .wp-mini-play');
    if (miniPlay) {
      if (miniPlay.dataset.ico !== (wp.playing ? 'p' : 'l')) {
        miniPlay.innerHTML = wp.playing ? WP_ICO.pause : WP_ICO.play;
        miniPlay.dataset.ico = wp.playing ? 'p' : 'l';
      }
      miniPlay.setAttribute('aria-label', wp.playing ? 'Pause' : 'Lecture');
    }
    const centerPlay = document.getElementById('wp-center-play');
    if (centerPlay && centerPlay.dataset.ico !== 'l') {
      centerPlay.innerHTML = WP_ICO.play;
      centerPlay.dataset.ico = 'l';
    }
    const ccBtn = document.getElementById('wp-cc-btn');
    if (ccBtn) {
      ccBtn.classList.toggle('is-active', Boolean(wp.cc));
      ccBtn.setAttribute('aria-pressed', wp.cc ? 'true' : 'false');
    }
    updateWpAmbilight();
  }

  function openWatchParty() {
    wp.open = true;
    wp.minimized = false;
    wp.settingsOpen = false;
    ensureWpTimers();
    sendSignal('watch', { action: 'sync_req' });
    sendWpPing();
    renderWatchOverlay();
  }

  function loadWatchPartyUrl(raw) {
    const parsed = parseWatchUrl(raw);
    if (!parsed) return toast('Utilise un lien HTTPS YouTube ou vidéo/audio (.mp4, .mp3).');
    clearWpLocalMedia(true);
    wp.url = parsed.url;
    wp.kind = parsed.kind;
    wp.embedId = parsed.embedId;
    wp.title = parsed.kind === 'youtube' ? 'YouTube' : parsed.kind === 'audio' ? 'Audio' : 'Vidéo';
    wp.playing = false;
    wp.time = 0;
    wp.ytPrevTime = 0;
    wp.pendingYtStart = 0;
    wp.pendingYtPlay = false;
    wp.ytStarted = false;
    wp.ytNeedTap = false;
    wp.settingsOpen = false;
    wp.duration = 0;
    wp.portrait = Boolean(parsed.portrait);
    wp.aspect = parsed.portrait ? (9 / 16) : 0;
    wp.ambTainted = false;
    wp.ambImgId = '';
    wp.minimized = false;
    ensureWpTimers();
    sendSignal('watch', { action: 'load', url: parsed.url, title: wp.title, playing: false, time: 0 });
    renderWatchOverlay();
  }

  function renderWatchOverlay() {
    let box = document.getElementById('duova-wp-box');
    if (!wp.open) {
      removeWpAmbilightEl();
      stopWpTimers();
      box?.remove();
      return;
    }
    if (!box) {
      box = document.createElement('div');
      box.id = 'duova-wp-box';
      document.body.appendChild(box);
    }

    const isPortraitNow = Boolean(wp.portrait && wp.kind !== 'audio');
    const stageArStyle = ` style="--wp-ar:${(wp.aspect > 0 ? wp.aspect : (isPortraitNow ? 9 / 16 : 16 / 9)).toFixed(4)}"`;
    box.className = `wp-dock${wp.dockBottom ? ' is-bottom' : ''}${wp.minimized ? ' is-min' : ''}${wp.hall ? ' is-hall' : ''}${wp.landscape ? ' is-landscape' : ''}${!wp.hudVisible && wp.landscape ? ' is-hud-hidden' : ''}${!wp.hallChatOpen ? ' is-chat-collapsed' : ''}${isPortraitNow ? ' is-portrait-stage' : ''}`;
    const stageTitle = wp.title || (wp.kind === 'youtube' ? 'YouTube' : wp.kind === 'audio' ? 'Audio' : wp.kind === 'video' ? 'Vidéo' : 'Watch Party');
    const hallCount = Math.max(1, getActiveWpViewers().length);
    const headerHtml = `<div class="wp-hd"><button type="button" class="wp-hd-expand" data-fx="wp-expand"><span class="wp-dot${wp.playing ? ' on' : ''}" id="wp-live-dot"></span><span class="wp-hd-txt"><span class="wp-hd-top"><b id="wp-title">${esc(wp.url ? stageTitle : 'Watch Party')}</b><span class="wp-lock-ico" title="Chiffré de bout en bout">${WP_ICO.lock}</span></span><span class="wp-viewers" id="wp-viewers"></span><span class="wp-mini-st" id="wp-mini-st">${esc(wp.uploading || (wp.playing ? 'En lecture' : 'En pause'))}</span></span></button>${wp.url ? `<button type="button" class="wp-ibtn wp-mini-play" data-fx="wp-toggle" aria-label="${wp.playing ? 'Pause' : 'Lecture'}">${wp.playing ? WP_ICO.pause : WP_ICO.play}</button>` : ''}<button type="button" class="wp-ibtn wp-hide-min" data-fx="wp-hall-toggle" title="Ouvrir la grande salle" aria-label="Grande salle">${WP_ICO.clapper}</button><button type="button" class="wp-ibtn wp-hide-min" data-fx="wp-min" title="Réduire (garder le chat)" aria-label="Réduire">${WP_ICO.min}</button><button type="button" class="wp-ibtn" data-fx="wp-close" title="Fermer" aria-label="Fermer">${WP_ICO.close}</button></div>`;
    const hallAmbBtn = wp.url
      ? `<button type="button" class="wp-hall-circle wp-hall-amb${wp.ambilight ? ' is-on' : ''}" data-fx="wp-amb" aria-pressed="${wp.ambilight ? 'true' : 'false'}" title="Rétroéclairage immersif (Ambilight)" aria-label="Ambilight">${WP_ICO.ambilight}</button>`
      : '';
    const hallRightBtn = wp.url
      ? `<button type="button" class="wp-hall-circle wp-hall-more${wp.settingsOpen ? ' is-on' : ''}" data-fx="wp-settings" title="Paramètres" aria-label="Paramètres">${WP_ICO.more}</button>`
      : `<button type="button" class="wp-hall-circle wp-hall-more" data-fx="wp-close" title="Fermer" aria-label="Fermer">${WP_ICO.close}</button>`;
    const hallHeaderHtml = `<div class="wp-hall-hd"><button type="button" class="wp-hall-circle" data-fx="wp-hall-toggle" title="Retour au mini lecteur" aria-label="Retour">${WP_ICO.back}</button><div class="wp-hall-brand"><span class="wp-hall-logo">${WP_ICO.brand}</span><b>DUOVA</b></div><div class="wp-hall-right"><span class="wp-hall-live"><span class="wp-dot${wp.playing && !wp.ytNeedTap ? ' on' : ''}" id="wp-hall-dot"></span><span class="wp-hall-avs" id="wp-hall-avs"></span><span class="wp-hall-live-txt">En direct</span><em id="wp-hall-count">${hallCount}</em></span>${hallAmbBtn}${hallRightBtn}</div></div>`;
    const hallMetaHtml = `<div class="wp-hall-vmeta${wp.playing && !wp.ytNeedTap ? ' is-playing' : ''}"${wp.url ? '' : ' hidden'}><span class="wp-now-eq" aria-hidden="true"><i></i><i></i><i></i></span><span class="wp-now-track"><span id="wp-hall-vtitle">${esc(stageTitle)}</span></span><span class="wp-lock-ico" title="Chiffré de bout en bout">${WP_ICO.lock}</span></div>`;

    const uploadBarHtml = `<div class="wp-up-wrap" id="wp-up-wrap"${wp.uploading ? '' : ' hidden'}><div class="wp-up-track"><div class="wp-up-bar" id="wp-prog-bar" style="width:${wp.uploadPct || 0}%"></div></div></div>`;

    const reactLayer = `<div class="wp-react-layer"></div>`;
    const hallFullBtn = wp.url && wp.kind !== 'audio'
      ? `<button type="button" class="wp-hall-fullbtn" data-fx="wp-land" aria-label="Plein écran">${WP_ICO.full}</button>`
      : '';

    const shieldHtml = wp.url && wp.kind !== 'audio'
      ? `<div id="wp-shield" class="wp-shield${!wp.playing && !wp.ytNeedTap ? ' is-paused' : ''}${wp.ytNeedTap ? ' is-passthrough' : ''}"><div class="wp-top-mask" aria-hidden="true"></div><span class="wp-tap-hint">Touche une fois la vidéo pour lancer</span><button type="button" id="wp-center-play" class="wp-center-fab" data-fx="wp-toggle" aria-label="Lecture">${WP_ICO.play}</button></div>`
      : '';

    const stageHtml = wp.loadingRemote
      ? `<div class="wp-stage is-loading"><span class="wp-spinner"></span><span>Déchiffrement…</span></div>`
      : !wp.url
        ? `<div class="wp-empty">
            <input id="wp-file" type="file" accept="video/*,audio/*" hidden>
            <div class="wp-form">
              <input id="wp-inp" type="url" placeholder="Lien YouTube ou vidéo…" autocomplete="off">
              <button type="button" class="wp-paste-btn" data-fx="wp-paste">Coller</button>
              <button type="button" class="wp-go-btn" data-fx="wp-load" aria-label="Lancer">${WP_ICO.arrowRight}</button>
            </div>
            <div class="wp-empty-acts">
              <button type="button" class="wp-empty-link" data-fx="wp-pick" title="Max 38 Mo · chiffré & temporaire">Importer une vidéo</button>
              <span class="wp-empty-dot" aria-hidden="true">·</span>
              <button type="button" class="wp-empty-link" data-fx="wp-sync-req">Synchroniser</button>
            </div>
          </div>`
        : wp.kind === 'youtube'
          ? `<div class="wp-stage is-yt${isPortraitNow ? ' is-portrait' : ''}${!wp.playing ? ' is-paused' : ''}${wp.ytNeedTap ? ' is-passthrough' : ''}"${stageArStyle}><iframe id="wp-yt" src="${esc(wp.url)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>${shieldHtml}${hallFullBtn}${reactLayer}</div>`
          : wp.kind === 'audio'
            ? `<div class="wp-stage is-audio"><div class="wp-eq${wp.playing ? ' on' : ''}" id="wp-eq"><span></span><span></span><span></span><span></span><span></span></div><div class="wp-audio-name">${esc(stageTitle)}</div><audio id="wp-media" src="${esc(wp.url)}" preload="metadata"></audio>${reactLayer}</div>`
            : `<div class="wp-stage${isPortraitNow ? ' is-portrait' : ''}${!wp.playing ? ' is-paused' : ''}"${stageArStyle}><video id="wp-media" src="${esc(wp.url)}" playsinline preload="metadata"></video>${shieldHtml}${hallFullBtn}${reactLayer}</div>`;

    const maxSeek = wp.duration > 0 ? wp.duration : Math.max(100, wp.time || 0);
    const pctSeek = maxSeek > 0 ? Math.max(0, Math.min(100, (wp.time / maxSeek) * 100)) : 0;
    const seekHtml = wp.url
      ? `<div class="wp-seek-row"><input id="wp-seek" class="wp-seek" type="range" min="0" max="${Math.round(maxSeek * 10) / 10}" step="0.1" value="${Math.round((wp.time || 0) * 10) / 10}" style="--wp-pct:${pctSeek}%"><span class="wp-time" id="wp-time">${fmtWpTime(wp.time)}${wp.duration > 0 ? ` / ${fmtWpTime(wp.duration)}` : ''}</span></div>`
      : '';

    const settingsPopHtml = wp.settingsOpen ? buildWpSettingsPopHtml() : '';
    const extraReactsHtml = wp.hallMoreReacts
      ? `<div class="wp-reacts-extra">${['🥰', '🎉', '🤩', '😭'].map((em) => `<button type="button" data-fx="wp-react:${em}" aria-label="Envoyer ${em}">${em}</button>`).join('')}</div>`
      : '';

    const controlsHtml = wp.url
      ? `<div class="wp-deck">${seekHtml}<div class="wp-ctrls"><div class="wp-transport"><button type="button" class="wp-skip" data-fx="wp-back" aria-label="Reculer 10 secondes">${WP_ICO.rew}<span>10</span></button><button type="button" class="wp-play-fab" id="wp-playbtn" data-fx="wp-toggle" aria-label="${wp.playing ? 'Pause' : 'Lecture'}">${wp.playing ? WP_ICO.pause : WP_ICO.play}</button><button type="button" class="wp-skip" data-fx="wp-fwd" aria-label="Avancer 10 secondes"><span>10</span>${WP_ICO.fwd}</button></div><span class="wp-st${wp.playing ? ' is-playing' : ''}" id="wp-status">${esc(wp.uploading || (wp.playing ? 'En lecture' : 'En pause'))}</span><div class="wp-tools"><button type="button" class="wp-ibtn" id="wp-mutebtn" data-fx="wp-mute" aria-label="Son">${(wp.muted || wp.volume === 0) ? WP_ICO.mute : WP_ICO.vol}</button><button type="button" class="wp-ibtn${wp.settingsOpen ? ' is-on' : ''}" data-fx="wp-settings" title="Paramètres" aria-label="Paramètres">${WP_ICO.gear}</button><button type="button" class="wp-ibtn" id="wp-rot-btn" data-fx="wp-land" title="Plein écran" aria-label="Plein écran">${wp.landscape ? WP_ICO.unrotate : WP_ICO.full}</button></div></div><div class="wp-reacts">${['❤️', '🔥', '😂', '👏', '😮'].map((em) => `<button type="button" data-fx="wp-react:${em}" aria-label="Envoyer ${em}">${em}</button>`).join('')}<button type="button" class="wp-react-extra-btn" data-fx="wp-react:🥰" aria-label="Envoyer 🥰">🥰</button><span class="wp-react-sep" aria-hidden="true"></span><button type="button" class="wp-react-plus" data-fx="wp-hall-more-reacts" aria-label="Plus de réactions">${WP_ICO.plus}</button></div>${extraReactsHtml}${settingsPopHtml}</div>`
      : '';

    const hallChatHtml = `<div class="wp-hall-body"><div class="wp-hall-chat"><button type="button" class="wp-hall-chat-hd" data-fx="wp-hall-chat-toggle" aria-expanded="${wp.hallChatOpen ? 'true' : 'false'}"><span class="wp-hall-chat-ico">${WP_ICO.chat}</span><b>Chat du salon</b><span class="wp-hall-msgcount" id="wp-hall-msgcount"></span><span class="wp-hall-chev">${WP_ICO.chevDown}</span></button><div class="wp-hall-msgs" id="wp-hall-msgs"></div></div><div class="wp-hall-compose"><button type="button" class="wp-hall-cbtn" data-fx="wp-hall-stickers" aria-label="Stickers">${WP_ICO.smile}</button><input id="wp-hall-inp" type="text" placeholder="Écrire un message…" maxlength="500" autocomplete="off"><button type="button" class="wp-hall-send" data-fx="wp-hall-send" aria-label="Envoyer">${WP_ICO.send}</button></div></div>`;

    box.innerHTML = `${hallHeaderHtml}${headerHtml}${uploadBarHtml}${hallMetaHtml}${stageHtml}${controlsHtml}${hallChatHtml}`;
    renderWpViewers();
    if (wp.hall) {
      renderWpHallChat();
      syncWpTitleMarquee();
    }
    observeWpAmbilightTargets();
    updateWpAmbilight({ drawNow: true });

    const media = document.getElementById('wp-media');
    if (media) {
      media.muted = wp.muted;
      media.volume = Math.max(0, Math.min(1, (wp.volume ?? 100) / 100));
      media.playbackRate = wp.rate;
      media.onloadedmetadata = () => {
        wp.duration = Number.isFinite(media.duration) ? media.duration : 0;
        applyWpStageAspect(media);
        renderWatchStatus();
      };
      media.onloadeddata = () => {
        wp.ambTainted = false;
        updateWpAmbilight({ drawNow: true });
      };
      media.oncanplay = () => {
        updateWpAmbilight({ drawNow: true });
      };
      media.onplaying = () => {
        updateWpAmbilight({ drawNow: true });
      };
      media.ontimeupdate = () => {
        if (wp.seeking) return;
        wp.time = media.currentTime || 0;
        if (Number.isFinite(media.duration) && media.duration > 0) wp.duration = media.duration;
        renderWatchStatus();
      };
      media.onplay = () => {
        updateWpAmbilight({ drawNow: true });
        if (isWpSuppressed()) return;
        wp.playing = true;
        wp.time = media.currentTime || 0;
        updateWpShieldState();
        sendSignal('watch', { action: 'play', time: wp.time });
        renderWatchStatus();
        kickWpHud(true);
      };
      media.onpause = () => {
        updateWpAmbilight();
        if (isWpSuppressed()) return;
        wp.playing = false;
        wp.time = media.currentTime || 0;
        updateWpShieldState();
        sendSignal('watch', { action: 'pause', time: wp.time });
        renderWatchStatus();
        kickWpHud(false);
      };
      media.onseeked = () => {
        updateWpAmbilight({ drawNow: true });
        if (isWpSuppressed() || Date.now() - wp.lastSyncAt < 350) return;
        wp.lastSyncAt = Date.now();
        wp.time = media.currentTime || 0;
        sendSignal('watch', { action: 'seek', time: wp.time });
      };
      media.onended = () => {
        wp.playing = false;
        updateWpShieldState();
        renderWatchStatus();
        kickWpHud(false);
      };
    }

    const seek = document.getElementById('wp-seek');
    if (seek) {
      seek.oninput = () => {
        wp.seeking = true;
        const v = Number(seek.value) || 0;
        wp.time = v;
        const maxVal = Number(seek.max) || 100;
        seek.style.setProperty('--wp-pct', `${maxVal > 0 ? Math.min(100, (v / maxVal) * 100) : 0}%`);
        const tEl = document.getElementById('wp-time');
        if (tEl) tEl.textContent = `${fmtWpTime(v)}${wp.duration > 0 ? ` / ${fmtWpTime(wp.duration)}` : ''}`;
      };
      seek.onchange = () => {
        const v = Number(seek.value) || 0;
        wp.seeking = false;
        wp.time = v;
        wp.ytPrevTime = v;
        wp.lastSyncAt = Date.now();
        suppressWp(700);
        if (media) { try { media.currentTime = v; } catch {} }
        else { postYtCmd(document.getElementById('wp-yt'), 'seekTo', [v, true]); }
        sendSignal('watch', { action: 'seek', time: v });
        renderWatchStatus();
      };
      const endSeek = () => { wp.seeking = false; };
      seek.onpointercancel = endSeek;
      seek.onblur = endSeek;
    }

    bindWpVolSlider();

    const wpInp = document.getElementById('wp-inp');
    if (wpInp) {
      wpInp.onkeydown = (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          loadWatchPartyUrl(wpInp.value || '');
        }
      };
    }

    const hallInp = document.getElementById('wp-hall-inp');
    if (hallInp) {
      hallInp.onkeydown = (ev) => {
        if (ev.key === 'Enter' && !ev.shiftKey) {
          ev.preventDefault();
          submitWpHallChat();
        }
      };
    }

    const shield = document.getElementById('wp-shield');
    if (shield) {
      shield.addEventListener('click', (ev) => {
        if (ev.target.closest('button')) return;
        const rect = shield.getBoundingClientRect();
        const relX = (ev.clientX - rect.left) / Math.max(1, rect.width);
        const side = relX < 0.35 ? 'left' : relX > 0.65 ? 'right' : 'center';
        const now = Date.now();
        if (side !== 'center' && wp.lastTapSide === side && now - wp.lastTapAt < 320) {
          wp.lastTapAt = 0;
          wp.lastTapSide = '';
          const delta = side === 'right' ? 10 : -10;
          const m = document.getElementById('wp-media');
          const nextT = Math.max(0, (m ? m.currentTime : wp.time) + delta);
          wp.time = nextT;
          wp.ytPrevTime = nextT;
          if (m) { try { m.currentTime = nextT; } catch {} }
          else postYtCmd(document.getElementById('wp-yt'), 'seekTo', [nextT, true]);
          suppressWp(650);
          wp.lastSyncAt = Date.now();
          sendSignal('watch', { action: 'seek', time: nextT });
          showWpSeekRipple(side, delta > 0 ? '+10 s' : '−10 s');
          renderWatchStatus();
          kickWpHud(true);
          return;
        }
        wp.lastTapAt = now;
        wp.lastTapSide = side;
        if (wp.landscape && !wp.hudVisible) {
          kickWpHud(true);
          return;
        }
        if (wp.settingsOpen) {
          wp.settingsOpen = false;
          document.getElementById('wp-pop')?.remove();
          document.querySelectorAll('#duova-wp-box [data-fx="wp-settings"]').forEach((el) => el.classList.remove('is-on'));
          kickWpHud(wp.playing);
          return;
        }
        // Toggle Play / Pause en 1 tap sans ouvrir YouTube
        const m = document.getElementById('wp-media');
        const next = !wp.playing;
        const t = m ? m.currentTime : wp.time;
        wp.playing = next;
        wp.time = t;
        if (m) { if (next) m.play?.().catch(() => {}); else m.pause?.(); }
        else {
          postYtCmd(document.getElementById('wp-yt'), next ? 'playVideo' : 'pauseVideo', []);
          if (next) armYtFirstTapCheck();
        }
        suppressWp(650);
        wp.lastSyncAt = Date.now();
        sendSignal('watch', { action: next ? 'play' : 'pause', time: t });
        updateWpShieldState();
        renderWatchStatus();
        kickWpHud(next);
      });
    }

    const ytEl = document.getElementById('wp-yt');
    if (ytEl) {
      const bindYt = () => {
        subscribeYtIframe(ytEl);
        applyWpVolumeAndRate();
        syncYtCaptions(ytEl);
        setTimeout(() => { subscribeYtIframe(ytEl); applyWpVolumeAndRate(); syncYtCaptions(ytEl); }, 450);
        setTimeout(() => { subscribeYtIframe(ytEl); syncYtCaptions(ytEl); }, 1300);
      };
      ytEl.onload = bindYt;
      setTimeout(bindYt, 300);
    }

    const inp = document.getElementById('wp-inp');
    if (inp) {
      inp.onkeydown = (ev) => {
        if (ev.key === 'Enter') loadWatchPartyUrl(inp.value);
      };
      inp.onpaste = () => {
        setTimeout(() => {
          const cand = extractUrlCandidate(inp.value);
          if (cand && cand !== inp.value) inp.value = cand;
        }, 0);
      };
    }
  }

  // ═══════════════════════════════════════════════════════════
  // 5. APPEL VOCAL P2P CHIFFRÉ (WebRTC DTLS-SRTP + E2EE SIGNAL)
  // ═══════════════════════════════════════════════════════════
  const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
  const call = {
    state: 'idle', // idle | calling | incoming | active
    pc: null,
    localStream: null,
    remoteAudio: null,
    peerId: '',
    peerName: '',
    muted: false,
    startedAt: 0,
    timer: 0,
    ringTimer: 0,
    pendingOffer: null,
  };

  function playRingTone() {
    stopRingTone();
    const beep = () => {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const ac = new AC();
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, ac.currentTime);
        osc.frequency.setValueAtTime(659.25, ac.currentTime + 0.14);
        gain.gain.setValueAtTime(0.06, ac.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.45);
        osc.connect(gain);
        gain.connect(ac.destination);
        osc.start();
        osc.stop(ac.currentTime + 0.48);
        setTimeout(() => { try { ac.close?.(); } catch {} }, 600);
      } catch {}
    };
    beep();
    call.ringTimer = setInterval(beep, 2200);
  }

  function stopRingTone() {
    if (call.ringTimer) {
      clearInterval(call.ringTimer);
      call.ringTimer = 0;
    }
  }

  function cleanupCall() {
    stopRingTone();
    if (call.timer) { clearInterval(call.timer); call.timer = 0; }
    try { call.pc?.close(); } catch {}
    call.pc = null;
    if (call.localStream) {
      call.localStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      call.localStream = null;
    }
    if (call.remoteAudio) {
      try { call.remoteAudio.pause(); call.remoteAudio.srcObject = null; } catch {}
      call.remoteAudio.remove();
      call.remoteAudio = null;
    }
    call.state = 'idle';
    call.muted = false;
    call.startedAt = 0;
    call.pendingOffer = null;
    call.peerId = '';
    call.peerName = '';
    renderCallOverlay();
  }

  async function ensureCallPc(peerId) {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    call.pc = pc;
    pc.onicecandidate = (e) => {
      if (e.candidate) {
        sendSignal('call', { type: 'ice', candidate: e.candidate.toJSON(), to: peerId });
      }
    };
    pc.ontrack = (e) => {
      if (!call.remoteAudio) {
        const a = document.createElement('audio');
        a.autoplay = true;
        a.playsInline = true;
        document.body.appendChild(a);
        call.remoteAudio = a;
      }
      call.remoteAudio.srcObject = e.streams[0];
      call.remoteAudio.play?.().catch(() => {});
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        if (!call.startedAt) call.startedAt = Date.now();
        call.state = 'active';
        stopRingTone();
        if (!call.timer) {
          call.timer = setInterval(() => {
            const el = document.getElementById('call-dur');
            if (el && call.startedAt) {
              const s = Math.floor((Date.now() - call.startedAt) / 1000);
              el.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
            }
          }, 1000);
        }
        renderCallOverlay();
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (call.state !== 'idle') {
          toast('Appel terminé.');
          cleanupCall();
        }
      } else if (pc.connectionState === 'disconnected') {
        // Petite grâce avant de couper lors d'un basculement Wi-Fi ↔ 4G/5G
        setTimeout(() => {
          if (call.pc === pc && pc.connectionState === 'disconnected' && call.state !== 'idle') {
            toast('Connexion perdue, appel terminé.');
            cleanupCall();
          }
        }, 4500);
      }
    };
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    call.localStream = stream;
    stream.getTracks().forEach((tr) => pc.addTrack(tr, stream));
    return pc;
  }

  async function startCall() {
    if (call.state !== 'idle') return;
    if (typeof RTCPeerConnection === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return toast('Appels vocaux non pris en charge sur ce navigateur.');
    }
    const g = ctx?.getState?.();
    if (!g) return;
    const me = ctx?.getMe?.();
    const other = (g.players || []).find((p) => p.id !== me);
    call.peerName = other?.name || 'Ton duo';
    call.peerId = other?.id || '';
    call.state = 'calling';
    renderCallOverlay();
    try {
      const pc = await ensureCallPc(call.peerId);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await sendSignal('call', { type: 'offer', sdp: offer.sdp, to: call.peerId, callerName: ctx?.getMyName?.() || '' });
    } catch (e) {
      toast(e?.name === 'NotAllowedError' ? 'Autorise le micro pour appeler.' : 'Impossible de démarrer l’appel.');
      cleanupCall();
    }
  }

  async function acceptCall() {
    if (call.state !== 'incoming' || !call.pendingOffer) return;
    stopRingTone();
    call.state = 'active';
    renderCallOverlay();
    try {
      const pc = await ensureCallPc(call.peerId);
      await pc.setRemoteDescription({ type: 'offer', sdp: call.pendingOffer.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await sendSignal('call', { type: 'answer', sdp: answer.sdp, to: call.peerId });
    } catch {
      toast('Impossible de répondre à l’appel.');
      cleanupCall();
    }
  }

  function declineCall() {
    sendSignal('call', { type: 'hangup', to: call.peerId });
    cleanupCall();
  }

  function toggleMuteCall() {
    if (!call.localStream) return;
    call.muted = !call.muted;
    call.localStream.getAudioTracks().forEach((t) => { t.enabled = !call.muted; });
    renderCallOverlay();
  }

  async function handleCallSignal(msg, fromPid) {
    const me = ctx?.getMe?.();
    if (!msg || fromPid === me) return;
    if (msg.to && msg.to !== me) return;
    if (msg.type === 'offer') {
      if (call.state !== 'idle') {
        sendSignal('call', { type: 'busy', to: fromPid });
        return;
      }
      const g = ctx?.getState?.();
      const sender = g?.players?.find((p) => p.id === fromPid);
      call.state = 'incoming';
      call.peerId = fromPid;
      call.peerName = sender?.name || msg.callerName || 'Ton duo';
      call.pendingOffer = { sdp: msg.sdp };
      playRingTone();
      renderCallOverlay();
    } else if (msg.type === 'answer' && call.pc && call.state === 'calling') {
      try {
        await call.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
        call.state = 'active';
        renderCallOverlay();
      } catch {}
    } else if (msg.type === 'ice' && call.pc && msg.candidate) {
      try { await call.pc.addIceCandidate(msg.candidate); } catch {}
    } else if (msg.type === 'hangup' || msg.type === 'busy') {
      if (msg.type === 'busy') toast('Ligne occupée.');
      else if (call.state !== 'idle') toast('Appel terminé.');
      cleanupCall();
    }
  }

  function renderCallOverlay() {
    let ov = document.getElementById('duova-call-ov');
    if (call.state === 'idle') {
      ov?.remove();
      return;
    }
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'duova-call-ov';
      ov.className = 'call-ov';
      document.body.appendChild(ov);
    }
    const statusTxt = call.state === 'incoming'
      ? 'Appel vocal chiffré entrant…'
      : call.state === 'calling'
        ? 'Appel en cours…'
        : (call.startedAt ? 'Connecté · DTLS-SRTP' : 'Connexion audio…');
    const durStr = call.startedAt ? (() => {
      const s = Math.floor((Date.now() - call.startedAt) / 1000);
      return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    })() : '00:00';
    const actions = call.state === 'incoming'
      ? `<button class="call-btn ok" data-fx="call-accept">Répondre</button><button class="call-btn end" data-fx="call-hangup">Refuser</button>`
      : `<button class="call-btn${call.muted ? ' muted' : ''}" data-fx="call-mute">${call.muted ? 'Micro coupé' : 'Micro'}</button><button class="call-btn" data-fx="open-safety">Empreinte</button><button class="call-btn end" data-fx="call-hangup">Raccrocher</button>`;
    ov.innerHTML = `<div class="call-card"><div class="call-pulse"></div><div class="call-info"><span class="call-lock">🔒 Appel chiffré de bout en bout</span><b>${esc(call.peerName || 'Duo')}</b><span class="call-st">${esc(statusTxt)}${call.state === 'active' ? ` · <span id="call-dur">${durStr}</span>` : ''}</span></div><div class="call-acts">${actions}</div></div>`;
  }

  // ═══════════════════════════════════════════════════════════
  // 6. SAFETY NUMBER (EMPREINTE CRYPTOGRAPHIQUE) + ROTATION CLÉS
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
    if (clean === secState.sn.qr || normDigits === mineDigits) {
      markSafetyVerified();
    } else {
      toast('Les empreintes ne correspondent pas !');
    }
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

      // 1. Publie l'enveloppe de transition chiffrée avec l'ancienne clé pour que le partenaire bascule sans coupure
      await ctx.mutateRoom((st) => {
        st.keyRotation = notice;
        st.keyRotateDays = secState.rotateDays;
        st.msgs = st.msgs || [];
        st.msgs.push({
          id: 'kr_' + Date.now(),
          k: 'sys',
          t: `Clé de session renouvelée (génération #${nextGen}).`,
          ts: Date.now(),
        });
      });

      // 2. Bascule immédiatement la clé locale et supprime l'ancienne empreinte vérifiée
      ctx.setRoomKey(code, nextKey);
      lsDel(snVerifyKey(code));

      // 3. Re-chiffre le salon avec la nouvelle clé (Forward Secrecy) et efface la clé de transition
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

  async function handleIncomingState(g, code) {
    if (!g || !code) return;
    // Migration silencieuse lors d'une rotation de clé initiée par l'autre membre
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

    // Synchronise le chat en direct dans la Grande Salle Watch Party
    if (wp.open && wp.hall) renderWpHallChat();

    // Synchronise le widget d'écran d'accueil Android si présent
    syncAndroidWidget(g, code);
  }

  // ═══════════════════════════════════════════════════════════
  // 7. ÉCRAN DISCRET / CAMÉLÉON (CALCULATRICE / NOTES / MÉTÉO)
  // ═══════════════════════════════════════════════════════════
  const STEALTH_KEY = 'aov_stealth_preset';
  const origTitle = document.title;
  const origFavicon = document.querySelector('link[rel="icon"]')?.getAttribute('href') || '/icon.svg';
  const stealth = {
    active: false,
    preset: lsGet(STEALTH_KEY, 'calc'), // 'calc' | 'notes' | 'meteo'
    calcExpr: '0',
    calcDone: false,
    taps: 0,
    tapTimer: 0,
  };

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
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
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
      if (tk === '(') {
        idx++;
        const v = parseAdd();
        if (tokens[idx] === ')') idx++;
        return v;
      }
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
      if (stealth.calcExpr === '0000') {
        toggleStealth(false);
        return;
      }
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



  // ═══════════════════════════════════════════════════════════
  // 8. SYNCHRONISATION WIDGET ANDROID D'ÉCRAN D'ACCUEIL
  // ═══════════════════════════════════════════════════════════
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

  // ═══════════════════════════════════════════════════════════
  // RENDU DES FEUILLES MODALES (STICKERS / SÉCURITÉ / CAMÉLÉON)
  // ═══════════════════════════════════════════════════════════
  function renderOverlay() {
    const root = ensureRoot();
    if (stkState.open) {
      const dlIds = getDownloadedPackIds();
      const customList = getCustomStickers();
      let body = '';
      if (stkState.tab === 'store') {
        const packs = stkState.catalog || CURATED_PACK_FALLBACK;
        body = stkState.loading
          ? '<p class="mut" style="padding:24px;text-align:center">Chargement des packs…</p>'
          : `<div class="stk-store">
              ${packs.map((p) => {
                const localPack = getDownloadedPack(p.id);
                const localCount = localPack?.stickers?.length || 0;
                const isBusy = stkState.downloading === p.id;
                const previews = (p.previews?.length ? p.previews : (localPack?.stickers || []).slice(0, 4).map((s) => s.dataUrl));
                const animBadge = p.animatedCount > 0 ? `<span class="stk-anim-badge">Animé</span>` : '';
                return `<div class="stk-pack-card">
                  ${previews.length ? `<div class="stk-prev">${previews.map((src) => `<img src="${esc(src)}" alt="" loading="lazy">`).join('')}</div>` : ''}
                  <div class="stk-meta">
                    <div class="stk-title-row"><b>${esc(p.name)}</b>${animBadge}</div>
                    <span>${localCount ? `${localCount} stickers prêts dans « Mes packs »` : `${p.count || 0} stickers${p.bytes ? ` · ${p.bytes >= 1048576 ? (p.bytes / 1048576).toFixed(1) + ' Mo' : Math.max(1, Math.round(p.bytes / 1024)) + ' Ko'}` : ''}`}</span>
                  </div>
                  <div class="stk-act">
                    ${localCount ? `<button class="btn primary sm" data-fx="stk-open-pack:${esc(p.id)}">Ouvrir</button><button class="link sm" data-fx="stk-rm:${esc(p.id)}">Retirer</button>` : `<button class="btn primary sm" data-fx="stk-dl:${esc(p.id)}"${isBusy ? ' disabled' : ''}>${isBusy ? 'Ajout…' : 'Télécharger'}</button>`}
                  </div>
                </div>`;
              }).join('')}
            </div>`;
      } else {
        const tabs = dlIds.map((id) => {
          const pk = getDownloadedPack(id);
          return `<button class="stk-ptab${stkState.activePack === id ? ' on' : ''}" data-fx="stk-open-pack:${esc(id)}">${esc(pk?.name || id)}</button>`;
        }).join('') + `<button class="stk-ptab${stkState.activePack === 'custom' ? ' on' : ''}" data-fx="stk-open-pack:custom">Perso (${customList.length})</button>`;
        let items = [];
        if (stkState.activePack === 'custom') items = customList;
        else items = getDownloadedPack(stkState.activePack)?.stickers || [];
        body = `<div class="stk-ptabs">${tabs}</div>` +
          (items.length
            ? `<div class="stk-grid">${items.map((it) => `<button class="stk-item" data-fx="stk-send:${esc(stkState.activePack)}|${esc(it.id)}" title="${esc(it.label || '')}"><img src="${esc(it.dataUrl)}" alt="${esc(it.label || 'Sticker')}" loading="lazy"></button>`).join('')}</div>`
            : `<div class="stk-empty"><p class="mut">Aucun sticker ici pour le moment.</p><button class="btn primary sm" data-fx="stk-tab:store">Voir les 6 packs</button></div>`) +
          `<div class="stk-foot"><button type="button" class="btn sm stk-imp-btn" data-fx="stk-imp-pack:${esc(stkState.activePack)}">Importer des images perso (.webp / .png / .gif)</button></div>`;
      }
      root.innerHTML = `<div class="fx-backdrop" data-fx="fx-close"><div class="fx-sheet stk-sheet" data-stop="1"><div class="fx-hd"><b>Stickers</b><div class="fx-tabs"><button class="${stkState.tab === 'send' ? 'on' : ''}" data-fx="stk-tab:send">Mes packs</button><button class="${stkState.tab === 'store' ? 'on' : ''}" data-fx="stk-tab:store">6 packs</button></div><button class="ibtn" data-fx="fx-close" aria-label="Fermer">✕</button></div>${body}<input type="file" accept="image/webp,image/png,image/gif,image/*" multiple id="duova-stk-file" hidden></div></div>`;
      return;
    }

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
      return;
    }

    root.innerHTML = '';
  }

  function openStealthSettings() {
    secState.open = 'stealth';
    renderOverlay();
  }

  // Délégation des clics `data-fx`
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-fx]');
    if (!el) return;
    const raw = el.dataset.fx || '';
    const colon = raw.indexOf(':');
    const act = colon < 0 ? raw : raw.slice(0, colon);
    const arg = colon < 0 ? '' : raw.slice(colon + 1);
    if (act === 'fx-close') {
      if (el.classList.contains('fx-backdrop') && e.target !== el) return;
      stkState.open = false;
      secState.open = null;
      renderOverlay();
    } else if (act === 'stk-tab') {
      stkState.tab = arg;
      if (arg === 'store' && !stkState.catalog) fetchStickerCatalog();
      renderOverlay();
    } else if (act === 'stk-dl') downloadStickerPack(arg);
    else if (act === 'stk-rm') removeStickerPack(arg);
    else if (act === 'stk-imp-pack') {
      stkState.importTarget = arg || 'custom';
      document.getElementById('duova-stk-file')?.click();
    }
    else if (act === 'stk-open-pack') { stkState.activePack = arg; stkState.tab = 'send'; renderOverlay(); }
    else if (act === 'stk-send') {
      const [pid, sid] = arg.split('|');
      const items = pid === 'custom' ? getCustomStickers() : (getDownloadedPack(pid)?.stickers || []);
      const found = items.find((x) => x.id === sid);
      if (found) {
        stkState.open = false;
        renderOverlay();
        ctx?.sendSticker?.(found.dataUrl, found.label || 'Sticker');
      }
    } else if (act === 'wp-pick') {
      document.getElementById('wp-file')?.click();
    } else if (act === 'wp-paste') {
      const inp = document.getElementById('wp-inp');
      const applyPasted = (raw) => {
        const cleaned = extractUrlCandidate(raw);
        if (!cleaned) return false;
        if (inp) { inp.value = cleaned; inp.focus(); }
        return true;
      };
      const tryFallbackPaste = () => {
        if (inp) {
          inp.focus();
          try { inp.select?.(); } catch {}
          let ok = false;
          try { ok = Boolean(document.execCommand?.('paste')); } catch {}
          if (ok) {
            setTimeout(() => {
              if (inp.value && applyPasted(inp.value)) return;
              toast('Appuie dans le champ puis « Coller ».');
            }, 40);
            return;
          }
        }
        toast('Appuie dans le champ puis « Coller ».');
      };
      if (typeof window.DuovaNative?.readClipboard === 'function') {
        try {
          const nativeTxt = String(window.DuovaNative.readClipboard() || '').trim();
          if (applyPasted(nativeTxt)) return;
        } catch {}
      }
      if (navigator.clipboard?.readText) {
        navigator.clipboard.readText().then((txt) => {
          if (applyPasted(txt)) return;
          if (!String(txt || '').trim()) {
            inp?.focus();
            toast('Presse-papiers vide.');
          } else {
            tryFallbackPaste();
          }
        }).catch(() => tryFallbackPaste());
      } else {
        tryFallbackPaste();
      }
    } else if (act === 'wp-load') {
      loadWatchPartyUrl(document.getElementById('wp-inp')?.value || '');
    } else if (act === 'wp-hall-toggle') {
      wp.hall = !wp.hall;
      wp.minimized = false;
      wp.landscape = false;
      wp.settingsOpen = false;
      try { screen.orientation?.unlock?.(); } catch {}
      const b = document.getElementById('duova-wp-box');
      b?.classList.remove('is-min', 'is-landscape', 'is-hud-hidden');
      b?.classList.toggle('is-hall', wp.hall);
      syncWpSettingsPop();
      renderWpViewers();
      if (wp.hall) {
        renderWpHallChat();
        syncWpTitleMarquee();
      }
      updateWpAmbilight({ drawNow: true });
      setTimeout(syncWpAmbilightRect, 140);
      setTimeout(syncWpAmbilightRect, 320);
    } else if (act === 'wp-hall-chat-toggle') {
      wp.hallChatOpen = !wp.hallChatOpen;
      document.getElementById('duova-wp-box')?.classList.toggle('is-chat-collapsed', !wp.hallChatOpen);
      const tgl = document.querySelector('#duova-wp-box [data-fx="wp-hall-chat-toggle"]');
      if (tgl) tgl.setAttribute('aria-expanded', wp.hallChatOpen ? 'true' : 'false');
      syncWpTitleMarquee();
      requestAnimationFrame(syncWpAmbilightRect);
      setTimeout(syncWpAmbilightRect, 180);
    } else if (act === 'wp-hall-send') {
      submitWpHallChat();
    } else if (act === 'wp-hall-stickers') {
      openStickers();
    } else if (act === 'wp-hall-more-reacts') {
      wp.hallMoreReacts = !wp.hallMoreReacts;
      const deck = document.querySelector('#duova-wp-box .wp-deck');
      const existing = deck?.querySelector('.wp-reacts-extra');
      if (!wp.hallMoreReacts) existing?.remove();
      else if (deck && !existing) {
        const reactsBar = deck.querySelector('.wp-reacts');
        reactsBar?.insertAdjacentHTML('afterend', `<div class="wp-reacts-extra">${['🥰', '🎉', '🤩', '😭'].map((em) => `<button type="button" data-fx="wp-react:${em}" aria-label="Envoyer ${em}">${em}</button>`).join('')}</div>`);
      }
    } else if (act === 'wp-min') {
      wp.minimized = true;
      wp.hall = false;
      wp.landscape = false;
      wp.settingsOpen = false;
      try { screen.orientation?.unlock?.(); } catch {}
      const b = document.getElementById('duova-wp-box');
      b?.classList.add('is-min');
      b?.classList.remove('is-landscape', 'is-hall');
      syncWpSettingsPop();
      updateWpAmbilight();
      const rb = document.getElementById('wp-rot-btn');
      if (rb) rb.innerHTML = WP_ICO.full;
    } else if (act === 'wp-expand') {
      if (!wp.minimized) return;
      wp.minimized = false;
      document.getElementById('duova-wp-box')?.classList.remove('is-min');
      updateWpAmbilight({ drawNow: true });
      setTimeout(syncWpAmbilightRect, 180);
    } else if (act === 'wp-land') {
      wp.landscape = !wp.landscape;
      wp.minimized = false;
      wp.settingsOpen = false;
      wp.hudVisible = true;
      const b = document.getElementById('duova-wp-box');
      b?.classList.remove('is-min', 'is-hud-hidden');
      b?.classList.toggle('is-landscape', wp.landscape);
      syncWpSettingsPop();
      const rb = document.getElementById('wp-rot-btn');
      if (rb) {
        rb.innerHTML = wp.landscape ? WP_ICO.unrotate : WP_ICO.full;
        rb.setAttribute('aria-label', wp.landscape ? 'Quitter le plein écran' : 'Plein écran');
      }
      kickWpHud(wp.landscape && wp.playing);
      updateWpAmbilight({ drawNow: true });
      try {
        if (wp.landscape) screen.orientation?.lock?.('landscape')?.catch?.(() => {});
        else screen.orientation?.unlock?.();
      } catch {}
    } else if (act === 'wp-pos') {
      wp.dockBottom = !wp.dockBottom;
      wp.settingsOpen = false;
      document.getElementById('duova-wp-box')?.classList.toggle('is-bottom', wp.dockBottom);
      syncWpSettingsPop();
      requestAnimationFrame(syncWpAmbilightRect);
      setTimeout(syncWpAmbilightRect, 160);
    } else if (act === 'wp-settings') {
      wp.settingsOpen = !wp.settingsOpen;
      syncWpSettingsPop();
      if (wp.settingsOpen) kickWpHud(false);
    } else if (act === 'wp-mute') {
      wp.muted = !wp.muted;
      if (!wp.muted && wp.volume === 0) wp.volume = 80;
      applyWpVolumeAndRate();
      renderWatchStatus();
    } else if (act === 'wp-setrate') {
      const nextR = Number(arg) || 1;
      wp.rate = nextR;
      applyWpVolumeAndRate();
      renderWatchStatus();
    } else if (act === 'wp-cc') {
      wp.cc = !wp.cc;
      try { localStorage.setItem('duova_wp_cc', wp.cc ? '1' : '0'); } catch {}
      syncYtCaptions(document.getElementById('wp-yt'));
      renderWatchStatus();
      toast(wp.cc ? 'Sous-titres activés (pour toi).' : 'Sous-titres désactivés (pour toi).');
    } else if (act === 'wp-amb') {
      wp.ambilight = !wp.ambilight;
      try { localStorage.setItem('duova_wp_amb', wp.ambilight ? '1' : '0'); } catch {}
      updateWpAmbilight({ drawNow: true });
      toast(wp.ambilight ? 'Ambilight activé.' : 'Ambilight désactivé.');
    } else if (act === 'wp-rate') {
      const idx = WP_RATES.indexOf(wp.rate);
      wp.rate = WP_RATES[(idx + 1) % WP_RATES.length];
      applyWpVolumeAndRate();
      renderWatchStatus();
    } else if (act === 'wp-full') {
      const media = document.getElementById('wp-media');
      if (media?.requestFullscreen) media.requestFullscreen().catch(() => {});
      else if (media?.webkitEnterFullscreen) try { media.webkitEnterFullscreen(); } catch {}
    } else if (act === 'wp-close') {
      clearWpLocalMedia(true);
      stopWpTimers();
      try { screen.orientation?.unlock?.(); } catch {}
      wp.open = false; wp.minimized = false; wp.hall = false; wp.hallMoreReacts = false; wp.landscape = false; wp.settingsOpen = false; wp.url = ''; wp.kind = ''; wp.title = ''; wp.embedId = ''; wp.loadingRemote = false; wp.uploading = ''; wp.uploadPct = 0; wp.playing = false; wp.duration = 0; wp.portrait = false; wp.aspect = 0; wp.time = 0; wp.ytPrevTime = 0; wp.pendingYtStart = 0; wp.pendingYtPlay = false; wp.ytStarted = false; wp.ytNeedTap = false; wp.ambColors = null; wp.ambImgId = ''; wp.ambPaletteId = ''; wp.ambTainted = false;
      wp.viewers.clear();
      sendSignal('watch', { action: 'leave' });
      renderWatchOverlay();
    } else if (act === 'wp-change') {
      clearWpLocalMedia(true);
      try { screen.orientation?.unlock?.(); } catch {}
      wp.landscape = false; wp.settingsOpen = false; wp.hallMoreReacts = false; wp.url = ''; wp.kind = ''; wp.title = ''; wp.embedId = ''; wp.loadingRemote = false; wp.uploading = ''; wp.uploadPct = 0; wp.playing = false; wp.duration = 0; wp.portrait = false; wp.aspect = 0; wp.time = 0; wp.ytPrevTime = 0; wp.pendingYtStart = 0; wp.pendingYtPlay = false; wp.ytStarted = false; wp.ytNeedTap = false; wp.ambColors = null; wp.ambImgId = ''; wp.ambPaletteId = ''; wp.ambTainted = false;
      renderWatchOverlay();
    } else if (act === 'wp-sync-req') {
      wp.settingsOpen = false;
      sendSignal('watch', { action: 'sync_req' });
      toast('Synchronisation envoyée.');
      syncWpSettingsPop();
    } else if (act === 'wp-toggle') {
      const media = document.getElementById('wp-media');
      const next = !wp.playing;
      const t = media ? media.currentTime : wp.time;
      wp.playing = next;
      wp.time = t;
      if (media) { if (next) media.play?.().catch(() => {}); else media.pause?.(); }
      else {
        const iframe = document.getElementById('wp-yt');
        postYtCmd(iframe, next ? 'playVideo' : 'pauseVideo', []);
        if (next) armYtFirstTapCheck();
      }
      suppressWp(650);
      wp.lastSyncAt = Date.now();
      sendSignal('watch', { action: next ? 'play' : 'pause', time: t });
      updateWpShieldState();
      renderWatchStatus();
      kickWpHud(next);
    } else if (act === 'wp-back' || act === 'wp-fwd') {
      const delta = act === 'wp-fwd' ? 10 : -10;
      const media = document.getElementById('wp-media');
      const nextT = Math.max(0, (media ? media.currentTime : wp.time) + delta);
      wp.time = nextT;
      wp.ytPrevTime = nextT;
      if (media) { try { media.currentTime = nextT; } catch {} }
      else {
        const iframe = document.getElementById('wp-yt');
        postYtCmd(iframe, 'seekTo', [nextT, true]);
      }
      suppressWp(650);
      wp.lastSyncAt = Date.now();
      sendSignal('watch', { action: 'seek', time: nextT });
      showWpSeekRipple(delta > 0 ? 'right' : 'left', delta > 0 ? '+10 s' : '−10 s');
      renderWatchStatus();
      kickWpHud(wp.playing);
    } else if (act === 'wp-react') {
      const myName = ctx?.getMyName?.() || '';
      spawnWpReaction(arg, true, myName);
      sendSignal('watch', { action: 'react', em: arg, name: myName });
    } else if (act === 'call-accept') acceptCall();
    else if (act === 'call-hangup') declineCall();
    else if (act === 'call-mute') toggleMuteCall();
  });

  document.addEventListener('change', (e) => {
    const inp = e.target;
    if (inp?.id === 'wp-file' && inp.files?.[0]) {
      const f = inp.files[0];
      inp.value = '';
      uploadWatchPartyFile(f);
    } else if (inp?.id === 'duova-stk-file' && inp.files?.length) {
      const list = Array.from(inp.files);
      inp.value = '';
      handleCustomStickerFiles(list, stkState.importTarget);
    }
  });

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
      if (!ev || targetRoom !== ctx?.getRoom?.()) return;
      const rkey = ctx?.getRoomKey?.(targetRoom);
      if (!rkey || typeof window.decryptSignalPayload !== 'function') return;
      const data = await window.decryptSignalPayload(ev.env, rkey);
      if (!data) return;
      if (ev.kind === 'call') handleCallSignal(data, ev.from);
      else if (ev.kind === 'watch') {
        if (ev.from !== ctx?.getMe?.()) applyWpMediaAction(data, ev.from);
      }
    },
    onRoomLeave() {
      if (call.state !== 'idle') cleanupCall();
      if (wp.open) {
        sendSignal('watch', { action: 'leave' });
        clearWpLocalMedia(false);
        stopWpTimers();
        try { screen.orientation?.unlock?.(); } catch {}
        wp.open = false; wp.minimized = false; wp.hall = false; wp.hallMoreReacts = false; wp.landscape = false; wp.settingsOpen = false;
        wp.url = ''; wp.kind = ''; wp.title = ''; wp.embedId = ''; wp.playing = false; wp.duration = 0; wp.time = 0;
        wp.ytPrevTime = 0; wp.pendingYtStart = 0; wp.pendingYtPlay = false; wp.ytStarted = false; wp.ytNeedTap = false; wp.seeking = false;
        wp.viewers.clear();
        renderWatchOverlay();
      }
    },
  };
})();
