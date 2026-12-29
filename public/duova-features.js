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
    rate: 1,
    time: 0,
    duration: 0,
    reactions: [],
    suppress: false,
    lastSyncAt: 0,
  };

  const WP_RATES = [1, 1.25, 1.5, 2];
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

  function parseWatchUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    let u;
    try { u = new URL(s); } catch { return null; }
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
      let id = '';
      if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
      else if (u.pathname.startsWith('/embed/')) id = u.pathname.split('/')[2] || '';
      else if (u.pathname.startsWith('/shorts/')) id = u.pathname.split('/')[2] || '';
      else id = u.searchParams.get('v') || '';
      if (/^[A-Za-z0-9_-]{6,16}$/.test(id)) {
        const origin = encodeURIComponent(location.origin);
        return {
          kind: 'youtube',
          embedId: id,
          url: `https://www.youtube-nocookie.com/embed/${id}?enablejsapi=1&rel=0&playsinline=1&origin=${origin}`,
        };
      }
      return null;
    }
    if (/\.(mp3|m4a|ogg|wav|aac)(\?|$)/i.test(u.pathname + u.search)) {
      return { kind: 'audio', embedId: '', url: u.href };
    }
    return { kind: 'video', embedId: '', url: u.href };
  }

  function spawnWpReaction(em, fromMe) {
    const rid = 'wr_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const x = 12 + Math.round(Math.random() * 76);
    const layer = document.querySelector('#duova-wp-box .wp-react-layer');
    // Ajout direct dans le DOM : ne jamais recréer l'iframe/vidéo (évite l'écran blanc et le retour à 0:00)
    if (layer) {
      while (layer.children.length >= 16) layer.firstElementChild?.remove();
      const span = document.createElement('span');
      span.className = 'wp-float';
      span.dataset.wpr = rid;
      span.style.left = `${x}%`;
      span.textContent = em;
      if (fromMe) span.classList.add('is-me');
      layer.appendChild(span);
      setTimeout(() => { span.remove(); }, 2200);
    }
  }

  function applyWpMediaAction(msg) {
    if (!msg) return;
    const media = document.getElementById('wp-media');
    const iframe = document.getElementById('wp-yt');
    wp.suppress = true;
    setTimeout(() => { wp.suppress = false; }, 450);

    if (msg.action === 'load') {
      const parsed = parseWatchUrl(msg.url);
      if (!parsed) return;
      clearWpLocalMedia(false);
      wp.open = true;
      wp.url = parsed.url;
      wp.kind = parsed.kind;
      wp.embedId = parsed.embedId;
      wp.playing = Boolean(msg.playing);
      wp.time = Number(msg.time) || 0;
      renderWatchOverlay();
      return;
    }
    if (msg.action === 'load_media') {
      downloadWatchPartyMedia(msg);
      return;
    }
    if (msg.action === 'close') {
      clearWpLocalMedia(false);
      wp.open = false;
      wp.minimized = false;
      wp.url = '';
      wp.kind = '';
      wp.title = '';
      wp.embedId = '';
      wp.loadingRemote = false;
      wp.uploading = '';
      wp.uploadPct = 0;
      wp.playing = false;
      wp.duration = 0;
      wp.time = 0;
      renderWatchOverlay();
      return;
    }
    if (msg.action === 'react' && typeof msg.em === 'string') {
      spawnWpReaction(msg.em.slice(0, 8), false);
      return;
    }
    if (msg.action === 'sync_req' && wp.open && (wp.url || wp.mediaId)) {
      const t = media ? media.currentTime : wp.time;
      if (wp.mediaId) {
        sendSignal('watch', { action: 'load_media', mediaId: wp.mediaId, mime: wp.mime || undefined, kind: wp.kind, title: wp.title || undefined, playing: wp.playing, time: t });
      } else {
        sendSignal('watch', { action: 'load', url: wp.url, playing: wp.playing, time: t });
      }
      return;
    }
    if (msg.action === 'play' || msg.action === 'pause' || msg.action === 'seek') {
      const t = Number(msg.time) || 0;
      wp.time = t;
      if (msg.action === 'play') wp.playing = true;
      if (msg.action === 'pause') wp.playing = false;
      if (media) {
        if (Math.abs((media.currentTime || 0) - t) > 1.2) {
          try { media.currentTime = t; } catch {}
        }
        if (msg.action === 'play') media.play?.().catch(() => {});
        if (msg.action === 'pause') media.pause?.();
      } else if (iframe && iframe.contentWindow) {
        if (msg.action === 'play') iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), 'https://www.youtube-nocookie.com');
        if (msg.action === 'pause') iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }), 'https://www.youtube-nocookie.com');
        if (msg.action === 'seek') iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'seekTo', args: [t, true] }), 'https://www.youtube-nocookie.com');
      }
      renderWatchStatus();
    }
  }

  function renderWatchStatus() {
    const st = document.getElementById('wp-status');
    if (st) st.textContent = wp.uploading || (wp.playing ? 'En lecture' : 'En pause');
    const dot = document.getElementById('wp-live-dot');
    if (dot) dot.classList.toggle('on', Boolean(wp.playing));
    const pp = document.getElementById('wp-playbtn');
    if (pp) {
      pp.innerHTML = wp.playing ? WP_ICO.pause : WP_ICO.play;
      pp.setAttribute('aria-label', wp.playing ? 'Pause' : 'Lecture');
    }
    const prog = document.getElementById('wp-prog-bar');
    if (prog && wp.uploadPct > 0) prog.style.width = `${wp.uploadPct}%`;
    const upWrap = document.getElementById('wp-up-wrap');
    if (upWrap) upWrap.hidden = !wp.uploading;
    const seek = document.getElementById('wp-seek');
    if (seek && wp.duration > 0) {
      seek.max = String(Math.round(wp.duration * 10) / 10);
      seek.value = String(Math.round(wp.time * 10) / 10);
      const pct = Math.max(0, Math.min(100, (wp.time / wp.duration) * 100));
      seek.style.setProperty('--wp-pct', `${pct}%`);
    }
    const tEl = document.getElementById('wp-time');
    if (tEl) tEl.textContent = `${fmtWpTime(wp.time)}${wp.duration > 0 ? ` / ${fmtWpTime(wp.duration)}` : ''}`;
    const mBtn = document.getElementById('wp-mutebtn');
    if (mBtn) mBtn.innerHTML = wp.muted ? WP_ICO.mute : WP_ICO.vol;
    const rBtn = document.getElementById('wp-ratebtn');
    if (rBtn) rBtn.textContent = `${wp.rate}×`;
    const art = document.getElementById('wp-eq');
    if (art) art.classList.toggle('on', Boolean(wp.playing));
    const miniSt = document.getElementById('wp-mini-st');
    if (miniSt) miniSt.textContent = wp.uploading || (wp.playing ? 'En lecture' : 'En pause');
    const miniPlay = document.querySelector('#duova-wp-box .wp-mini-play');
    if (miniPlay) {
      miniPlay.innerHTML = wp.playing ? WP_ICO.pause : WP_ICO.play;
      miniPlay.setAttribute('aria-label', wp.playing ? 'Pause' : 'Lecture');
    }
  }

  function openWatchParty() {
    wp.open = true;
    wp.minimized = false;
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
    wp.duration = 0;
    wp.minimized = false;
    sendSignal('watch', { action: 'load', url: parsed.url, playing: false, time: 0 });
    renderWatchOverlay();
  }

  function renderWatchOverlay() {
    let box = document.getElementById('duova-wp-box');
    if (!wp.open) {
      box?.remove();
      return;
    }
    if (!box) {
      box = document.createElement('div');
      box.id = 'duova-wp-box';
      document.body.appendChild(box);
    }

    box.className = `wp-dock${wp.dockBottom ? ' is-bottom' : ''}${wp.minimized ? ' is-min' : ''}${wp.landscape ? ' is-landscape' : ''}`;
    const stageTitle = wp.title || (wp.kind === 'youtube' ? 'YouTube' : wp.kind === 'audio' ? 'Audio' : wp.kind === 'video' ? 'Vidéo' : 'Watch Party');
    const ytExtBtn = wp.url && wp.kind === 'youtube' && wp.embedId
      ? `<a class="wp-ibtn wp-hide-min" href="https://www.youtube.com/watch?v=${esc(wp.embedId)}" target="_blank" rel="noopener noreferrer" title="Ouvrir sur YouTube" aria-label="Ouvrir sur YouTube">${WP_ICO.ext}</a>`
      : '';
    const headerHtml = `<div class="wp-hd"><button type="button" class="wp-hd-expand" data-fx="wp-expand"><span class="wp-dot${wp.playing ? ' on' : ''}" id="wp-live-dot"></span><span class="wp-hd-txt"><b>${esc(wp.url ? stageTitle : 'Watch Party')}</b><span class="wp-lock-ico" title="Chiffré de bout en bout">${WP_ICO.lock}</span><span class="wp-mini-st" id="wp-mini-st">${esc(wp.uploading || (wp.playing ? 'En lecture' : 'En pause'))}</span></span></button>${wp.url ? `<button type="button" class="wp-ibtn wp-mini-play" data-fx="wp-toggle" aria-label="${wp.playing ? 'Pause' : 'Lecture'}">${wp.playing ? WP_ICO.pause : WP_ICO.play}</button>${ytExtBtn}<button type="button" class="wp-ibtn wp-hide-min" id="wp-rot-btn" data-fx="wp-land" title="Mode paysage" aria-label="Mode paysage">${wp.landscape ? WP_ICO.unrotate : WP_ICO.rotate}</button>` : ''}<button type="button" class="wp-ibtn wp-hide-min" data-fx="wp-min" title="Réduire" aria-label="Réduire">${WP_ICO.min}</button><button type="button" class="wp-ibtn" data-fx="wp-close" title="Fermer" aria-label="Fermer">${WP_ICO.close}</button></div>`;

    const uploadBarHtml = `<div class="wp-up-wrap" id="wp-up-wrap"${wp.uploading ? '' : ' hidden'}><div class="wp-up-track"><div class="wp-up-bar" id="wp-prog-bar" style="width:${wp.uploadPct || 0}%"></div></div></div>`;

    const reactLayer = `<div class="wp-react-layer"></div>`;

    const stageHtml = wp.loadingRemote
      ? `<div class="wp-stage is-loading"><span class="wp-spinner"></span><span>Déchiffrement…</span></div>`
      : !wp.url
        ? `<div class="wp-empty">
            <div class="wp-hero">
              <div class="wp-hero-ico">${WP_ICO.film}</div>
              <div><b>Regarder ensemble</b><p>Synchronisé à deux, avec réactions en direct.</p></div>
            </div>
            <input id="wp-file" type="file" accept="video/*,audio/*" hidden>
            <button type="button" class="wp-pick-card" data-fx="wp-pick">
              <span class="wp-pick-ico">${WP_ICO.upload}</span>
              <span class="wp-pick-txt"><b>Vidéo ou audio du téléphone</b><span>Max 38 Mo · chiffré &amp; temporaire</span></span>
            </button>
            <div class="wp-or">ou un lien</div>
            <div class="wp-form">
              <input id="wp-inp" type="url" placeholder="https://youtu.be/... ou .mp4" autocomplete="off">
              <button type="button" class="wp-paste-btn" data-fx="wp-paste">Coller</button>
              <button type="button" class="btn primary sm" data-fx="wp-load">OK</button>
            </div>
            <button type="button" class="wp-sync-btn" data-fx="wp-sync-req">${WP_ICO.sync}<span>Synchroniser</span></button>
          </div>`
        : wp.kind === 'youtube'
          ? `<div class="wp-stage"><iframe id="wp-yt" src="${esc(wp.url)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>${reactLayer}</div>`
          : wp.kind === 'audio'
            ? `<div class="wp-stage is-audio"><div class="wp-eq${wp.playing ? ' on' : ''}" id="wp-eq"><span></span><span></span><span></span><span></span><span></span></div><div class="wp-audio-name">${esc(stageTitle)}</div><audio id="wp-media" src="${esc(wp.url)}" preload="metadata"></audio>${reactLayer}</div>`
            : `<div class="wp-stage"><video id="wp-media" src="${esc(wp.url)}" playsinline preload="metadata"></video>${reactLayer}</div>`;

    const isDirect = Boolean(wp.url && wp.kind !== 'youtube');
    const seekHtml = isDirect
      ? `<div class="wp-seek-row"><input id="wp-seek" class="wp-seek" type="range" min="0" max="${wp.duration || 100}" step="0.1" value="${wp.time || 0}" style="--wp-pct:${wp.duration > 0 ? Math.min(100, (wp.time / wp.duration) * 100) : 0}%"><span class="wp-time" id="wp-time">${fmtWpTime(wp.time)}${wp.duration > 0 ? ` / ${fmtWpTime(wp.duration)}` : ''}</span></div>`
      : '';

    const controlsHtml = wp.url
      ? `<div class="wp-deck">${seekHtml}<div class="wp-ctrls"><div class="wp-transport"><button type="button" class="wp-skip" data-fx="wp-back" aria-label="Reculer 10 secondes">${WP_ICO.rew}<span>10</span></button><button type="button" class="wp-play-fab" id="wp-playbtn" data-fx="wp-toggle" aria-label="${wp.playing ? 'Pause' : 'Lecture'}">${wp.playing ? WP_ICO.pause : WP_ICO.play}</button><button type="button" class="wp-skip" data-fx="wp-fwd" aria-label="Avancer 10 secondes"><span>10</span>${WP_ICO.fwd}</button></div><span class="wp-st" id="wp-status">${esc(wp.uploading || (wp.playing ? 'Sync' : 'Pause'))}</span><div class="wp-tools">${isDirect ? `<button type="button" class="wp-chip-mini" id="wp-ratebtn" data-fx="wp-rate" title="Vitesse">${wp.rate}×</button><button type="button" class="wp-ibtn" id="wp-mutebtn" data-fx="wp-mute" aria-label="Son">${wp.muted ? WP_ICO.mute : WP_ICO.vol}</button>` : ''}<button type="button" class="wp-ibtn" data-fx="wp-change" title="Changer de vidéo" aria-label="Changer de vidéo">${WP_ICO.change}</button></div></div><div class="wp-reacts">${['❤️', '🔥', '😂', '👏', '😱', '🥰'].map((em) => `<button type="button" data-fx="wp-react:${em}">${em}</button>`).join('')}</div></div>`
      : '';

    box.innerHTML = `${headerHtml}${uploadBarHtml}${stageHtml}${controlsHtml}`;

    const media = document.getElementById('wp-media');
    if (media) {
      media.muted = wp.muted;
      media.playbackRate = wp.rate;
      media.onloadedmetadata = () => {
        wp.duration = Number.isFinite(media.duration) ? media.duration : 0;
        renderWatchStatus();
      };
      media.ontimeupdate = () => {
        wp.time = media.currentTime || 0;
        if (Number.isFinite(media.duration) && media.duration > 0) wp.duration = media.duration;
        renderWatchStatus();
      };
      media.onplay = () => {
        if (wp.suppress) return;
        wp.playing = true;
        wp.time = media.currentTime || 0;
        sendSignal('watch', { action: 'play', time: wp.time });
        renderWatchStatus();
      };
      media.onpause = () => {
        if (wp.suppress) return;
        wp.playing = false;
        wp.time = media.currentTime || 0;
        sendSignal('watch', { action: 'pause', time: wp.time });
        renderWatchStatus();
      };
      media.onseeked = () => {
        if (wp.suppress || Date.now() - wp.lastSyncAt < 350) return;
        wp.lastSyncAt = Date.now();
        wp.time = media.currentTime || 0;
        sendSignal('watch', { action: 'seek', time: wp.time });
      };
      media.onended = () => {
        wp.playing = false;
        renderWatchStatus();
      };
    }
    const seek = document.getElementById('wp-seek');
    if (seek && media) {
      seek.oninput = () => {
        const v = Number(seek.value) || 0;
        wp.time = v;
        renderWatchStatus();
      };
      seek.onchange = () => {
        const v = Number(seek.value) || 0;
        try { media.currentTime = v; } catch {}
        wp.time = v;
        wp.lastSyncAt = Date.now();
        sendSignal('watch', { action: 'seek', time: v });
        renderWatchStatus();
      };
    }
    const inp = document.getElementById('wp-inp');
    if (inp) {
      inp.onkeydown = (ev) => {
        if (ev.key === 'Enter') loadWatchPartyUrl(inp.value);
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
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
        if (call.state !== 'idle') {
          toast('Appel terminé.');
          cleanupCall();
        }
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
    const statusTxt = call.state === 'incoming' ? 'Appel vocal chiffré entrant…' : call.state === 'calling' ? 'Appel en cours…' : 'Connecté · DTLS-SRTP';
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
      navigator.clipboard?.readText?.().then((txt) => {
        const inp = document.getElementById('wp-inp');
        if (inp && txt) { inp.value = txt.trim(); inp.focus(); }
        else toast('Presse-papiers vide.');
      }).catch(() => toast('Colle le lien directement dans le champ.'));
    } else if (act === 'wp-load') {
      loadWatchPartyUrl(document.getElementById('wp-inp')?.value || '');
    } else if (act === 'wp-min') {
      wp.minimized = true;
      wp.landscape = false;
      try { screen.orientation?.unlock?.(); } catch {}
      const b = document.getElementById('duova-wp-box');
      b?.classList.add('is-min');
      b?.classList.remove('is-landscape');
      const rb = document.getElementById('wp-rot-btn');
      if (rb) rb.innerHTML = WP_ICO.rotate;
    } else if (act === 'wp-expand') {
      if (!wp.minimized) return;
      wp.minimized = false;
      document.getElementById('duova-wp-box')?.classList.remove('is-min');
    } else if (act === 'wp-land') {
      wp.landscape = !wp.landscape;
      wp.minimized = false;
      const b = document.getElementById('duova-wp-box');
      b?.classList.remove('is-min');
      b?.classList.toggle('is-landscape', wp.landscape);
      const rb = document.getElementById('wp-rot-btn');
      if (rb) {
        rb.innerHTML = wp.landscape ? WP_ICO.unrotate : WP_ICO.rotate;
        rb.setAttribute('aria-label', wp.landscape ? 'Quitter le paysage' : 'Mode paysage');
      }
      try {
        if (wp.landscape) screen.orientation?.lock?.('landscape')?.catch?.(() => {});
        else screen.orientation?.unlock?.();
      } catch {}
    } else if (act === 'wp-pos') {
      wp.dockBottom = !wp.dockBottom;
      document.getElementById('duova-wp-box')?.classList.toggle('is-bottom', wp.dockBottom);
    } else if (act === 'wp-mute') {
      const media = document.getElementById('wp-media');
      wp.muted = !wp.muted;
      if (media) media.muted = wp.muted;
      renderWatchStatus();
    } else if (act === 'wp-rate') {
      const idx = WP_RATES.indexOf(wp.rate);
      wp.rate = WP_RATES[(idx + 1) % WP_RATES.length];
      const media = document.getElementById('wp-media');
      if (media) media.playbackRate = wp.rate;
      renderWatchStatus();
    } else if (act === 'wp-full') {
      const media = document.getElementById('wp-media');
      if (media?.requestFullscreen) media.requestFullscreen().catch(() => {});
      else if (media?.webkitEnterFullscreen) try { media.webkitEnterFullscreen(); } catch {}
    } else if (act === 'wp-close') {
      clearWpLocalMedia(true);
      try { screen.orientation?.unlock?.(); } catch {}
      wp.open = false; wp.minimized = false; wp.landscape = false; wp.url = ''; wp.kind = ''; wp.title = ''; wp.embedId = ''; wp.loadingRemote = false; wp.uploading = ''; wp.uploadPct = 0; wp.playing = false; wp.duration = 0; wp.time = 0;
      sendSignal('watch', { action: 'close' });
      renderWatchOverlay();
    } else if (act === 'wp-change') {
      clearWpLocalMedia(true);
      try { screen.orientation?.unlock?.(); } catch {}
      wp.landscape = false; wp.url = ''; wp.kind = ''; wp.title = ''; wp.embedId = ''; wp.loadingRemote = false; wp.uploading = ''; wp.uploadPct = 0; wp.playing = false; wp.duration = 0; wp.time = 0;
      renderWatchOverlay();
    } else if (act === 'wp-sync-req') {
      sendSignal('watch', { action: 'sync_req' });
      toast('Demande de synchronisation envoyée.');
    } else if (act === 'wp-toggle') {
      const media = document.getElementById('wp-media');
      const next = !wp.playing;
      const t = media ? media.currentTime : wp.time;
      wp.playing = next;
      wp.time = t;
      if (media) { if (next) media.play?.().catch(() => {}); else media.pause?.(); }
      else {
        const iframe = document.getElementById('wp-yt');
        iframe?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: next ? 'playVideo' : 'pauseVideo', args: [] }), 'https://www.youtube-nocookie.com');
      }
      sendSignal('watch', { action: next ? 'play' : 'pause', time: t });
      renderWatchStatus();
    } else if (act === 'wp-back' || act === 'wp-fwd') {
      const delta = act === 'wp-fwd' ? 10 : -10;
      const media = document.getElementById('wp-media');
      const nextT = Math.max(0, (media ? media.currentTime : wp.time) + delta);
      wp.time = nextT;
      if (media) { try { media.currentTime = nextT; } catch {} }
      else {
        const iframe = document.getElementById('wp-yt');
        iframe?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: 'seekTo', args: [nextT, true] }), 'https://www.youtube-nocookie.com');
      }
      sendSignal('watch', { action: 'seek', time: nextT });
      renderWatchStatus();
    } else if (act === 'wp-react') {
      spawnWpReaction(arg, true);
      sendSignal('watch', { action: 'react', em: arg });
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
        if (ev.from !== ctx?.getMe?.()) applyWpMediaAction(data);
      }
    },
    onRoomLeave() {
      if (call.state !== 'idle') cleanupCall();
      if (wp.open) { wp.open = false; wp.url = ''; wp.playing = false; renderWatchOverlay(); }
    },
  };
})();
