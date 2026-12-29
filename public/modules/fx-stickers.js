// DUOVA — Module Stickers (chargé à la demande)
(function () {
  'use strict';
  const H = window.__DUOVA_FX_HOST__;
  if (!H) return;
  const { esc, lsGet, lsSet, lsDel, lsJson, toast, ensureRoot } = H;
  const ctxProxy = () => H.getCtx();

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


  function renderOverlay() {
    const root = ensureRoot();
    if (!stkState.open) {
      if (root.dataset.owner === 'stickers') { root.innerHTML = ''; root.dataset.owner = ''; }
      return;
    }
    root.dataset.owner = 'stickers';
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
  }

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-fx]');
    if (!el) return;
    const raw = el.dataset.fx || '';
    const colon = raw.indexOf(':');
    const act = colon < 0 ? raw : raw.slice(0, colon);
    const arg = colon < 0 ? '' : raw.slice(colon + 1);
    if (act === 'fx-close') {
      if (el.classList.contains('fx-backdrop') && e.target !== el) return;
      if (stkState.open) { stkState.open = false; renderOverlay(); }
    } else if (act === 'stk-tab') {
      stkState.tab = arg;
      if (arg === 'store' && !stkState.catalog) fetchStickerCatalog();
      renderOverlay();
    } else if (act === 'stk-dl') downloadStickerPack(arg);
    else if (act === 'stk-rm') removeStickerPack(arg);
    else if (act === 'stk-imp-pack') {
      stkState.importTarget = arg || 'custom';
      document.getElementById('duova-stk-file')?.click();
    } else if (act === 'stk-open-pack') {
      stkState.activePack = arg; stkState.tab = 'send'; renderOverlay();
    } else if (act === 'stk-send') {
      const [pid, sid] = arg.split('|');
      const items = pid === 'custom' ? getCustomStickers() : (getDownloadedPack(pid)?.stickers || []);
      const found = items.find((x) => x.id === sid);
      if (found) {
        stkState.open = false;
        renderOverlay();
        ctxProxy()?.sendSticker?.(found.dataUrl, found.label || 'Sticker');
      }
    }
  });

  document.addEventListener('change', (e) => {
    const inp = e.target;
    if (inp?.id === 'duova-stk-file' && inp.files?.length) {
      const list = Array.from(inp.files);
      inp.value = '';
      handleCustomStickerFiles(list, stkState.importTarget);
    }
  });

  window.__DUOVA_FX_MODS__ = window.__DUOVA_FX_MODS__ || {};
  window.__DUOVA_FX_MODS__.stickers = { openStickers, close() { if (stkState.open) { stkState.open = false; renderOverlay(); } } };
})();
