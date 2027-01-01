// DUOVA — Module Watch Party synchronisé (chargé à la demande)
(function () {
  'use strict';
  const H = window.__DUOVA_FX_HOST__;
  if (!H) return;
  const { esc, toast, sendSignal } = H;
  const getCtx = () => H.getCtx();
  const ctx = new Proxy({}, { get(_, k) { return getCtx()?.[k]; } });
  const openStickers = (tab) => H.openStickers(tab);

  // ═══════════════════════════════════════════════════════════
  // 4. WATCH PARTY SYNCHRONISÉ (VIDÉO / AUDIO + RÉACTIONS LIVE)
  // ═══════════════════════════════════════════════════════════
  const wp = {
    open: false,
    room: '',
    detached: false,
    minimized: false,
    dockBottom: false,
    landscape: false,
    url: '',
    rawUrl: '',
    kind: '', // 'youtube' | 'embed' | 'video' | 'audio' | 'hls'
    provider: '', // 'youtube' | 'vimeo' | 'dailymotion' | 'twitch' | ''
    thumb: '',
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
    ambMode: (() => {
      try {
        const m = localStorage.getItem('duova_wp_amb_mode');
        if (m === 'live' || m === 'soft' || m === 'off') return m;
        return localStorage.getItem('duova_wp_amb') === '0' ? 'off' : 'live';
      } catch { return 'live'; }
    })(),
    get ambilight() { return this.ambMode !== 'off'; },
    queue: [],
    queueOpen: false,
    histOpen: false,
    menuTab: 'settings', // 'settings' | 'queue' | 'hist'
    loopMode: 'off', // 'off' | 'all' | 'one'
    shuffle: false,
    lastHistSaveAt: 0,
    minPos: (() => {
      try {
        const raw = JSON.parse(localStorage.getItem('duova_wp_min_pos') || 'null');
        if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y)) return { x: raw.x, y: raw.y };
      } catch {}
      return null;
    })(),
    detSse: null,
    detSseRoom: '',
    detSseTimer: 0,
    detSseRetry: 0,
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
    hostPid: '',
    hostOnly: false,
    hls: null,
    subUrl: '',
    subName: '',
    subEnabled: true,
    duckSources: new Set(),
    countdownTimer: 0,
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
    brand: '<svg viewBox="0 0 512 512" aria-hidden="true"><path d="M389 138A186 186 0 0 0 81 320L48 416L176 312A96 96 0 0 1 322 199Z" fill="#f5f5f7"/><path d="M123 374A186 186 0 0 0 431 192L464 96L336 200A96 96 0 0 1 190 313Z" fill="#f5f5f7"/><rect x="228" y="228" width="56" height="56" transform="rotate(45 256 256)" fill="#5ea8ff"/></svg>',
    userMini: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8.2" r="4.1"/><path d="M4.5 19.6c0-3.5 3.3-5.8 7.5-5.8s7.5 2.3 7.5 5.8a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5.5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18.5" cy="12" r="1.8"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 14a3 3 0 0 1-3 3H8l-4 3.5V6a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3z"/></svg>',
    chevDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    chevRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
    smile: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5s1.3 2 3.5 2 3.5-2 3.5-2"/><circle cx="9.2" cy="9.8" r="1" fill="currentColor" stroke="none"/><circle cx="14.8" cy="9.8" r="1" fill="currentColor" stroke="none"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/></svg>',
    clapper: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="12" rx="2.6"/><path d="M4 8 6.5 3.5h13L21 8"/><path d="m8 3.5 2 4.5m4-4.5 2 4.5"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    arrowRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>',
    ambilight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="7" width="12" height="10" rx="2"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5 5l1.4 1.4M17.6 17.6 19 19M19 5l-1.4 1.4M6.4 17.6 5 19"/></svg>',
    pip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><rect x="11.5" y="11" width="7" height="5.5" rx="1.2" fill="currentColor" stroke="none"/></svg>',
    queue: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h12M4 18h8"/><path d="M17 15v6m-3-3h6"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>',
    next: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 5.5v13L15 12z"/><rect x="16.5" y="5.5" width="2.5" height="13" rx="1"/></svg>',
    repeat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
    shuffle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>',
    history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></svg>',
    up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    grip: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="5" cy="3.5" r="1.2"/><circle cx="11" cy="3.5" r="1.2"/><circle cx="5" cy="8" r="1.2"/><circle cx="11" cy="8" r="1.2"/><circle cx="5" cy="12.5" r="1.2"/><circle cx="11" cy="12.5" r="1.2"/></svg>',
    timer: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5M9 2h6"/></svg>',
    host: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17h16l-1.5-9-4.5 3.5L12 5l-2 6.5L5.5 8z"/><path d="M6 20h12"/></svg>',
    menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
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

  const WP_MAX_FILE_BYTES = 120 * 1024 * 1024;
  const WP_SINGLE_UPLOAD_LIMIT = 18 * 1024 * 1024;
  const WP_CHUNK_PLAIN_BYTES = 4 * 1024 * 1024;
  const WP_ALLOWED_MIMES = new Set([
    'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp',
    'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/aac',
  ]);

  const getWpRoom = () => wp.room || ctx?.getRoom?.() || '';
  const sendWpSignal = (payload, roomOverride) => sendSignal('watch', payload, roomOverride || getWpRoom());

  // ── 1. Flux SSE dédié quand la Watch Party tourne hors du salon ──
  function stopDetachedSse() {
    if (wp.detSseTimer) { clearTimeout(wp.detSseTimer); wp.detSseTimer = 0; }
    if (wp.detSse) {
      try { wp.detSse.close(); } catch {}
      wp.detSse = null;
    }
    wp.detSseRoom = '';
    wp.detSseRetry = 0;
  }

  async function startDetachedSse(code) {
    if (!code || !wp.open || !wp.detached || ctx?.getRoom?.() === code) {
      stopDetachedSse();
      return;
    }
    if (wp.detSse && wp.detSseRoom === code) return;
    stopDetachedSse();
    wp.detSseRoom = code;
    try {
      const rkey = ctx?.getRoomKey?.(code) || '';
      const joinTok = rkey && typeof deriveJoinToken === 'function' ? await deriveJoinToken(rkey) : '';
      const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/sse-token`, {
        method: 'POST',
        headers: ctx?.authHeaders?.(joinTok) || {},
      });
      if (!res.ok) throw new Error('ticket');
      const { ticket } = await res.json();
      if (!ticket || !wp.open || !wp.detached || wp.room !== code || ctx?.getRoom?.() === code) return;
      const es = new EventSource(`/api/rooms/${encodeURIComponent(code)}/events?t=${encodeURIComponent(ticket)}`);
      wp.detSse = es;
      wp.detSseRetry = 0;
      es.onmessage = (ev) => {
        try {
          const d = JSON.parse(ev.data || '{}');
          if (d?.type === 'signal' && d.kind === 'watch') {
            window.DUOVA_FEATS?.onSignal?.(d, code);
          }
        } catch {}
      };
      es.onerror = () => {
        try { es.close(); } catch {}
        if (wp.detSse === es) wp.detSse = null;
        if (!wp.open || !wp.detached || wp.room !== code || ctx?.getRoom?.() === code) return;
        if (wp.detSseRetry >= 6) return;
        wp.detSseRetry += 1;
        const delay = Math.min(12000, 1800 * wp.detSseRetry);
        wp.detSseTimer = setTimeout(() => { wp.detSseTimer = 0; startDetachedSse(code); }, delay);
      };
    } catch {
      if (!wp.open || !wp.detached || wp.room !== code || ctx?.getRoom?.() === code) return;
      if (wp.detSseRetry >= 6) return;
      wp.detSseRetry += 1;
      const delay = Math.min(12000, 2200 * wp.detSseRetry);
      wp.detSseTimer = setTimeout(() => { wp.detSseTimer = 0; startDetachedSse(code); }, delay);
    }
  }

  // ── 2. Position libre de la bulle réduite (glisser-déposer tactile) ──
  function clampMinPos(x, y, box) {
    const w = box?.offsetWidth || 300;
    const h = box?.offsetHeight || 52;
    const vw = window.innerWidth || 390;
    const vh = window.innerHeight || 844;
    return {
      x: Math.max(8, Math.min(vw - w - 8, Math.round(x))),
      y: Math.max(8, Math.min(vh - h - 8, Math.round(y))),
    };
  }
  function applyMinPos(box) {
    if (!box) return;
    if (wp.minimized && wp.minPos) {
      const c = clampMinPos(wp.minPos.x, wp.minPos.y, box);
      box.style.left = `${c.x}px`;
      box.style.top = `${c.y}px`;
      box.style.right = 'auto';
      box.style.bottom = 'auto';
      box.style.transform = 'none';
      box.classList.add('is-free-pos');
    } else {
      box.style.left = '';
      box.style.top = '';
      box.style.right = '';
      box.style.bottom = '';
      box.style.transform = '';
      box.classList.remove('is-free-pos');
    }
  }
  function saveMinPos(pos) {
    wp.minPos = pos;
    try { localStorage.setItem('duova_wp_min_pos', JSON.stringify(pos)); } catch {}
  }

  // ── 5. Historique récent & reprise par salon ──
  function wpHistKey(code) { return `duova_wp_hist_${String(code || 'GLOBAL').toUpperCase()}`; }
  function loadWpHistory(code = getWpRoom()) {
    try {
      const arr = JSON.parse(localStorage.getItem(wpHistKey(code)) || '[]');
      return Array.isArray(arr) ? arr.slice(0, 12) : [];
    } catch { return []; }
  }
  function saveWpHistory(force = false) {
    if (!wp.open || !wp.url || wp.mediaId || wp.blobUrl) return;
    const now = Date.now();
    if (!force && now - (wp.lastHistSaveAt || 0) < 5500) return;
    wp.lastHistSaveAt = now;
    const code = getWpRoom();
    const keyUrl = wp.rawUrl || wp.url;
    const parsed = parseWatchUrl(keyUrl);
    if (!parsed) return;
    const media = document.getElementById('wp-media');
    const curTime = media ? (media.currentTime || 0) : (wp.time || 0);
    const dur = wp.duration > 0 ? wp.duration : 0;
    const isNearEnd = dur > 30 && curTime > dur - 8;
    const list = loadWpHistory(code).filter((it) => it.url !== parsed.url && it.rawUrl !== keyUrl);
    list.unshift({
      url: parsed.url,
      rawUrl: keyUrl,
      kind: parsed.kind,
      provider: parsed.provider || '',
      embedId: parsed.embedId || '',
      title: String(wp.title || 'Vidéo').slice(0, 56),
      thumb: wp.thumb || parsed.thumb || '',
      time: isNearEnd ? 0 : Math.max(0, Math.round(curTime)),
      duration: Math.round(dur),
      updatedAt: now,
    });
    try { localStorage.setItem(wpHistKey(code), JSON.stringify(list.slice(0, 12))); } catch {}
  }
  function getWpResumeFor(parsedUrl) {
    if (!parsedUrl) return 0;
    const hit = loadWpHistory().find((it) => it.url === parsedUrl || it.rawUrl === parsedUrl);
    if (!hit || hit.time < 8) return 0;
    if (hit.duration > 30 && hit.time > hit.duration - 10) return 0;
    return hit.time;
  }

  // ── 3. Métadonnées sûres (titre + miniature) via /api/watch/meta ──
  const wpMetaMem = new Map();
  async function fetchWpMeta(provider, id) {
    if (!provider || !id || !['youtube', 'vimeo', 'dailymotion'].includes(provider)) return null;
    const k = `${provider}:${id}`;
    if (wpMetaMem.has(k)) return wpMetaMem.get(k);
    try {
      const r = await fetch(`/api/watch/meta?provider=${encodeURIComponent(provider)}&id=${encodeURIComponent(id)}`);
      if (!r.ok) return null;
      const d = await r.json();
      if (d && (d.title || d.thumb)) {
        wpMetaMem.set(k, d);
        return d;
      }
    } catch {}
    return null;
  }

  function clearWpLocalMedia(deleteRemote) {
    if (wp.blobUrl) {
      try { URL.revokeObjectURL(wp.blobUrl); } catch {}
      wp.blobUrl = '';
    }
    if (deleteRemote && wp.mediaId) {
      const code = getWpRoom();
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

  async function decryptChunkedMedia(buffer, rkey) {
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const key = await deriveE2eeKey(rkey);
    const parts = [];
    let offset = 0;
    while (offset + 4 <= bytes.length) {
      const len = view.getUint32(offset, false);
      offset += 4;
      if (len < 28 || offset + len > bytes.length) throw new Error('Flux chiffré corrompu.');
      const iv = bytes.subarray(offset, offset + 12);
      const ct = bytes.subarray(offset + 12, offset + len);
      offset += len;
      parts.push(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
    }
    if (!parts.length) throw new Error('Aucun morceau déchiffrable.');
    return parts;
  }

  async function uploadWatchPartyFile(file) {
    if (!file) return;
    const code = getWpRoom();
    const rkey = code ? ctx?.getRoomKey?.(code) : '';
    if (!code || !rkey || typeof deriveE2eeKey !== 'function') {
      return toast('Rejoins d’abord un salon chiffré.');
    }
    if (!wp.room) wp.room = code;
    if (file.size > WP_MAX_FILE_BYTES) {
      return toast('Vidéo trop lourde (max 120 Mo). Choisis un clip plus court.');
    }
    const mime = guessWpMime(file);
    const kind = mime.startsWith('audio/') ? 'audio' : 'video';
    clearWpLocalMedia(true);
    const localUrl = URL.createObjectURL(file);
    wp.blobUrl = localUrl;
    wp.url = localUrl;
    wp.rawUrl = '';
    wp.kind = kind;
    wp.provider = '';
    wp.thumb = '';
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
    wp.uploadPct = 8;
    renderWatchOverlay();

    try {
      const joinTok = typeof deriveJoinToken === 'function' ? await deriveJoinToken(rkey) : '';
      const baseHdrs = ctx?.authHeaders?.(joinTok) || {};
      let mediaId = '';
      if (file.size > WP_SINGLE_UPLOAD_LIMIT) {
        const totalChunks = Math.ceil(file.size / WP_CHUNK_PLAIN_BYTES);
        const initRes = await fetch(`/api/rooms/${encodeURIComponent(code)}/watch-media/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...baseHdrs },
          body: JSON.stringify({ mime, totalSize: file.size, totalChunks }),
        });
        const initJson = await initRes.json().catch(() => ({}));
        if (!initRes.ok || !initJson?.id) throw new Error(initJson?.error || 'Impossible d’initialiser l’envoi.');
        mediaId = initJson.id;
        for (let i = 0; i < totalChunks; i += 1) {
          const start = i * WP_CHUNK_PLAIN_BYTES;
          const slice = file.slice(start, Math.min(file.size, start + WP_CHUNK_PLAIN_BYTES));
          const plainChunk = await slice.arrayBuffer();
          const encChunk = await encryptRawMedia(plainChunk, rkey);
          const putRes = await fetch(`/api/rooms/${encodeURIComponent(code)}/watch-media/${encodeURIComponent(mediaId)}/chunk/${i}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/octet-stream', ...baseHdrs },
            body: encChunk,
          });
          if (!putRes.ok) {
            const ej = await putRes.json().catch(() => ({}));
            throw new Error(ej?.error || `Échec sur le morceau ${i + 1}.`);
          }
          wp.uploadPct = Math.min(97, Math.round(10 + ((i + 1) / totalChunks) * 86));
          wp.uploading = `Envoi chiffré · ${i + 1}/${totalChunks} (${wp.uploadPct}%)`;
          renderWatchStatus();
        }
        const doneRes = await fetch(`/api/rooms/${encodeURIComponent(code)}/watch-media/${encodeURIComponent(mediaId)}/complete`, {
          method: 'POST',
          headers: baseHdrs,
        });
        const doneJson = await doneRes.json().catch(() => ({}));
        if (!doneRes.ok || !doneJson?.id) throw new Error(doneJson?.error || 'Impossible de finaliser la vidéo.');
      } else {
        const buf = await file.arrayBuffer();
        const encBytes = await encryptRawMedia(buf, rkey);
        wp.uploading = 'Envoi sécurisé…';
        wp.uploadPct = 18;
        renderWatchStatus();
        const hdrs = { 'Content-Type': 'application/octet-stream', 'X-Duova-Mime': mime, ...baseHdrs };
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
        mediaId = data.id;
      }
      wp.mediaId = mediaId;
      wp.uploading = '';
      wp.uploadPct = 0;
      await sendWpSignal({
        action: 'load_media',
        mediaId,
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

  async function downloadWatchPartyMedia(msg, roomOverride = '') {
    const code = roomOverride || getWpRoom();
    const rkey = code ? ctx?.getRoomKey?.(code) : '';
    if (!code || !rkey || !msg?.mediaId || typeof deriveE2eeKey !== 'function') return;
    if (wp.mediaId === msg.mediaId && wp.blobUrl) return;
    clearWpLocalMedia(false);
    wp.open = true;
    wp.room = code;
    wp.detached = Boolean(code && ctx?.getRoom?.() !== code);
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
      const isChunked = res.headers.get('X-Duova-Chunked') === '1';
      const encBuf = await res.arrayBuffer();
      const plainParts = isChunked
        ? await decryptChunkedMedia(encBuf, rkey)
        : [await decryptRawMedia(encBuf, rkey)];
      const mime = WP_ALLOWED_MIMES.has(String(msg.mime || '').toLowerCase()) ? msg.mime : 'video/mp4';
      const url = URL.createObjectURL(new Blob(plainParts, { type: mime }));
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

  function effectiveWpVolume() {
    if (wp.muted) return 0;
    const base = Math.max(0, Math.min(100, Number(wp.volume ?? 100)));
    return wp.duckSources.size > 0 ? Math.round(base * 0.22) : Math.round(base);
  }

  function postEmbedCmd(iframe, action, value) {
    if (!iframe?.contentWindow) return;
    try {
      if (wp.provider === 'vimeo') {
        const msg = value === undefined ? { method: action } : { method: action, value };
        iframe.contentWindow.postMessage(JSON.stringify(msg), 'https://player.vimeo.com');
      } else if (wp.provider === 'dailymotion') {
        const msg = value === undefined ? action : `${action}=${value}`;
        iframe.contentWindow.postMessage(msg, 'https://geo.dailymotion.com');
      }
    } catch {}
  }

  function subscribeEmbedIframe(iframe) {
    if (!iframe?.contentWindow) return;
    if (wp.provider === 'vimeo') {
      for (const evName of ['play', 'pause', 'seeked', 'timeupdate', 'ended', 'loaded']) {
        postEmbedCmd(iframe, 'addEventListener', evName);
      }
    }
  }

  function applyWpVolumeAndRate() {
    const effVol = effectiveWpVolume();
    const isMutedNow = Boolean(wp.muted || effVol === 0);
    const media = document.getElementById('wp-media');
    if (media) {
      media.muted = isMutedNow;
      media.volume = Math.max(0, Math.min(1, effVol / 100));
      media.playbackRate = wp.rate || 1;
    }
    const iframe = document.getElementById('wp-yt');
    if (iframe) {
      if (isMutedNow) postYtCmd(iframe, 'mute', []);
      else {
        postYtCmd(iframe, 'unMute', []);
        postYtCmd(iframe, 'setVolume', [effVol]);
      }
      postYtCmd(iframe, 'setPlaybackRate', [wp.rate || 1]);
    }
    const embed = document.getElementById('wp-embed');
    if (embed && wp.kind === 'embed') {
      if (wp.provider === 'vimeo') {
        postEmbedCmd(embed, 'setVolume', isMutedNow ? 0 : Math.max(0, Math.min(1, effVol / 100)));
        postEmbedCmd(embed, 'setPlaybackRate', wp.rate || 1);
      } else if (wp.provider === 'dailymotion') {
        postEmbedCmd(embed, 'muted', isMutedNow ? '1' : '0');
        postEmbedCmd(embed, 'volume', String(Math.max(0, Math.min(1, effVol / 100))));
      }
    }
  }

  let hlsLibPromise = null;
  function ensureHlsLib() {
    if (window.Hls) return Promise.resolve(window.Hls);
    if (hlsLibPromise) return hlsLibPromise;
    hlsLibPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/vendor/hls.min.js';
      s.async = true;
      s.onload = () => (window.Hls ? resolve(window.Hls) : reject(new Error('HLS indisponible')));
      s.onerror = () => { hlsLibPromise = null; reject(new Error('Impossible de charger le moteur HLS.')); };
      document.head.appendChild(s);
    });
    return hlsLibPromise;
  }

  function destroyWpHls() {
    if (wp.hls) {
      try { wp.hls.destroy(); } catch {}
      wp.hls = null;
    }
  }

  async function attachWpHls(media, url) {
    destroyWpHls();
    if (!media || !url) return;
    if (media.canPlayType && media.canPlayType('application/vnd.apple.mpegurl')) {
      media.src = url;
      return;
    }
    try {
      const Hls = await ensureHlsLib();
      if (!wp.open || wp.kind !== 'hls' || wp.url !== url || document.getElementById('wp-media') !== media) return;
      if (!Hls.isSupported()) {
        toast('Flux HLS non pris en charge sur ce navigateur.');
        return;
      }
      const hls = new Hls({ enableWorker: true, lowLatencyMode: false });
      wp.hls = hls;
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (wp.time >= 1) {
          try { media.currentTime = wp.time; } catch {}
        }
        if (wp.playing) media.play?.().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (data?.fatal) {
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
          else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
          else {
            destroyWpHls();
            toast('Flux HLS interrompu ou bloqué (CORS).');
          }
        }
      });
      hls.loadSource(url);
      hls.attachMedia(media);
    } catch (e) {
      toast(e?.message || 'Flux HLS indisponible.');
    }
  }

  function srtToVtt(text) {
    const clean = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
    if (/^WEBVTT\b/i.test(clean)) return clean;
    const body = clean.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    return `WEBVTT\n\n${body}\n`;
  }

  function clearWpSubtitles() {
    if (wp.subUrl) {
      try { URL.revokeObjectURL(wp.subUrl); } catch {}
      wp.subUrl = '';
    }
    wp.subName = '';
    document.querySelectorAll('#wp-media track[data-wp-sub="1"]').forEach((t) => t.remove());
  }

  function applyWpSubtitles(media) {
    if (!media) return;
    media.querySelectorAll('track[data-wp-sub="1"]').forEach((t) => t.remove());
    if (!wp.subUrl) return;
    const tr = document.createElement('track');
    tr.kind = 'subtitles';
    tr.label = wp.subName || 'Sous-titres';
    tr.srclang = 'fr';
    tr.src = wp.subUrl;
    tr.dataset.wpSub = '1';
    tr.default = Boolean(wp.subEnabled);
    media.appendChild(tr);
    requestAnimationFrame(() => {
      try {
        if (media.textTracks?.length) {
          media.textTracks[0].mode = wp.subEnabled ? 'showing' : 'hidden';
        }
      } catch {}
    });
  }

  function loadWpSubtitleFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const vtt = srtToVtt(String(reader.result || ''));
        clearWpSubtitles();
        const blob = new Blob([vtt], { type: 'text/vtt;charset=utf-8' });
        wp.subUrl = URL.createObjectURL(blob);
        wp.subName = String(file.name || 'sous-titres.vtt').slice(0, 40);
        wp.subEnabled = true;
        applyWpSubtitles(document.getElementById('wp-media'));
        syncWpSettingsPop();
        toast(`Sous-titres chargés : ${wp.subName}`);
      } catch {
        toast('Fichier de sous-titres invalide.');
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  function isWpHost() {
    const me = ctx?.getMe?.() || '';
    return Boolean(me && wp.hostPid && wp.hostPid === me);
  }

  function canControlWp(showToast = false) {
    if (!wp.hostOnly || !wp.hostPid) return true;
    const me = ctx?.getMe?.() || '';
    if (wp.hostPid === me) return true;
    if (showToast) toast('Mode hôte actif — seul l’hôte contrôle la lecture.');
    return false;
  }

  function stopWpCountdown() {
    if (wp.countdownTimer) {
      clearInterval(wp.countdownTimer);
      wp.countdownTimer = 0;
    }
    document.querySelectorAll('#duova-wp-box .wp-countdown').forEach((el) => el.remove());
  }

  function runWpCountdown(startAt = 0, broadcast = false) {
    if (!wp.open || !wp.url) return;
    if (broadcast && !canControlWp(true)) return;
    stopWpCountdown();
    if (broadcast) {
      const media = document.getElementById('wp-media');
      const curT = media ? (media.currentTime || 0) : (wp.time || 0);
      sendWpSignal({ action: 'countdown', startAt: Date.now() + 180, time: curT });
      startAt = Date.now() + 180;
    }
    const layer = document.querySelector('#duova-wp-box .wp-react-layer');
    if (!layer) return;
    const ov = document.createElement('div');
    ov.className = 'wp-countdown';
    const num = document.createElement('span');
    num.className = 'wp-countdown-num';
    ov.appendChild(num);
    layer.appendChild(ov);

    let lastStep = '';
    const tick = () => {
      const rem = (startAt + 3000) - Date.now();
      if (rem <= 0) {
        stopWpCountdown();
        if (!wp.open || !wp.url) return;
        const m = document.getElementById('wp-media');
        const iframe = document.getElementById('wp-yt');
        const embed = document.getElementById('wp-embed');
        wp.playing = true;
        suppressWp(700);
        if (m) m.play?.().catch(() => {});
        else if (iframe) { postYtCmd(iframe, 'playVideo', []); armYtFirstTapCheck(); }
        else if (embed) postEmbedCmd(embed, 'play');
        updateWpShieldState();
        renderWatchStatus();
        kickWpHud(true);
        return;
      }
      const step = rem > 2000 ? '3' : rem > 1000 ? '2' : '1';
      if (step !== lastStep) {
        lastStep = step;
        num.textContent = step;
        num.style.animation = 'none';
        void num.offsetWidth;
        num.style.animation = '';
      }
    };
    tick();
    wp.countdownTimer = setInterval(tick, 120);
  }

  function syncWpMediaSession() {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      if (!wp.open || !wp.url) {
        ms.playbackState = 'none';
        return;
      }
      if (typeof MediaMetadata === 'function') {
        const title = wp.title || 'Watch Party';
        const artwork = wp.thumb && /^https:\/\//i.test(wp.thumb) ? [{ src: wp.thumb, sizes: '480x360', type: 'image/jpeg' }] : [];
        if (!ms.metadata || ms.metadata.title !== title) {
          ms.metadata = new MediaMetadata({ title, artist: 'DUOVA Watch Party', artwork });
        }
      }
      ms.playbackState = wp.playing && !wp.ytNeedTap ? 'playing' : 'paused';
      if (wp.duration > 0 && typeof ms.setPositionState === 'function') {
        ms.setPositionState({
          duration: wp.duration,
          playbackRate: wp.rate || 1,
          position: Math.max(0, Math.min(wp.duration, wp.time || 0)),
        });
      }
    } catch {}
  }

  function bindWpMediaSessionHandlers() {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const safeSet = (act, fn) => { try { ms.setActionHandler(act, fn); } catch {} };
    safeSet('play', () => { if (wp.open && wp.url && !wp.playing) triggerWpToggle(); });
    safeSet('pause', () => { if (wp.open && wp.url && wp.playing) triggerWpToggle(); });
    safeSet('seekbackward', (d) => { if (wp.open && wp.url) triggerWpSeekDelta(-(d?.seekOffset || 10)); });
    safeSet('seekforward', (d) => { if (wp.open && wp.url) triggerWpSeekDelta(d?.seekOffset || 10); });
    safeSet('seekto', (d) => {
      if (!wp.open || !wp.url || !Number.isFinite(d?.seekTime) || !canControlWp(true)) return;
      const nextT = Math.max(0, d.seekTime);
      wp.time = nextT;
      wp.ytPrevTime = nextT;
      const m = document.getElementById('wp-media');
      if (m) { try { m.currentTime = nextT; } catch {} }
      else if (wp.kind === 'youtube') postYtCmd(document.getElementById('wp-yt'), 'seekTo', [nextT, true]);
      else if (wp.kind === 'embed') postEmbedCmd(document.getElementById('wp-embed'), wp.provider === 'vimeo' ? 'setCurrentTime' : 'seek', nextT);
      suppressWp(650);
      wp.lastSyncAt = Date.now();
      sendWpSignal({ action: 'seek', time: nextT });
      renderWatchStatus();
    });
    safeSet('nexttrack', () => { if (wp.open && wp.queue.length && canControlWp(true)) playNextFromQueue(true); });
  }

  function triggerWpToggle() {
    if (!canControlWp(true)) return;
    const media = document.getElementById('wp-media');
    const next = !wp.playing;
    const t = media ? media.currentTime : wp.time;
    wp.playing = next;
    wp.time = t;
    if (media) { if (next) media.play?.().catch(() => {}); else media.pause?.(); }
    else if (wp.kind === 'youtube') {
      const iframe = document.getElementById('wp-yt');
      postYtCmd(iframe, next ? 'playVideo' : 'pauseVideo', []);
      if (next) armYtFirstTapCheck();
    } else if (wp.kind === 'embed') {
      postEmbedCmd(document.getElementById('wp-embed'), next ? 'play' : 'pause');
    }
    suppressWp(650);
    wp.lastSyncAt = Date.now();
    sendWpSignal({ action: next ? 'play' : 'pause', time: t });
    updateWpShieldState();
    renderWatchStatus();
    kickWpHud(next);
  }

  function triggerWpSeekDelta(delta) {
    if (!canControlWp(true)) return;
    const media = document.getElementById('wp-media');
    const nextT = Math.max(0, (media ? media.currentTime : wp.time) + delta);
    wp.time = nextT;
    wp.ytPrevTime = nextT;
    if (media) { try { media.currentTime = nextT; } catch {} }
    else if (wp.kind === 'youtube') postYtCmd(document.getElementById('wp-yt'), 'seekTo', [nextT, true]);
    else if (wp.kind === 'embed') postEmbedCmd(document.getElementById('wp-embed'), wp.provider === 'vimeo' ? 'setCurrentTime' : 'seek', nextT);
    suppressWp(650);
    wp.lastSyncAt = Date.now();
    sendWpSignal({ action: 'seek', time: nextT });
    showWpSeekRipple(delta > 0 ? 'right' : 'left', delta > 0 ? `+${delta} s` : `−${Math.abs(delta)} s`);
    renderWatchStatus();
    kickWpHud(wp.playing);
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
      out.push(m ? { ...m, isMe: false } : { id: pid, name: 'Ami', color: '#5ea8ff', img: '', online: true, isMe: false });
    }
    return out;
  }

  function renderWpViewers(forceDetached = false) {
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
    const activeRoom = ctx?.getRoom?.() || '';
    const isDetached = forceDetached || Boolean(wp.room && (wp.detached || activeRoom !== wp.room));
    const detachedPrefix = wp.room && isDetached ? `Salon ${esc(wp.room)} · ` : '';
    wrap.innerHTML = `<span class="wp-av-stack">${avHtml}${extra}</span><span class="wp-vcount">${detachedPrefix}${lbl}</span>`;
    updateWpMenuMeta();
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

  function setWpAmbMode(mode, silent = false) {
    const clean = (mode === 'live' || mode === 'soft' || mode === 'off') ? mode : 'live';
    wp.ambMode = clean;
    try {
      localStorage.setItem('duova_wp_amb_mode', clean);
      localStorage.setItem('duova_wp_amb', clean === 'off' ? '0' : '1');
    } catch {}
    updateWpAmbilight({ drawNow: true });
    syncWpSettingsPop();
    if (!silent) {
      if (clean === 'off') toast('Ambilight désactivé.');
      else if (clean === 'soft') toast('Ambilight doux activé.');
      else toast(wp.kind === 'youtube' ? 'Ambiance activée (palette de la miniature YouTube).' : 'Ambilight temps réel activé.');
    }
  }

  function sanitizeQueueItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const parsed = parseWatchUrl(raw.rawUrl || raw.url);
    if (!parsed) return null;
    const id = String(raw.id || '').slice(0, 40) || ('q_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6));
    const defaultTitle = parsed.provider === 'youtube' ? 'YouTube' : parsed.provider === 'vimeo' ? 'Vimeo' : parsed.provider === 'dailymotion' ? 'Dailymotion' : parsed.provider === 'twitch' ? 'Twitch' : parsed.kind === 'hls' ? 'Flux HLS' : parsed.kind === 'audio' ? 'Audio' : 'Vidéo';
    const title = String(raw.title || defaultTitle).trim().slice(0, 64);
    const thumb = typeof raw.thumb === 'string' && /^https:\/\//i.test(raw.thumb) ? raw.thumb : (parsed.thumb || '');
    return {
      id,
      url: parsed.url,
      rawUrl: parsed.rawUrl || parsed.url,
      kind: parsed.kind,
      provider: parsed.provider || '',
      embedId: parsed.embedId || '',
      portrait: Boolean(parsed.portrait),
      thumb,
      title,
      addedBy: String(raw.addedBy || '').slice(0, 24),
      addedAt: Number(raw.addedAt) || Date.now(),
    };
  }

  function broadcastWpQueue() {
    sendWpSignal({ action: 'queue_sync', queue: wp.queue, loopMode: wp.loopMode, shuffle: wp.shuffle });
  }

  function addToWpQueue(rawUrl, broadcast = true) {
    const parsed = parseWatchUrl(rawUrl);
    if (!parsed) { toast('Lien invalide (YouTube, Vimeo, Dailymotion, Twitch, HLS ou vidéo/audio HTTPS).'); return false; }
    if (wp.queue.length >= 25) { toast('File d’attente pleine (25 max).'); return false; }
    const defaultTitle = parsed.provider === 'youtube' ? `YouTube (${parsed.embedId.slice(0, 6)})` : parsed.provider === 'vimeo' ? 'Vimeo' : parsed.provider === 'dailymotion' ? 'Dailymotion' : parsed.provider === 'twitch' ? `Twitch · ${parsed.embedId}` : parsed.kind === 'hls' ? 'Flux HLS' : parsed.kind === 'audio' ? 'Audio' : 'Vidéo';
    const item = sanitizeQueueItem({
      id: 'q_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      url: parsed.url,
      rawUrl: parsed.rawUrl || parsed.url,
      thumb: parsed.thumb || '',
      title: defaultTitle,
      addedBy: ctx?.getMyName?.() || '',
      addedAt: Date.now(),
    });
    if (!item) return false;
    wp.queue.push(item);
    wp.queueOpen = true;
    if (broadcast) sendWpSignal({ action: 'queue_add', item });
    toast('Ajouté à la file d’attente.');
    syncWpSettingsPop();
    renderWpQueueBadge();
    if (parsed.provider && parsed.embedId) {
      fetchWpMeta(parsed.provider, parsed.embedId).then((meta) => {
        if (!meta) return;
        const target = wp.queue.find((x) => x.id === item.id);
        if (!target) return;
        let changed = false;
        if (meta.title && target.title !== meta.title) { target.title = meta.title.slice(0, 64); changed = true; }
        if (meta.thumb && target.thumb !== meta.thumb) { target.thumb = meta.thumb; changed = true; }
        if (changed) {
          broadcastWpQueue();
          syncWpSettingsPop();
        }
      });
    }
    return true;
  }

  function moveWpQueueItem(id, dir) {
    const idx = wp.queue.findIndex((x) => x.id === id);
    if (idx < 0) return;
    const nextIdx = idx + (dir < 0 ? -1 : 1);
    if (nextIdx < 0 || nextIdx >= wp.queue.length) return;
    const [item] = wp.queue.splice(idx, 1);
    wp.queue.splice(nextIdx, 0, item);
    broadcastWpQueue();
    syncWpSettingsPop();
  }

  function playWpQueueItem(id, broadcast = true) {
    const idx = wp.queue.findIndex((x) => x.id === id);
    if (idx < 0) return false;
    const [item] = wp.queue.splice(idx, 1);
    if (broadcast) broadcastWpQueue();
    loadWatchPartyUrl(item.rawUrl || item.url, item.title, true, 0, item.thumb);
    renderWpQueueBadge();
    return true;
  }

  function removeWpQueueItem(id, broadcast = true) {
    const prev = wp.queue.length;
    wp.queue = wp.queue.filter((x) => x.id !== id);
    if (wp.queue.length !== prev) {
      if (broadcast) sendWpSignal({ action: 'queue_remove', id });
      syncWpSettingsPop();
      renderWpQueueBadge();
    }
  }

  function playNextFromQueue(manual = false) {
    if (!manual && wp.loopMode === 'one' && wp.url && !wp.mediaId) {
      loadWatchPartyUrl(wp.rawUrl || wp.url, wp.title, true, 0, wp.thumb);
      return true;
    }
    if (!wp.queue.length) {
      if (wp.loopMode === 'all' && wp.url && !wp.mediaId) {
        loadWatchPartyUrl(wp.rawUrl || wp.url, wp.title, true, 0, wp.thumb);
        return true;
      }
      if (manual) toast('Aucune vidéo suivante dans la file.');
      return false;
    }
    const prevItem = wp.loopMode === 'all' && wp.url && !wp.mediaId
      ? sanitizeQueueItem({ url: wp.rawUrl || wp.url, title: wp.title, thumb: wp.thumb, addedBy: '' })
      : null;
    const pickIdx = wp.shuffle ? Math.floor(Math.random() * wp.queue.length) : 0;
    const [next] = wp.queue.splice(pickIdx, 1);
    if (prevItem) wp.queue.push(prevItem);
    broadcastWpQueue();
    loadWatchPartyUrl(next.rawUrl || next.url, next.title, true, 0, next.thumb);
    renderWpQueueBadge();
    return true;
  }

  function getWpMenuMetaText() {
    const statusTxt = wp.uploading || (wp.ytNeedTap ? 'En attente' : (wp.playing ? 'En lecture' : 'En pause'));
    const count = Math.max(1, getActiveWpViewers().length);
    const peopleTxt = count === 1 ? '1 personne' : `${count} personnes`;
    return `${statusTxt} · ${peopleTxt}`;
  }

  function updateWpMenuMeta() {
    const metaEl = document.getElementById('wp-menu-meta');
    if (metaEl) {
      const nextMeta = getWpMenuMetaText();
      if (metaEl.textContent !== nextMeta) metaEl.textContent = nextMeta;
    }
    const titleEl = document.getElementById('wp-menu-title');
    if (titleEl) {
      const stageTitle = wp.title || (wp.kind === 'youtube' ? 'YouTube' : wp.kind === 'audio' ? 'Audio' : wp.kind === 'video' ? 'Vidéo' : 'Watch Party');
      const nextTitle = wp.url ? stageTitle : 'Watch Party';
      if (titleEl.textContent !== nextTitle) titleEl.textContent = nextTitle;
    }
  }

  function renderWpQueueBadge() {
    const n = wp.queue.length;
    document.querySelectorAll('#duova-wp-menu [data-fx="wp-queue-toggle"] em, #duova-wp-box [data-fx="wp-queue-toggle"] span').forEach((el) => {
      if (el.tagName === 'EM') el.textContent = n ? String(n) : '';
      else el.textContent = n ? `File (${n})` : 'File';
    });
  }

  function buildWpHistListHtml() {
    const list = loadWpHistory();
    if (!list.length) {
      return `<div class="wp-m-empty">${WP_ICO.history}<b>Aucun historique</b><p>Les vidéos regardées dans ce salon apparaîtront ici.</p></div>`;
    }
    return `<div class="wp-m-media-list">${list.map((it, idx) => {
      const thumb = it.thumb
        ? `<img class="wp-m-media-thumb" src="${esc(it.thumb)}" alt="" loading="lazy">`
        : `<span class="wp-m-media-thumb is-fallback">${it.kind === 'audio' ? '♪' : '▶'}</span>`;
      const resumeTxt = it.time >= 8
        ? `Reprendre à ${fmtWpTime(it.time)}${it.duration > 0 ? ` / ${fmtWpTime(it.duration)}` : ''}`
        : (it.provider || (it.kind === 'audio' ? 'Audio' : 'Vidéo'));
      return `<button type="button" class="wp-m-media-row" data-fx="wp-hist-play:${idx}" title="Lire / reprendre">${thumb}<span class="wp-m-media-meta"><b>${esc(it.title)}</b><small>${esc(resumeTxt)}</small></span><span class="wp-m-row-chev" aria-hidden="true">${WP_ICO.chevRight}</span></button>`;
    }).join('')}</div>`;
  }

  function toggleWpPip() {
    const media = document.getElementById('wp-media');
    if (!media || (wp.kind !== 'video' && wp.kind !== 'hls')) {
      toast('PiP disponible uniquement pour les vidéos directes ou importées.');
      return;
    }
    if (document.pictureInPictureElement === media) {
      document.exitPictureInPicture?.().catch(() => {});
      return;
    }
    if (typeof media.requestPictureInPicture === 'function') {
      media.requestPictureInPicture().catch(() => toast('Mode PiP indisponible sur ce navigateur.'));
      return;
    }
    if (typeof media.webkitSetPresentationMode === 'function') {
      try {
        const nextMode = media.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
        media.webkitSetPresentationMode(nextMode);
      } catch { toast('Mode PiP indisponible.'); }
      return;
    }
    toast('Mode PiP non supporté sur cet appareil.');
  }

  function reorderWpQueue(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return;
    const fromIdx = wp.queue.findIndex((x) => x.id === fromId);
    const toIdx = wp.queue.findIndex((x) => x.id === toId);
    if (fromIdx < 0 || toIdx < 0) return;
    const [item] = wp.queue.splice(fromIdx, 1);
    wp.queue.splice(toIdx, 0, item);
    broadcastWpQueue();
    syncWpSettingsPop();
  }

  function buildWpSettingsPopHtml() {
    const tab = wp.menuTab === 'queue' || wp.menuTab === 'hist' ? wp.menuTab : 'settings';
    const effVol = wp.muted ? 0 : Math.round(wp.volume ?? 100);
    const isMuted = wp.muted || effVol === 0;
    const duckTag = wp.duckSources.size > 0 && !wp.muted ? `<span class="wp-m-duck">Atténué</span>` : '';
    const stageTitle = wp.title || (wp.kind === 'youtube' ? 'YouTube' : wp.kind === 'audio' ? 'Audio' : wp.kind === 'video' ? 'Vidéo' : 'Watch Party');
    const thumbSrc = wp.thumb || (wp.kind === 'youtube' && wp.embedId ? `https://i.ytimg.com/vi/${esc(wp.embedId)}/hqdefault.jpg` : '');
    const headThumbHtml = thumbSrc
      ? `<img class="wp-m-thumb" src="${esc(thumbSrc)}" alt="">`
      : `<span class="wp-m-thumb is-fallback">${wp.kind === 'audio' ? '♪' : WP_ICO.film}</span>`;

    const liveLbl = wp.kind === 'youtube' ? 'Ambiance' : 'Temps réel';
    const ambNote = wp.kind === 'youtube' && wp.ambMode !== 'off'
      ? `<p class="wp-m-note">Halo calculé à partir de la miniature YouTube.</p>`
      : wp.provider === 'twitch'
        ? `<p class="wp-m-note">Twitch gère lecture et pause depuis son propre lecteur.</p>`
        : '';
    const subBarHtml = wp.subName && (wp.kind === 'video' || wp.kind === 'hls')
      ? `<div class="wp-m-sub"><span>ST · ${esc(wp.subName)}</span><div class="wp-m-sub-acts"><button type="button" data-fx="wp-sub-toggle">${wp.subEnabled ? 'Masquer' : 'Afficher'}</button><button type="button" class="is-danger" data-fx="wp-sub-clear">Retirer</button></div></div>`
      : '';

    const me = ctx?.getMe?.() || '';
    const amHost = Boolean(me && (!wp.hostPid || wp.hostPid === me));
    const hostMembers = ctx?.getWatchMembers?.() || [];
    const hostName = wp.hostPid === me ? 'Toi' : (hostMembers.find((m) => m.id === wp.hostPid)?.name || 'Hôte');
    const hostRowHtml = `<div class="wp-m-ctrl-row">
        <span class="wp-m-row-ico">${WP_ICO.host}</span>
        <span class="wp-m-row-txt"><b>${wp.hostOnly ? 'Contrôle hôte' : 'Contrôle partagé'}</b><small>${wp.hostOnly ? `Réservé à ${esc(hostName)}` : 'Tout le salon peut contrôler'}</small></span>
        ${amHost
          ? `<button type="button" class="wp-m-toggle${wp.hostOnly ? ' is-on' : ''}" data-fx="wp-host-toggle">${wp.hostOnly ? 'Verrouillé' : 'Verrouiller'}</button>`
          : `<button type="button" class="wp-m-toggle" data-fx="wp-host-claim">Devenir hôte</button>`}
      </div>`;

    const nextQueueItem = wp.queue[0];
    const nextActionRow = nextQueueItem
      ? `<button type="button" class="wp-m-item" data-fx="wp-next"><span class="wp-m-item-ico">${WP_ICO.next}</span><span class="wp-m-item-txt"><b>Vidéo suivante</b><small>${esc(nextQueueItem.title)}</small></span><span class="wp-m-row-chev" aria-hidden="true">${WP_ICO.chevRight}</span></button>`
      : '';
    const pipActionRow = (wp.kind === 'video' || wp.kind === 'hls')
      ? `<button type="button" id="wp-pip-btn" class="wp-m-item" data-fx="wp-pip"><span class="wp-m-item-ico">${WP_ICO.pip}</span><span class="wp-m-item-txt"><b>Image dans l’image</b></span><span class="wp-m-row-chev" aria-hidden="true">${WP_ICO.chevRight}</span></button>`
      : '';
    const ccActionRow = wp.kind === 'youtube'
      ? `<button type="button" id="wp-cc-btn" class="wp-m-item${wp.cc ? ' is-active' : ''}" data-fx="wp-cc" aria-pressed="${wp.cc ? 'true' : 'false'}"><span class="wp-m-item-ico">${WP_ICO.cc}</span><span class="wp-m-item-txt"><b>Sous-titres</b></span><span class="wp-m-item-val" id="wp-cc-state">${wp.cc ? 'Activés' : 'Désactivés'}</span></button>`
      : (wp.kind === 'video' || wp.kind === 'hls')
        ? `<button type="button" id="wp-cc-btn" class="wp-m-item${wp.subUrl && wp.subEnabled ? ' is-active' : ''}" data-fx="wp-sub-pick"><span class="wp-m-item-ico">${WP_ICO.cc}</span><span class="wp-m-item-txt"><b>Sous-titres</b></span><span class="wp-m-item-val" id="wp-cc-state">${wp.subName ? (wp.subEnabled ? 'Actifs' : 'Masqués') : 'SRT / VTT'}</span></button>`
        : '';
    const ytExtRow = wp.kind === 'youtube' && wp.embedId
      ? `<a id="wp-yt-ext" class="wp-m-item" href="https://www.youtube.com/watch?v=${esc(wp.embedId)}" target="_blank" rel="noopener noreferrer"><span class="wp-m-item-ico">${WP_ICO.ext}</span><span class="wp-m-item-txt"><b>Ouvrir sur YouTube</b></span><span class="wp-m-row-chev" aria-hidden="true">${WP_ICO.chevRight}</span></a>`
      : '';
    const posOrCloseRow = wp.hall
      ? `<button type="button" class="wp-m-item is-danger" data-fx="wp-close"><span class="wp-m-item-ico">${WP_ICO.close}</span><span class="wp-m-item-txt"><b>Fermer la Watch Party</b></span></button>`
      : `<button type="button" class="wp-m-item" data-fx="wp-pos"><span class="wp-m-item-ico">${WP_ICO.pos}</span><span class="wp-m-item-txt"><b>Position du lecteur</b></span><span class="wp-m-item-val">${wp.dockBottom ? 'En bas' : 'En haut'}</span></button>`;

    const loopLbl = wp.loopMode === 'one' ? 'Boucle 1' : wp.loopMode === 'all' ? 'Boucle' : 'Boucle off';
    const queueCount = wp.queue.length;

    const settingsBodyHtml = `<section class="wp-m-section" aria-label="Audio et lecture">
        <div class="wp-m-sec-lbl">Audio et lecture</div>
        <div class="wp-m-vol">
          <button type="button" id="wp-menu-mutebtn" class="wp-m-mute${isMuted ? ' is-muted' : ''}" data-fx="wp-mute" data-ico="${isMuted ? 'm' : 'v'}" aria-label="${isMuted ? 'Activer le son' : 'Couper le son'}">${isMuted ? WP_ICO.mute : WP_ICO.vol}</button>
          <input id="wp-vol" class="wp-seek wp-vol-range" type="range" min="0" max="100" step="1" value="${effVol}" style="--wp-pct:${effVol}%" aria-label="Volume">
          <span class="wp-m-vol-val"><b id="wp-vol-lbl">${effVol}%</b>${duckTag}</span>
        </div>
        <div class="wp-m-rate-block">
          <span class="wp-m-rate-lbl">Vitesse</span>
          <div class="wp-rate-row wp-m-rates" role="group" aria-label="Vitesse de lecture">
            ${WP_RATES.map((r) => `<button type="button" class="wp-rate-chip${r === wp.rate ? ' on' : ''}" data-fx="wp-setrate:${r}">${r}×</button>`).join('')}
          </div>
        </div>
      </section>
      <section class="wp-m-section" aria-label="Salon et ambiance">
        <div class="wp-m-sec-lbl">Salon</div>
        <div class="wp-m-ctrl-row is-amb" role="group" aria-label="Halo lumineux">
          <span class="wp-m-row-ico">${WP_ICO.ambilight}</span>
          <span class="wp-m-row-txt"><b>Halo lumineux</b></span>
          <div class="wp-m-seg">
            <button type="button" class="wp-m-seg-opt${wp.ambMode === 'live' ? ' on' : ''}" data-fx="wp-ambmode:live">${liveLbl}</button>
            <button type="button" class="wp-m-seg-opt${wp.ambMode === 'soft' ? ' on' : ''}" data-fx="wp-ambmode:soft">Doux</button>
            <button type="button" class="wp-m-seg-opt${wp.ambMode === 'off' ? ' on' : ''}" data-fx="wp-ambmode:off">Off</button>
          </div>
        </div>
        ${ambNote}
        ${hostRowHtml}
        ${subBarHtml}
      </section>
      <section class="wp-m-section is-list" aria-label="Actions rapides">
        <div class="wp-m-sec-lbl">Actions</div>
        <div class="wp-m-list">
          <button type="button" class="wp-m-item" data-fx="wp-countdown"><span class="wp-m-item-ico">${WP_ICO.timer}</span><span class="wp-m-item-txt"><b>Décompte 3-2-1</b><small>Lancement synchronisé</small></span><span class="wp-m-row-chev" aria-hidden="true">${WP_ICO.chevRight}</span></button>
          ${nextActionRow}
          ${pipActionRow}
          ${ccActionRow}
          <button type="button" class="wp-m-item" data-fx="wp-sync-req"><span class="wp-m-item-ico">${WP_ICO.sync}</span><span class="wp-m-item-txt"><b>Synchroniser</b></span><span class="wp-m-row-chev" aria-hidden="true">${WP_ICO.chevRight}</span></button>
          <button type="button" class="wp-m-item" data-fx="wp-change"><span class="wp-m-item-ico">${WP_ICO.change}</span><span class="wp-m-item-txt"><b>Changer de vidéo</b></span><span class="wp-m-row-chev" aria-hidden="true">${WP_ICO.chevRight}</span></button>
          ${ytExtRow}
          ${posOrCloseRow}
        </div>
      </section>`;

    const queueBodyHtml = `<div class="wp-m-qwrap">
        <div class="wp-m-qform">
          <input id="wp-q-inp" type="url" placeholder="Coller un lien vidéo ou audio…" autocomplete="off">
          <button type="button" class="wp-m-qadd" data-fx="wp-queue-add" aria-label="Ajouter à la file">${WP_ICO.plus}</button>
        </div>
        <div class="wp-m-qmodes">
          <button type="button" class="wp-m-qmode${wp.loopMode !== 'off' ? ' is-on' : ''}" data-fx="wp-loop">${WP_ICO.repeat}<span>${loopLbl}</span></button>
          <button type="button" class="wp-m-qmode${wp.shuffle ? ' is-on' : ''}" data-fx="wp-shuffle">${WP_ICO.shuffle}<span>Aléatoire</span></button>
          <button type="button" class="wp-m-qmode" data-fx="wp-next"${queueCount ? '' : ' disabled'}>${WP_ICO.next}<span>Suivant</span></button>
        </div>
        ${queueCount
          ? `<div class="wp-m-media-list" id="wp-queue-list">${wp.queue.map((it, idx) => {
            const thumb = it.thumb
              ? `<img class="wp-m-media-thumb" src="${esc(it.thumb)}" alt="" loading="lazy">`
              : `<span class="wp-m-media-thumb is-fallback">${idx + 1}</span>`;
            const srcLbl = it.provider === 'youtube' ? 'YouTube' : it.provider === 'vimeo' ? 'Vimeo' : it.provider === 'dailymotion' ? 'Dailymotion' : it.provider === 'twitch' ? 'Twitch' : it.kind === 'hls' ? 'HLS' : it.kind === 'audio' ? 'Audio' : 'Vidéo';
            return `<div class="wp-q-item wp-m-qrow" draggable="true" data-qid="${esc(it.id)}"><button type="button" class="wp-q-grip" data-qgrip="${esc(it.id)}" aria-label="Glisser pour réordonner" title="Glisser pour réordonner">${WP_ICO.grip}</button><button type="button" class="wp-m-qplay" data-fx="wp-queue-play:${esc(it.id)}" title="Lire maintenant">${thumb}<span class="wp-m-media-meta"><b>${esc(it.title)}</b><small>${esc(srcLbl)}${it.addedBy ? ` · ${esc(it.addedBy)}` : ''}</small></span></button><div class="wp-m-qacts"><button type="button" class="wp-m-qbtn" data-fx="wp-queue-up:${esc(it.id)}"${idx === 0 ? ' disabled' : ''} aria-label="Monter">${WP_ICO.up}</button><button type="button" class="wp-m-qbtn" data-fx="wp-queue-dn:${esc(it.id)}"${idx === queueCount - 1 ? ' disabled' : ''} aria-label="Descendre">${WP_ICO.down}</button><button type="button" class="wp-m-qbtn is-rm" data-fx="wp-queue-rm:${esc(it.id)}" aria-label="Retirer">${WP_ICO.close}</button></div></div>`;
          }).join('')}</div>`
          : `<div class="wp-m-empty">${WP_ICO.queue}<b>File d’attente vide</b><p>Ajoute un lien pour enchaîner sans couper la lecture.</p></div>`}
      </div>`;

    const histBodyHtml = `<div class="wp-m-qwrap">${buildWpHistListHtml()}</div>`;

    const activeBody = tab === 'queue' ? queueBodyHtml : tab === 'hist' ? histBodyHtml : settingsBodyHtml;
    const tabIdx = tab === 'queue' ? 1 : tab === 'hist' ? 2 : 0;

    return `<div class="wp-menu-bg" data-fx="wp-settings-close" aria-hidden="true"></div>
      <aside class="wp-menu-drawer" id="wp-pop" role="dialog" aria-modal="true" aria-label="Menu Watch Party">
        <div class="wp-m-head">
          ${headThumbHtml}
          <div class="wp-m-head-txt">
            <b id="wp-menu-title">${esc(wp.url ? stageTitle : 'Watch Party')}</b>
            <span id="wp-menu-meta">${esc(getWpMenuMetaText())}</span>
          </div>
          <button type="button" class="wp-m-close" data-fx="wp-settings-close" aria-label="Fermer le menu">${WP_ICO.close}</button>
        </div>
        <div class="wp-menu-tabs wp-m-tabs" role="tablist" aria-label="Sections du menu" style="--tab-i:${tabIdx}">
          <button type="button" role="tab" class="wp-m-tab${tab === 'settings' ? ' is-active' : ''}" data-fx="wp-menu-tab:settings" aria-selected="${tab === 'settings' ? 'true' : 'false'}"><span>Réglages</span></button>
          <button type="button" role="tab" class="wp-m-tab${tab === 'queue' ? ' is-active' : ''}" data-fx="wp-queue-toggle" aria-selected="${tab === 'queue' ? 'true' : 'false'}"><span>File</span><em>${queueCount ? queueCount : ''}</em></button>
          <button type="button" role="tab" class="wp-m-tab${tab === 'hist' ? ' is-active' : ''}" data-fx="wp-hist-toggle" aria-selected="${tab === 'hist' ? 'true' : 'false'}"><span>Récents</span></button>
          <span class="wp-m-tab-line" aria-hidden="true"></span>
        </div>
        <div class="wp-menu-body wp-m-body">${activeBody}</div>
      </aside>`;
  }

  function bindWpQueueDrag() {
    const list = document.getElementById('wp-queue-list');
    if (!list) return;
    let dragId = '';
    const clearMarks = () => list.querySelectorAll('.wp-q-item').forEach((el) => el.classList.remove('is-q-dragging', 'is-q-over'));
    list.querySelectorAll('.wp-q-item[data-qid]').forEach((row) => {
      row.ondragstart = (ev) => {
        dragId = row.dataset.qid || '';
        row.classList.add('is-q-dragging');
        if (ev.dataTransfer) { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', dragId); }
      };
      row.ondragover = (ev) => {
        ev.preventDefault();
        if (dragId && dragId !== row.dataset.qid) {
          list.querySelectorAll('.wp-q-item').forEach((el) => el.classList.remove('is-q-over'));
          row.classList.add('is-q-over');
        }
      };
      row.ondrop = (ev) => {
        ev.preventDefault();
        const targetId = row.dataset.qid || '';
        const srcId = dragId || ev.dataTransfer?.getData('text/plain') || '';
        clearMarks();
        dragId = '';
        if (srcId && targetId && srcId !== targetId) reorderWpQueue(srcId, targetId);
      };
      row.ondragend = () => { clearMarks(); dragId = ''; };
    });
    // Support tactile via la poignée .wp-q-grip
    list.querySelectorAll('.wp-q-grip[data-qgrip]').forEach((grip) => {
      grip.onpointerdown = (ev) => {
        if (ev.pointerType === 'mouse') return;
        const srcId = grip.dataset.qgrip || '';
        const srcRow = grip.closest('.wp-q-item');
        if (!srcId || !srcRow) return;
        ev.preventDefault();
        let overId = srcId;
        srcRow.classList.add('is-q-dragging');
        try { grip.setPointerCapture?.(ev.pointerId); } catch {}
        const onMove = (me) => {
          const hit = document.elementFromPoint(me.clientX, me.clientY)?.closest?.('.wp-q-item[data-qid]');
          list.querySelectorAll('.wp-q-item').forEach((el) => el.classList.remove('is-q-over'));
          if (hit && hit.dataset.qid !== srcId) {
            overId = hit.dataset.qid;
            hit.classList.add('is-q-over');
          }
        };
        const onUp = () => {
          grip.removeEventListener('pointermove', onMove);
          grip.removeEventListener('pointerup', onUp);
          grip.removeEventListener('pointercancel', onUp);
          clearMarks();
          if (overId && overId !== srcId) reorderWpQueue(srcId, overId);
        };
        grip.addEventListener('pointermove', onMove);
        grip.addEventListener('pointerup', onUp);
        grip.addEventListener('pointercancel', onUp);
      };
    });
  }

  function bindWpVolSlider() {
    const volInp = document.getElementById('wp-vol');
    if (volInp) {
      volInp.oninput = () => {
        const v = Math.max(0, Math.min(100, Math.round(Number(volInp.value) || 0)));
        wp.volume = v;
        wp.muted = v === 0;
        applyWpVolumeAndRate();
        renderWatchStatus();
      };
    }
    const qInp = document.getElementById('wp-q-inp');
    if (qInp) {
      qInp.onkeydown = (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          if (addToWpQueue(qInp.value || '')) qInp.value = '';
        }
      };
    }
    bindWpQueueDrag();
  }

  let wpMenuCloseTimer = 0;

  function bindWpMenuSwipe(portal) {
    const drawer = portal?.querySelector('.wp-menu-drawer');
    const bg = portal?.querySelector('.wp-menu-bg');
    if (!drawer || drawer.dataset.swipeBound === '1') return;
    drawer.dataset.swipeBound = '1';
    let startX = 0;
    let startY = 0;
    let tracking = false;
    let swiping = false;
    let dx = 0;
    const onDown = (ev) => {
      if (ev.pointerType !== 'touch' && ev.pointerType !== 'pen') return;
      if (ev.target?.closest?.('button, a, input, select, textarea, [role="tab"], [data-qgrip], [draggable="true"], .wp-m-seg, .wp-m-rates, .wp-m-vol')) return;
      tracking = true;
      swiping = false;
      startX = ev.clientX;
      startY = ev.clientY;
      dx = 0;
    };
    const onMove = (ev) => {
      if (!tracking) return;
      const curX = ev.clientX - startX;
      const curY = ev.clientY - startY;
      if (!swiping) {
        if (Math.abs(curY) > 10 && Math.abs(curY) >= Math.abs(curX) * 0.8) { tracking = false; return; }
        if (curX > 24 && curX > Math.abs(curY) * 2) {
          swiping = true;
          drawer.classList.add('is-swiping');
          if (bg) bg.style.transition = 'none';
        } else {
          return;
        }
      }
      dx = Math.max(0, curX);
      drawer.style.transform = `translate3d(${dx}px,0,0)`;
      if (bg) {
        const w = drawer.offsetWidth || 340;
        bg.style.opacity = String(Math.max(0, 1 - (dx / w)));
      }
    };
    const onEnd = () => {
      if (!tracking) return;
      tracking = false;
      if (!swiping) return;
      swiping = false;
      const w = drawer.offsetWidth || 340;
      const shouldClose = dx > Math.min(115, w * 0.34);
      drawer.classList.remove('is-swiping');
      if (bg) { bg.style.transition = ''; bg.style.opacity = ''; }
      drawer.style.transform = '';
      if (shouldClose) {
        wp.settingsOpen = false;
        syncWpSettingsPop();
      }
    };
    drawer.addEventListener('pointerdown', onDown, { passive: true });
    drawer.addEventListener('pointermove', onMove, { passive: true });
    drawer.addEventListener('pointerup', onEnd, { passive: true });
    drawer.addEventListener('pointercancel', onEnd, { passive: true });
  }

  function syncWpSettingsPop() {
    let portal = document.getElementById('duova-wp-menu');
    const shouldShow = Boolean(wp.open && wp.url && !wp.minimized && wp.settingsOpen);
    document.querySelectorAll('#duova-wp-box [data-fx="wp-settings"]').forEach((el) => {
      el.classList.toggle('is-on', shouldShow);
      el.setAttribute('aria-expanded', shouldShow ? 'true' : 'false');
    });
    if (!shouldShow) {
      if (!portal) return;
      if (!portal.classList.contains('is-open')) return;
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
      if (reduced || !wp.open || wp.minimized) {
        clearTimeout(wpMenuCloseTimer);
        portal.remove();
        return;
      }
      portal.classList.remove('is-open');
      clearTimeout(wpMenuCloseTimer);
      wpMenuCloseTimer = setTimeout(() => {
        if (!wp.settingsOpen) document.getElementById('duova-wp-menu')?.remove();
      }, 240);
      return;
    }
    clearTimeout(wpMenuCloseTimer);
    if (!portal) {
      portal = document.createElement('div');
      portal.id = 'duova-wp-menu';
      portal.className = 'wp-menu-portal';
      portal.innerHTML = buildWpSettingsPopHtml();
      const bodyEl = portal.querySelector('.wp-menu-body');
      if (bodyEl) bodyEl.dataset.sig = bodyEl.innerHTML;
      portal.classList.toggle('is-land-menu', Boolean(wp.landscape));
      document.body.appendChild(portal);
      bindWpMenuSwipe(portal);
      bindWpVolSlider();
      // Force initial off-screen layout before transitioning to .is-open
      void portal.offsetWidth;
      portal.classList.add('is-open');
      return;
    }
    portal.classList.toggle('is-land-menu', Boolean(wp.landscape));
    portal.classList.add('is-open');
    const nextWrap = document.createElement('div');
    nextWrap.innerHTML = buildWpSettingsPopHtml();

    // Update header in place so the thumbnail never flickers or reloads
    updateWpMenuMeta();
    const curThumb = portal.querySelector('.wp-m-head .wp-m-thumb');
    const nextThumb = nextWrap.querySelector('.wp-m-head .wp-m-thumb');
    if (curThumb && nextThumb) {
      if (curThumb.tagName === 'IMG' && nextThumb.tagName === 'IMG') {
        const nextSrc = nextThumb.getAttribute('src') || '';
        if (curThumb.getAttribute('src') !== nextSrc) curThumb.setAttribute('src', nextSrc);
      } else if (curThumb.outerHTML !== nextThumb.outerHTML) {
        curThumb.replaceWith(nextThumb);
      }
    }

    // Update tabs in place so the underline indicator smoothly slides
    const curTabs = portal.querySelector('.wp-menu-tabs');
    const nextTabs = nextWrap.querySelector('.wp-menu-tabs');
    if (curTabs && nextTabs) {
      const nextIdx = nextTabs.style.getPropertyValue('--tab-i');
      if (nextIdx && curTabs.style.getPropertyValue('--tab-i') !== nextIdx) {
        curTabs.style.setProperty('--tab-i', nextIdx);
      }
      const curBtns = curTabs.querySelectorAll('[role="tab"]');
      const nextBtns = nextTabs.querySelectorAll('[role="tab"]');
      if (curBtns.length === nextBtns.length) {
        curBtns.forEach((btn, i) => {
          const nextCls = nextBtns[i].className;
          if (btn.className !== nextCls) btn.className = nextCls;
          const nextSel = nextBtns[i].getAttribute('aria-selected') || 'false';
          if (btn.getAttribute('aria-selected') !== nextSel) btn.setAttribute('aria-selected', nextSel);
          const em = btn.querySelector('em');
          const nextEm = nextBtns[i].querySelector('em');
          if (em && nextEm && em.textContent !== nextEm.textContent) em.textContent = nextEm.textContent;
        });
      }
    }

    // Replace body ONLY if its markup actually changed, preserving scrollTop
    const curBody = portal.querySelector('.wp-menu-body');
    const nextBody = nextWrap.querySelector('.wp-menu-body');
    if (curBody && nextBody) {
      const nextHtml = nextBody.innerHTML;
      if (curBody.dataset.sig !== nextHtml) {
        const prevScroll = curBody.scrollTop;
        curBody.innerHTML = nextHtml;
        curBody.dataset.sig = nextHtml;
        curBody.scrollTop = prevScroll;
        bindWpVolSlider();
      }
    }
  }

  async function submitWpHallChat() {
    const inp = document.getElementById('wp-hall-inp');
    const txt = String(inp?.value || '').trim();
    if (!txt) return;
    if (wp.room && ctx?.getRoom?.() !== wp.room) {
      return toast(`Retourne dans le salon ${wp.room} pour écrire.`);
    }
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
      amb.classList.toggle('is-amb-soft', active && wp.ambMode === 'soft');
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
          }, wp.ambMode === 'soft' ? 9000 : 4200);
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
    if (!wp.open || !getWpRoom()) return;
    const media = document.getElementById('wp-media');
    const t = media ? media.currentTime : wp.time;
    const payload = {
      action: 'ping',
      viewing: true,
      playing: Boolean(wp.playing),
      time: t || 0,
      rate: wp.rate || 1,
      hasQueue: wp.queue.length > 0,
      loopMode: wp.loopMode,
      shuffle: wp.shuffle,
      hostPid: wp.hostPid || undefined,
      hostOnly: wp.hostOnly || undefined,
    };
    if (wp.mediaId) {
      payload.mediaId = wp.mediaId;
      payload.kind = wp.kind;
      payload.mime = wp.mime || undefined;
      payload.title = wp.title || undefined;
    } else if (wp.url) {
      payload.url = wp.url;
      payload.title = wp.title || undefined;
    }
    sendWpSignal(payload);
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
        if (!wp.open || !wp.playing || wp.seeking) return;
        if (wp.kind === 'youtube' && wp.ytStarted && !wp.ytNeedTap) {
          wp.time = wp.duration > 0 ? Math.min(wp.duration, (wp.time || 0) + 0.25 * (wp.rate || 1)) : (wp.time || 0) + 0.25 * (wp.rate || 1);
          renderWatchStatus();
        } else if (wp.kind === 'embed' && wp.provider === 'dailymotion') {
          wp.time = wp.duration > 0 ? Math.min(wp.duration, (wp.time || 0) + 0.25 * (wp.rate || 1)) : (wp.time || 0) + 0.25 * (wp.rate || 1);
          renderWatchStatus();
        }
        saveWpHistory(false);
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
    updateWpMenuMeta();
    updateWpAmbilight();
  }

  window.addEventListener('resize', () => {
    if (wp.open && wp.minimized) applyMinPos(document.getElementById('duova-wp-box'));
    if (wp.open && wp.ambilight && !wp.minimized) syncWpAmbilightRect();
  });
  window.addEventListener('orientationchange', () => {
    if (wp.open && wp.minimized) {
      setTimeout(() => applyMinPos(document.getElementById('duova-wp-box')), 140);
    }
    if (wp.open && wp.ambilight && !wp.minimized) {
      setTimeout(syncWpAmbilightRect, 120);
      setTimeout(syncWpAmbilightRect, 320);
    }
  });

  window.addEventListener('message', (ev) => {
    if (!wp.open) return;
    // Vimeo & Dailymotion postMessage sync
    if (wp.kind === 'embed' && (ev.origin === 'https://player.vimeo.com' || ev.origin === 'https://geo.dailymotion.com')) {
      let msg = ev.data;
      if (typeof msg === 'string') {
        try { msg = JSON.parse(msg); } catch { return; }
      }
      if (!msg || typeof msg !== 'object') return;
      const evName = msg.event || msg.type || '';
      const d = msg.data || msg;
      if (evName === 'loaded' || evName === 'ready' || evName === 'video_start') {
        applyWpVolumeAndRate();
        if (wp.time >= 1) postEmbedCmd(document.getElementById('wp-embed'), wp.provider === 'vimeo' ? 'setCurrentTime' : 'seek', wp.time);
        if (wp.playing) postEmbedCmd(document.getElementById('wp-embed'), 'play');
      } else if (evName === 'timeupdate' && Number.isFinite(d.seconds ?? d.time)) {
        wp.time = Number(d.seconds ?? d.time);
        if (Number.isFinite(d.duration) && d.duration > 0) wp.duration = Number(d.duration);
        renderWatchStatus();
      } else if (evName === 'play') {
        const was = wp.playing;
        wp.playing = true;
        if (!was && !isWpSuppressed()) {
          wp.lastSyncAt = Date.now();
          sendWpSignal({ action: 'play', time: wp.time });
        }
        renderWatchStatus();
      } else if (evName === 'pause') {
        const was = wp.playing;
        wp.playing = false;
        if (was && !isWpSuppressed()) {
          wp.lastSyncAt = Date.now();
          sendWpSignal({ action: 'pause', time: wp.time });
        }
        renderWatchStatus();
      } else if (evName === 'seeked' && Number.isFinite(d.seconds ?? d.time)) {
        const cur = Number(d.seconds ?? d.time);
        wp.time = cur;
        if (!isWpSuppressed() && Date.now() - wp.lastSyncAt > 900) {
          wp.lastSyncAt = Date.now();
          sendWpSignal({ action: 'seek', time: cur });
        }
        renderWatchStatus();
      } else if (evName === 'ended' || evName === 'video_end') {
        wp.playing = false;
        if (playNextFromQueue()) return;
        renderWatchStatus();
      }
      return;
    }
    if (wp.kind !== 'youtube') return;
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
            sendWpSignal({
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
        sendWpSignal({ action: 'seek', time: cur });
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
        sendWpSignal({ action: 'play', time: wp.time });
      }
      updateWpShieldState();
      renderWatchStatus();
      kickWpHud(true);
    } else if (pState === 2) {
      const wasPlaying = wp.playing;
      wp.playing = false;
      if (wasPlaying && !isWpSuppressed()) {
        wp.lastSyncAt = Date.now();
        sendWpSignal({ action: 'pause', time: wp.time });
      }
      updateWpShieldState();
      renderWatchStatus();
      kickWpHud(false);
    } else if (pState === 0 && wp.playing) {
      wp.playing = false;
      if (playNextFromQueue()) return;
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
          provider: 'youtube',
          embedId: id,
          thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          portrait: isShorts,
          rawUrl: `https://www.youtube.com/watch?v=${id}`,
          url: buildYtEmbedUrl(id),
        };
      }
      return null;
    }
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const m = u.pathname.match(/\/(?:video\/)?(\d{5,12})(?:\/|$)/);
      if (m) {
        return {
          kind: 'embed',
          provider: 'vimeo',
          embedId: m[1],
          thumb: '',
          portrait: false,
          rawUrl: `https://vimeo.com/${m[1]}`,
          url: `https://player.vimeo.com/video/${m[1]}?api=1&dnt=1&title=0&byline=0&portrait=0`,
        };
      }
      return null;
    }
    if (host === 'dailymotion.com' || host === 'geo.dailymotion.com' || host === 'dai.ly') {
      let id = '';
      if (host === 'dai.ly') id = u.pathname.slice(1).split('/')[0];
      else if (u.pathname.startsWith('/video/')) id = (u.pathname.split('/')[2] || '').split('_')[0];
      else if (u.searchParams.get('video')) id = u.searchParams.get('video') || '';
      if (/^[A-Za-z0-9]{5,12}$/.test(id)) {
        return {
          kind: 'embed',
          provider: 'dailymotion',
          embedId: id,
          thumb: '',
          portrait: false,
          rawUrl: `https://www.dailymotion.com/video/${id}`,
          url: `https://geo.dailymotion.com/player.html?video=${id}`,
        };
      }
      return null;
    }
    if (host === 'twitch.tv' || host === 'clips.twitch.tv' || host === 'player.twitch.tv') {
      const parent = encodeURIComponent((typeof location !== 'undefined' && location.hostname) || 'localhost');
      if (host === 'clips.twitch.tv' || u.pathname.includes('/clip/')) {
        const slug = host === 'clips.twitch.tv' ? u.pathname.slice(1).split('/')[0] : (u.pathname.split('/clip/')[1] || '').split('/')[0];
        if (/^[A-Za-z0-9_-]{6,64}$/.test(slug)) {
          return {
            kind: 'embed',
            provider: 'twitch',
            embedId: slug,
            thumb: '',
            portrait: false,
            rawUrl: u.href,
            url: `https://clips.twitch.tv/embed?clip=${encodeURIComponent(slug)}&parent=${parent}&autoplay=false`,
          };
        }
      }
      const vidMatch = u.pathname.match(/^\/videos\/(\d{5,14})/);
      if (vidMatch) {
        return {
          kind: 'embed',
          provider: 'twitch',
          embedId: vidMatch[1],
          thumb: '',
          portrait: false,
          rawUrl: u.href,
          url: `https://player.twitch.tv/?video=${vidMatch[1]}&parent=${parent}&autoplay=false`,
        };
      }
      const chan = u.pathname.slice(1).split('/')[0];
      if (/^[A-Za-z0-9_]{3,30}$/.test(chan) && !['videos', 'clip', 'directory', 'settings'].includes(chan.toLowerCase())) {
        return {
          kind: 'embed',
          provider: 'twitch',
          embedId: chan,
          thumb: '',
          portrait: false,
          rawUrl: u.href,
          url: `https://player.twitch.tv/?channel=${encodeURIComponent(chan)}&parent=${parent}&autoplay=false`,
        };
      }
      return null;
    }
    if (/\.m3u8(\?|$)/i.test(u.pathname + u.search)) {
      return { kind: 'hls', provider: 'hls', embedId: '', thumb: '', rawUrl: u.href, url: u.href };
    }
    if (/\.(mp3|m4a|ogg|wav|aac)(\?|$)/i.test(u.pathname + u.search)) {
      return { kind: 'audio', provider: '', embedId: '', thumb: '', rawUrl: u.href, url: u.href };
    }
    return { kind: 'video', provider: '', embedId: '', thumb: '', rawUrl: u.href, url: u.href };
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

  function applyWpMediaAction(msg, fromPid = '', targetRoom = '') {
    if (!msg) return;
    if (targetRoom && !wp.room) wp.room = targetRoom;
    if (targetRoom && wp.room && wp.room !== targetRoom) return;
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
      if (msg.hostPid && !wp.hostPid) wp.hostPid = String(msg.hostPid);
      if (typeof msg.hostOnly === 'boolean' && msg.hostPid && msg.hostPid === wp.hostPid) wp.hostOnly = msg.hostOnly;
      // Synchronisation automatique si on ouvre une Watch Party vide alors qu'un ami regarde déjà
      if (wp.open && !wp.url && !wp.mediaId && !wp.loadingRemote) {
        if (msg.hasQueue) sendWpSignal({ action: 'sync_req' });
        if (msg.mediaId) {
          downloadWatchPartyMedia(msg, targetRoom);
          return;
        }
        if (msg.url) {
          applyWpMediaAction({ action: 'load', url: msg.url, title: msg.title, playing: msg.playing, time: msg.time, rate: msg.rate, hostPid: msg.hostPid, hostOnly: msg.hostOnly }, fromPid);
          return;
        }
      }
      if (wp.open && msg.hasQueue && !wp.queue.length && Date.now() - wp.lastSyncAt > 4000) {
        wp.lastSyncAt = Date.now();
        sendWpSignal({ action: 'sync_req' });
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
          const embed = document.getElementById('wp-embed');
          suppressWp(800);
          wp.lastSyncAt = Date.now();
          wp.time = msg.time;
          wp.ytPrevTime = msg.time;
          if (media) { try { media.currentTime = msg.time; } catch {} }
          else if (iframe) postYtCmd(iframe, 'seekTo', [msg.time, true]);
          else if (embed) postEmbedCmd(embed, wp.provider === 'vimeo' ? 'setCurrentTime' : 'seek', msg.time);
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
      saveWpHistory(true);
      stopDetachedSse();
      clearWpLocalMedia(false);
      stopWpTimers();
      try { screen.orientation?.unlock?.(); } catch {}
      wp.open = false;
      wp.room = '';
      wp.detached = false;
      wp.minimized = false;
      wp.hall = false;
      wp.hallMoreReacts = false;
      wp.landscape = false;
      wp.settingsOpen = false;
      wp.histOpen = false;
      wp.url = '';
      wp.rawUrl = '';
      wp.provider = '';
      wp.thumb = '';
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
      destroyWpHls();
      clearWpSubtitles();
      stopWpCountdown();
      wp.hostPid = '';
      wp.hostOnly = false;
      wp.viewers.clear();
      syncWpImmersive();
      renderWatchOverlay();
      return;
    }
    if (msg.action === 'host_state') {
      if (typeof msg.hostPid === 'string') wp.hostPid = msg.hostPid;
      if (typeof msg.hostOnly === 'boolean') wp.hostOnly = msg.hostOnly;
      syncWpSettingsPop();
      updateWpHeaderMeta();
      return;
    }
    if (msg.action === 'rate' && Number.isFinite(Number(msg.rate))) {
      if (wp.hostOnly && wp.hostPid && fromPid && fromPid !== wp.hostPid) return;
      const nextR = Math.max(0.5, Math.min(2.5, Number(msg.rate)));
      wp.rate = nextR;
      applyWpVolumeAndRate();
      renderWatchStatus();
      return;
    }
    if (msg.action === 'countdown' && Number.isFinite(Number(msg.startAt))) {
      if (wp.hostOnly && wp.hostPid && fromPid && fromPid !== wp.hostPid) return;
      if (Number.isFinite(Number(msg.time))) {
        const t = Number(msg.time);
        wp.time = t;
        const m = document.getElementById('wp-media');
        if (m && Math.abs((m.currentTime || 0) - t) > 1.2) { try { m.currentTime = t; } catch {} }
        else if (iframe) postYtCmd(iframe, 'seekTo', [t, true]);
        else if (wp.kind === 'embed') postEmbedCmd(document.getElementById('wp-embed'), wp.provider === 'vimeo' ? 'setCurrentTime' : 'seek', t);
      }
      runWpCountdown(Number(msg.startAt), false);
      return;
    }
    if (msg.action === 'react' && typeof msg.em === 'string') {
      const m = (ctx?.getWatchMembers?.() || []).find((x) => x.id === fromPid);
      spawnWpReaction(msg.em.slice(0, 8), false, msg.name || m?.name || '');
      return;
    }
    if (msg.action === 'queue_add' && msg.item) {
      const it = sanitizeQueueItem(msg.item);
      if (it && !wp.queue.some((x) => x.id === it.id) && wp.queue.length < 25) {
        wp.queue.push(it);
        syncWpSettingsPop();
        renderWpQueueBadge();
      }
      return;
    }
    if (msg.action === 'queue_remove' && typeof msg.id === 'string') {
      removeWpQueueItem(msg.id, false);
      return;
    }
    if (msg.action === 'queue_sync' && Array.isArray(msg.queue)) {
      wp.queue = msg.queue.map(sanitizeQueueItem).filter(Boolean).slice(0, 25);
      if (msg.loopMode === 'off' || msg.loopMode === 'all' || msg.loopMode === 'one') wp.loopMode = msg.loopMode;
      if (typeof msg.shuffle === 'boolean') wp.shuffle = msg.shuffle;
      syncWpSettingsPop();
      renderWpQueueBadge();
      return;
    }
    if (msg.action === 'sync_req' && wp.open && (wp.url || wp.mediaId)) {
      const t = media ? media.currentTime : wp.time;
      if (wp.mediaId) {
        sendWpSignal({ action: 'load_media', mediaId: wp.mediaId, mime: wp.mime || undefined, kind: wp.kind, title: wp.title || undefined, playing: wp.playing, time: t, rate: wp.rate || 1, hostPid: wp.hostPid || undefined, hostOnly: wp.hostOnly || undefined });
      } else {
        sendWpSignal({ action: 'load', url: wp.url, title: wp.title || undefined, playing: wp.playing, time: t, rate: wp.rate || 1, hostPid: wp.hostPid || undefined, hostOnly: wp.hostOnly || undefined });
      }
      sendWpSignal({ action: 'queue_sync', queue: wp.queue, loopMode: wp.loopMode, shuffle: wp.shuffle });
      if (wp.hostPid) sendWpSignal({ action: 'host_state', hostPid: wp.hostPid, hostOnly: wp.hostOnly });
      return;
    }
    if (msg.action === 'play' || msg.action === 'pause' || msg.action === 'seek') {
      if (wp.hostOnly && wp.hostPid && fromPid && fromPid !== wp.hostPid) return;
      const t = Number(msg.time) || 0;
      wp.time = t;
      wp.ytPrevTime = t;
      if (msg.action === 'play') wp.playing = true;
      if (msg.action === 'pause') wp.playing = false;
      const embed = document.getElementById('wp-embed');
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
      } else if (embed && wp.kind === 'embed') {
        if (msg.action === 'play') {
          if (t > 0) postEmbedCmd(embed, wp.provider === 'vimeo' ? 'setCurrentTime' : 'seek', t);
          postEmbedCmd(embed, 'play');
        }
        if (msg.action === 'pause') postEmbedCmd(embed, 'pause');
        if (msg.action === 'seek') postEmbedCmd(embed, wp.provider === 'vimeo' ? 'setCurrentTime' : 'seek', t);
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
      const effStr = String(effVol);
      if (volInp.value !== effStr) volInp.value = effStr;
      volInp.style.setProperty('--wp-pct', `${effVol}%`);
    }
    const volLbl = document.getElementById('wp-vol-lbl');
    if (volLbl) {
      const nextVolTxt = `${wp.muted ? 0 : Math.round(wp.volume ?? 100)}%`;
      if (volLbl.textContent !== nextVolTxt) volLbl.textContent = nextVolTxt;
    }
    const menuMuteBtn = document.getElementById('wp-menu-mutebtn');
    if (menuMuteBtn) {
      const isMuted = wp.muted || wp.volume === 0;
      if (menuMuteBtn.dataset.ico !== (isMuted ? 'm' : 'v')) {
        menuMuteBtn.innerHTML = isMuted ? WP_ICO.mute : WP_ICO.vol;
        menuMuteBtn.dataset.ico = isMuted ? 'm' : 'v';
      }
      menuMuteBtn.classList.toggle('is-muted', isMuted);
      menuMuteBtn.setAttribute('aria-label', isMuted ? 'Activer le son' : 'Couper le son');
    }
    updateWpMenuMeta();
    const rBtn = document.getElementById('wp-ratebtn');
    if (rBtn) rBtn.textContent = `${wp.rate}×`;
    document.querySelectorAll('#duova-wp-menu [data-fx^="wp-setrate:"], #duova-wp-box [data-fx^="wp-setrate:"]').forEach((el) => {
      el.classList.toggle('on', Number(el.dataset.fx.split(':')[1]) === wp.rate);
    });
    const art = document.getElementById('wp-eq');
    if (art) art.classList.toggle('on', Boolean(wp.playing));
    const miniSt = document.getElementById('wp-mini-st');
    if (miniSt) {
      const miniTime = wp.url && (wp.time > 0 || wp.duration > 0)
        ? ` · ${fmtWpTime(wp.time)}${wp.duration > 0 ? ` / ${fmtWpTime(wp.duration)}` : ''}`
        : '';
      const nextMini = `${statusTxt}${miniTime}`;
      if (miniSt.textContent !== nextMini) miniSt.textContent = nextMini;
    }
    const miniProg = document.getElementById('wp-mini-prog-bar');
    if (miniProg) {
      const pct = wp.duration > 0 ? Math.max(0, Math.min(100, (wp.time / wp.duration) * 100)) : 0;
      miniProg.style.width = `${pct.toFixed(1)}%`;
    }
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
      const ccOn = wp.kind === 'youtube' ? Boolean(wp.cc) : Boolean(wp.subUrl && wp.subEnabled);
      ccBtn.classList.toggle('is-active', ccOn);
      ccBtn.setAttribute('aria-pressed', ccOn ? 'true' : 'false');
      const ccState = document.getElementById('wp-cc-state');
      if (ccState) {
        const nextCc = wp.kind === 'youtube'
          ? (wp.cc ? 'Activés' : 'Désactivés')
          : (wp.subName ? (wp.subEnabled ? 'Actifs' : 'Masqués') : 'SRT / VTT');
        if (ccState.textContent !== nextCc) ccState.textContent = nextCc;
      }
    }
    syncWpMediaSession();
    updateWpAmbilight();
  }

  function openWatchParty() {
    const activeRoom = ctx?.getRoom?.() || '';
    if (wp.open && wp.room && activeRoom && wp.room !== activeRoom) {
      saveWpHistory(true);
      sendWpSignal({ action: 'leave' }, wp.room);
      clearWpLocalMedia(false);
      wp.url = ''; wp.rawUrl = ''; wp.kind = ''; wp.provider = ''; wp.thumb = ''; wp.title = ''; wp.embedId = ''; wp.playing = false; wp.duration = 0; wp.time = 0;
      wp.ytPrevTime = 0; wp.pendingYtStart = 0; wp.pendingYtPlay = false; wp.ytStarted = false; wp.ytNeedTap = false; wp.seeking = false;
      wp.queue = []; wp.queueOpen = false; wp.histOpen = false;
      wp.viewers.clear();
    }
    stopDetachedSse();
    if (activeRoom) wp.room = activeRoom;
    wp.detached = false;
    wp.open = true;
    wp.minimized = false;
    wp.settingsOpen = false;
    ensureWpTimers();
    sendWpSignal({ action: 'sync_req' });
    sendWpPing();
    renderWatchOverlay();
  }

  function loadWatchPartyUrl(raw, forcedTitle = '', autoPlay = false, startTime = 0, forcedThumb = '') {
    const parsed = parseWatchUrl(raw);
    if (!parsed) return toast('Utilise un lien HTTPS YouTube, Vimeo, Dailymotion, Twitch, HLS ou vidéo/audio.');
    saveWpHistory(true);
    destroyWpHls();
    stopWpCountdown();
    clearWpLocalMedia(true);
    if (!wp.hostPid) wp.hostPid = ctx?.getMe?.() || '';
    const resumeAt = startTime > 0 ? startTime : getWpResumeFor(parsed.url);
    const defaultTitle = parsed.provider === 'youtube' ? 'YouTube' : parsed.provider === 'vimeo' ? 'Vimeo' : parsed.provider === 'dailymotion' ? 'Dailymotion' : parsed.provider === 'twitch' ? `Twitch · ${parsed.embedId}` : parsed.kind === 'hls' ? 'Flux HLS' : parsed.kind === 'audio' ? 'Audio' : 'Vidéo';
    wp.url = parsed.url;
    wp.rawUrl = parsed.rawUrl || parsed.url;
    wp.kind = parsed.kind;
    wp.provider = parsed.provider || '';
    wp.embedId = parsed.embedId || '';
    wp.thumb = forcedThumb || parsed.thumb || '';
    wp.title = forcedTitle || defaultTitle;
    wp.playing = Boolean(autoPlay);
    wp.time = resumeAt;
    wp.ytPrevTime = resumeAt;
    wp.pendingYtStart = resumeAt;
    wp.pendingYtPlay = parsed.kind === 'youtube' && Boolean(autoPlay);
    wp.ytStarted = false;
    wp.ytNeedTap = false;
    wp.settingsOpen = false;
    wp.histOpen = false;
    wp.duration = 0;
    wp.portrait = Boolean(parsed.portrait);
    wp.aspect = parsed.portrait ? (9 / 16) : 0;
    wp.ambTainted = false;
    wp.ambImgId = '';
    wp.minimized = false;
    ensureWpTimers();
    sendWpSignal({ action: 'load', url: parsed.rawUrl || parsed.url, title: wp.title, playing: Boolean(autoPlay), time: resumeAt, rate: wp.rate || 1, hostPid: wp.hostPid || undefined, hostOnly: wp.hostOnly || undefined });
    if (resumeAt >= 8 && startTime === 0) toast(`Reprise à ${fmtWpTime(resumeAt)}`);
    saveWpHistory(true);
    renderWatchOverlay();
    if (parsed.provider && parsed.embedId && ['youtube', 'vimeo', 'dailymotion'].includes(parsed.provider)) {
      const targetUrl = parsed.url;
      fetchWpMeta(parsed.provider, parsed.embedId).then((meta) => {
        if (!meta || wp.url !== targetUrl) return;
        if (meta.title) { wp.title = meta.title.slice(0, 56); updateWpHeaderMeta(); }
        if (meta.thumb) wp.thumb = meta.thumb;
        saveWpHistory(true);
      });
    }
  }

  function syncWpImmersive() {
    const root = document.documentElement;
    if (!root) return;
    const isImmersive = Boolean(wp.open && (wp.hall || wp.landscape));
    const isLand = Boolean(wp.open && wp.landscape);
    root.classList.toggle('wp-immersive', isImmersive);
    root.classList.toggle('wp-immersive-land', isLand);
  }

  function renderWatchOverlay() {
    syncWpImmersive();
    let box = document.getElementById('duova-wp-box');
    if (!wp.open) {
      removeWpAmbilightEl();
      stopWpTimers();
      document.getElementById('duova-wp-menu')?.remove();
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
    const hostTagHtml = wp.hostOnly ? `<span class="wp-host-tag" title="Contrôle réservé à l’hôte">Hôte</span>` : '';
    const menuHeaderBtn = wp.url
      ? `<button type="button" class="wp-ibtn wp-hide-min wp-menu-btn${wp.settingsOpen ? ' is-on' : ''}" data-fx="wp-settings" title="Menu" aria-label="Menu" aria-expanded="${wp.settingsOpen ? 'true' : 'false'}">${WP_ICO.menu}</button>`
      : '';
    const headerHtml = `<div class="wp-hd"><button type="button" class="wp-hd-expand" data-fx="wp-expand"><span class="wp-dot${wp.playing ? ' on' : ''}" id="wp-live-dot"></span><span class="wp-hd-txt"><span class="wp-hd-top"><b id="wp-title">${esc(wp.url ? stageTitle : 'Watch Party')}</b>${hostTagHtml}<span class="wp-lock-ico" title="Chiffré de bout en bout">${WP_ICO.lock}</span></span><span class="wp-viewers" id="wp-viewers"></span><span class="wp-mini-st" id="wp-mini-st">${esc(wp.uploading || (wp.playing ? 'En lecture' : 'En pause'))}</span></span></button>${wp.url ? `<button type="button" class="wp-ibtn wp-mini-play" data-fx="wp-toggle" aria-label="${wp.playing ? 'Pause' : 'Lecture'}">${wp.playing ? WP_ICO.pause : WP_ICO.play}</button>` : ''}${menuHeaderBtn}<button type="button" class="wp-ibtn wp-hide-min" data-fx="wp-hall-toggle" title="Ouvrir la grande salle" aria-label="Grande salle">${WP_ICO.clapper}</button><button type="button" class="wp-ibtn wp-hide-min" data-fx="wp-min" title="Réduire (garder le chat)" aria-label="Réduire">${WP_ICO.min}</button><button type="button" class="wp-ibtn" data-fx="wp-close" title="Fermer" aria-label="Fermer">${WP_ICO.close}</button><span class="wp-mini-prog" aria-hidden="true"><i id="wp-mini-prog-bar"></i></span></div>`;
    const hallAmbBtn = wp.url
      ? `<button type="button" class="wp-hall-circle wp-hall-amb${wp.ambilight ? ' is-on' : ''}" data-fx="wp-amb" aria-pressed="${wp.ambilight ? 'true' : 'false'}" title="Rétroéclairage immersif (Ambilight)" aria-label="Ambilight">${WP_ICO.ambilight}</button>`
      : '';
    const hallRightBtn = wp.url
      ? `<button type="button" class="wp-hall-circle wp-hall-more${wp.settingsOpen ? ' is-on' : ''}" data-fx="wp-settings" title="Menu" aria-label="Menu" aria-expanded="${wp.settingsOpen ? 'true' : 'false'}">${WP_ICO.menu}</button>`
      : `<button type="button" class="wp-hall-circle wp-hall-more" data-fx="wp-close" title="Fermer" aria-label="Fermer">${WP_ICO.close}</button>`;
    const hallHeaderHtml = `<div class="wp-hall-hd"><button type="button" class="wp-hall-circle" data-fx="wp-hall-toggle" title="Retour au mini lecteur" aria-label="Retour">${WP_ICO.back}</button><div class="wp-hall-brand"><span class="wp-hall-logo">${WP_ICO.brand}</span><b>DUOVA</b></div><div class="wp-hall-right"><span class="wp-hall-live"><span class="wp-dot${wp.playing && !wp.ytNeedTap ? ' on' : ''}" id="wp-hall-dot"></span><span class="wp-hall-avs" id="wp-hall-avs"></span><span class="wp-hall-live-txt">En direct</span><em id="wp-hall-count">${hallCount}</em></span>${hallAmbBtn}${hallRightBtn}</div></div>`;
    const hallMetaHtml = `<div class="wp-hall-vmeta${wp.playing && !wp.ytNeedTap ? ' is-playing' : ''}"${wp.url ? '' : ' hidden'}><span class="wp-now-eq" aria-hidden="true"><i></i><i></i><i></i></span><span class="wp-now-track"><span id="wp-hall-vtitle">${esc(stageTitle)}</span></span><span class="wp-lock-ico" title="Chiffré de bout en bout">${WP_ICO.lock}</span></div>`;

    const uploadBarHtml = `<div class="wp-up-wrap" id="wp-up-wrap"${wp.uploading ? '' : ' hidden'}><div class="wp-up-track"><div class="wp-up-bar" id="wp-prog-bar" style="width:${wp.uploadPct || 0}%"></div></div></div>`;

    const reactLayer = `<div class="wp-react-layer"></div>`;
    const hallFullBtn = wp.url && wp.kind !== 'audio'
      ? `<button type="button" class="wp-hall-fullbtn" data-fx="wp-land" aria-label="Plein écran">${WP_ICO.full}</button>`
      : '';

    const isEmbed = wp.kind === 'embed';
    const shieldHtml = wp.url && wp.kind !== 'audio' && !isEmbed
      ? `<div id="wp-shield" class="wp-shield${!wp.playing && !wp.ytNeedTap ? ' is-paused' : ''}${wp.ytNeedTap ? ' is-passthrough' : ''}"><div class="wp-top-mask" aria-hidden="true"></div><span class="wp-tap-hint">Touche une fois la vidéo pour lancer</span><button type="button" id="wp-center-play" class="wp-center-fab" data-fx="wp-toggle" aria-label="Lecture">${WP_ICO.play}</button></div>`
      : '';
    const emptyHistList = loadWpHistory();
    const emptyHistHtml = emptyHistList.length
      ? `<div class="wp-empty-hist"><div class="wp-q-hist-hd">Récents</div>${emptyHistList.slice(0, 3).map((it, idx) => `<button type="button" class="wp-eh-item" data-fx="wp-hist-play:${idx}">${it.thumb ? `<img src="${esc(it.thumb)}" alt="" loading="lazy">` : `<span class="wp-eh-fb">${it.kind === 'audio' ? '♪' : '▶'}</span>`}<span><b>${esc(it.title)}</b><small>${it.time >= 8 ? `Reprendre ${fmtWpTime(it.time)}` : esc(it.provider || (it.kind === 'audio' ? 'Audio' : 'Vidéo'))}</small></span></button>`).join('')}</div>`
      : '';

    const subInpHtml = `<input id="wp-sub-file" type="file" accept=".srt,.vtt,text/vtt,application/x-subrip" hidden>`;
    const stageHtml = wp.loadingRemote
      ? `<div class="wp-stage is-loading"><span class="wp-spinner"></span><span>Déchiffrement…</span></div>`
      : !wp.url
        ? `<div class="wp-empty">
            <input id="wp-file" type="file" accept="video/*,audio/*" hidden>
            <div class="wp-form">
              <input id="wp-inp" type="url" placeholder="YouTube, Vimeo, Twitch, Dailymotion, HLS…" autocomplete="off">
              <button type="button" class="wp-paste-btn" data-fx="wp-paste">Coller</button>
              <button type="button" class="wp-go-btn" data-fx="wp-load" aria-label="Lancer">${WP_ICO.arrowRight}</button>
            </div>
            <div class="wp-empty-acts">
              <button type="button" class="wp-empty-link" data-fx="wp-pick" title="Max 120 Mo · chiffré par morceaux">Importer une vidéo</button>
              <span class="wp-empty-dot" aria-hidden="true">·</span>
              <button type="button" class="wp-empty-link" data-fx="wp-sync-req">Synchroniser</button>
            </div>
            ${emptyHistHtml}
          </div>`
        : wp.kind === 'youtube'
          ? `<div class="wp-stage is-yt${isPortraitNow ? ' is-portrait' : ''}${!wp.playing ? ' is-paused' : ''}${wp.ytNeedTap ? ' is-passthrough' : ''}"${stageArStyle}><iframe id="wp-yt" src="${esc(wp.url)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>${shieldHtml}${hallFullBtn}${reactLayer}</div>`
          : isEmbed
            ? `<div class="wp-stage is-yt"${stageArStyle}><iframe id="wp-embed" src="${esc(wp.url)}" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>${hallFullBtn}${reactLayer}</div>`
            : wp.kind === 'audio'
              ? `<div class="wp-stage is-audio"><div class="wp-eq${wp.playing ? ' on' : ''}" id="wp-eq"><span></span><span></span><span></span><span></span><span></span></div><div class="wp-audio-name">${esc(stageTitle)}</div><audio id="wp-media" src="${esc(wp.url)}" preload="metadata"></audio>${reactLayer}</div>`
              : `<div class="wp-stage${isPortraitNow ? ' is-portrait' : ''}${!wp.playing ? ' is-paused' : ''}"${stageArStyle}><video id="wp-media"${wp.kind === 'hls' ? '' : ` src="${esc(wp.url)}"`} playsinline preload="metadata" crossorigin="anonymous"></video>${shieldHtml}${hallFullBtn}${reactLayer}</div>`;

    const maxSeek = wp.duration > 0 ? wp.duration : Math.max(100, wp.time || 0);
    const pctSeek = maxSeek > 0 ? Math.max(0, Math.min(100, (wp.time / maxSeek) * 100)) : 0;
    const seekHtml = wp.url
      ? `<div class="wp-seek-row"><input id="wp-seek" class="wp-seek" type="range" min="0" max="${Math.round(maxSeek * 10) / 10}" step="0.1" value="${Math.round((wp.time || 0) * 10) / 10}" style="--wp-pct:${pctSeek}%"><span class="wp-time" id="wp-time">${fmtWpTime(wp.time)}${wp.duration > 0 ? ` / ${fmtWpTime(wp.duration)}` : ''}</span></div>`
      : '';

    const extraReactsHtml = wp.hallMoreReacts
      ? `<div class="wp-reacts-extra">${['🥰', '🎉', '🤩', '😭'].map((em) => `<button type="button" data-fx="wp-react:${em}" aria-label="Envoyer ${em}">${em}</button>`).join('')}</div>`
      : '';

    const controlsHtml = wp.url
      ? `<div class="wp-deck">${seekHtml}<div class="wp-ctrls"><div class="wp-transport"><button type="button" class="wp-skip" data-fx="wp-back" aria-label="Reculer 10 secondes">${WP_ICO.rew}<span>10</span></button><button type="button" class="wp-play-fab" id="wp-playbtn" data-fx="wp-toggle" aria-label="${wp.playing ? 'Pause' : 'Lecture'}">${wp.playing ? WP_ICO.pause : WP_ICO.play}</button><button type="button" class="wp-skip" data-fx="wp-fwd" aria-label="Avancer 10 secondes"><span>10</span>${WP_ICO.fwd}</button></div><span class="wp-st${wp.playing ? ' is-playing' : ''}" id="wp-status">${esc(wp.uploading || (wp.playing ? 'En lecture' : 'En pause'))}</span><div class="wp-tools"><button type="button" class="wp-ibtn" id="wp-mutebtn" data-fx="wp-mute" aria-label="Son">${(wp.muted || wp.volume === 0) ? WP_ICO.mute : WP_ICO.vol}</button><button type="button" class="wp-ibtn" id="wp-rot-btn" data-fx="wp-land" title="Plein écran" aria-label="Plein écran">${wp.landscape ? WP_ICO.unrotate : WP_ICO.full}</button></div></div><div class="wp-reacts">${['❤️', '🔥', '😂', '👏', '😮'].map((em) => `<button type="button" data-fx="wp-react:${em}" aria-label="Envoyer ${em}">${em}</button>`).join('')}<button type="button" class="wp-react-extra-btn" data-fx="wp-react:🥰" aria-label="Envoyer 🥰">🥰</button><span class="wp-react-sep" aria-hidden="true"></span><button type="button" class="wp-react-plus" data-fx="wp-hall-more-reacts" aria-label="Plus de réactions">${WP_ICO.plus}</button></div>${extraReactsHtml}</div>`
      : '';

    const hallChatHtml = `<div class="wp-hall-body"><div class="wp-hall-chat"><button type="button" class="wp-hall-chat-hd" data-fx="wp-hall-chat-toggle" aria-expanded="${wp.hallChatOpen ? 'true' : 'false'}"><span class="wp-hall-chat-ico">${WP_ICO.chat}</span><b>Chat du salon</b><span class="wp-hall-msgcount" id="wp-hall-msgcount"></span><span class="wp-hall-chev">${WP_ICO.chevDown}</span></button><div class="wp-hall-msgs" id="wp-hall-msgs"></div></div><div class="wp-hall-compose"><button type="button" class="wp-hall-cbtn" data-fx="wp-hall-stickers" aria-label="Stickers">${WP_ICO.smile}</button><input id="wp-hall-inp" type="text" placeholder="Écrire un message…" maxlength="500" autocomplete="off"><button type="button" class="wp-hall-send" data-fx="wp-hall-send" aria-label="Envoyer">${WP_ICO.send}</button></div></div>`;

    box.innerHTML = `${hallHeaderHtml}${headerHtml}${uploadBarHtml}${hallMetaHtml}${subInpHtml}${stageHtml}${controlsHtml}${hallChatHtml}`;
    syncWpSettingsPop();
    applyMinPos(box);
    bindWpQueueDrag();
    bindWpMediaSessionHandlers();
    renderWpViewers();
    if (wp.hall) {
      renderWpHallChat();
      syncWpTitleMarquee();
    }
    observeWpAmbilightTargets();
    updateWpAmbilight({ drawNow: true });

    const embedEl = document.getElementById('wp-embed');
    if (embedEl) {
      const bindEmbed = () => { subscribeEmbedIframe(embedEl); applyWpVolumeAndRate(); };
      embedEl.onload = bindEmbed;
      setTimeout(bindEmbed, 450);
    }

    const media = document.getElementById('wp-media');
    if (media) {
      if (wp.kind === 'hls' && wp.url) attachWpHls(media, wp.url);
      if (wp.subUrl && (wp.kind === 'video' || wp.kind === 'hls')) applyWpSubtitles(media);
      const effVol = effectiveWpVolume();
      media.muted = Boolean(wp.muted || effVol === 0);
      media.volume = Math.max(0, Math.min(1, effVol / 100));
      media.playbackRate = wp.rate;
      media.onloadedmetadata = () => {
        wp.duration = Number.isFinite(media.duration) ? media.duration : 0;
        if (wp.time >= 1 && (media.currentTime || 0) < 1 && (wp.duration === 0 || wp.time < wp.duration - 2)) {
          try { media.currentTime = wp.time; } catch {}
        }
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
        sendWpSignal({ action: 'play', time: wp.time });
        renderWatchStatus();
        kickWpHud(true);
      };
      media.onpause = () => {
        updateWpAmbilight();
        saveWpHistory(true);
        if (isWpSuppressed()) return;
        wp.playing = false;
        wp.time = media.currentTime || 0;
        updateWpShieldState();
        sendWpSignal({ action: 'pause', time: wp.time });
        renderWatchStatus();
        kickWpHud(false);
      };
      media.onseeked = () => {
        updateWpAmbilight({ drawNow: true });
        if (isWpSuppressed() || Date.now() - wp.lastSyncAt < 350) return;
        wp.lastSyncAt = Date.now();
        wp.time = media.currentTime || 0;
        sendWpSignal({ action: 'seek', time: wp.time });
      };
      media.onended = () => {
        wp.playing = false;
        saveWpHistory(true);
        if (playNextFromQueue()) return;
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
        if (!canControlWp(true)) { wp.seeking = false; renderWatchStatus(); return; }
        const v = Number(seek.value) || 0;
        wp.seeking = false;
        wp.time = v;
        wp.ytPrevTime = v;
        wp.lastSyncAt = Date.now();
        suppressWp(700);
        if (media) { try { media.currentTime = v; } catch {} }
        else if (wp.kind === 'youtube') { postYtCmd(document.getElementById('wp-yt'), 'seekTo', [v, true]); }
        else if (wp.kind === 'embed') { postEmbedCmd(document.getElementById('wp-embed'), wp.provider === 'vimeo' ? 'setCurrentTime' : 'seek', v); }
        sendWpSignal({ action: 'seek', time: v });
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
          if (!canControlWp(true)) return;
          triggerWpSeekDelta(delta);
          showWpSeekRipple(side, delta > 0 ? '+10 s' : '−10 s');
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
          syncWpSettingsPop();
          kickWpHud(wp.playing);
          return;
        }
        // Toggle Play / Pause en 1 tap sans ouvrir YouTube
        triggerWpToggle();
        kickWpHud(wp.playing);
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


  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-fx]');
    if (!el) return;
    const raw = el.dataset.fx || '';
    const colon = raw.indexOf(':');
    const act = colon < 0 ? raw : raw.slice(0, colon);
    const arg = colon < 0 ? '' : raw.slice(colon + 1);
    if (act === 'wp-pick') {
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
      syncWpImmersive();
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
      syncWpImmersive();
      applyMinPos(b);
      syncWpSettingsPop();
      updateWpAmbilight();
      const rb = document.getElementById('wp-rot-btn');
      if (rb) rb.innerHTML = WP_ICO.full;
    } else if (act === 'wp-expand') {
      if (!wp.minimized || wpMinDragged) { wpMinDragged = false; return; }
      wp.minimized = false;
      const b = document.getElementById('duova-wp-box');
      b?.classList.remove('is-min');
      applyMinPos(b);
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
      syncWpImmersive();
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
    } else if (act === 'wp-settings-close') {
      wp.settingsOpen = false;
      syncWpSettingsPop();
    } else if (act === 'wp-menu-tab') {
      wp.menuTab = arg === 'queue' || arg === 'hist' ? arg : 'settings';
      wp.queueOpen = wp.menuTab === 'queue';
      wp.histOpen = wp.menuTab === 'hist';
      syncWpSettingsPop();
    } else if (act === 'wp-mute') {
      wp.muted = !wp.muted;
      if (!wp.muted && wp.volume === 0) wp.volume = 80;
      applyWpVolumeAndRate();
      renderWatchStatus();
    } else if (act === 'wp-setrate') {
      if (!canControlWp(true)) return;
      const nextR = Number(arg) || 1;
      wp.rate = nextR;
      applyWpVolumeAndRate();
      sendWpSignal({ action: 'rate', rate: nextR, time: wp.time });
      renderWatchStatus();
    } else if (act === 'wp-cc') {
      wp.cc = !wp.cc;
      try { localStorage.setItem('duova_wp_cc', wp.cc ? '1' : '0'); } catch {}
      syncYtCaptions(document.getElementById('wp-yt'));
      renderWatchStatus();
      toast(wp.cc ? 'Sous-titres activés (pour toi).' : 'Sous-titres désactivés (pour toi).');
    } else if (act === 'wp-sub-pick') {
      document.getElementById('wp-sub-file')?.click();
    } else if (act === 'wp-sub-toggle') {
      wp.subEnabled = !wp.subEnabled;
      const m = document.getElementById('wp-media');
      if (m?.textTracks?.length) { try { m.textTracks[0].mode = wp.subEnabled ? 'showing' : 'hidden'; } catch {} }
      syncWpSettingsPop();
      renderWatchStatus();
    } else if (act === 'wp-sub-clear') {
      clearWpSubtitles();
      syncWpSettingsPop();
      renderWatchStatus();
      toast('Sous-titres retirés.');
    } else if (act === 'wp-countdown') {
      wp.settingsOpen = false;
      syncWpSettingsPop();
      runWpCountdown(0, true);
    } else if (act === 'wp-host-toggle') {
      const me = ctx?.getMe?.() || '';
      if (!wp.hostPid) wp.hostPid = me;
      if (wp.hostPid !== me) return toast('Seul l’hôte peut modifier ce verrou.');
      wp.hostOnly = !wp.hostOnly;
      sendWpSignal({ action: 'host_state', hostPid: wp.hostPid, hostOnly: wp.hostOnly });
      syncWpSettingsPop();
      updateWpHeaderMeta();
      toast(wp.hostOnly ? 'Contrôle réservé à l’hôte.' : 'Contrôle partagé avec tout le salon.');
    } else if (act === 'wp-host-claim') {
      const me = ctx?.getMe?.() || '';
      if (!me) return;
      wp.hostPid = me;
      sendWpSignal({ action: 'host_state', hostPid: wp.hostPid, hostOnly: wp.hostOnly });
      syncWpSettingsPop();
      updateWpHeaderMeta();
      toast('Tu es maintenant l’hôte.');
    } else if (act === 'wp-rate') {
      if (!canControlWp(true)) return;
      const idx = WP_RATES.indexOf(wp.rate);
      wp.rate = WP_RATES[(idx + 1) % WP_RATES.length];
      applyWpVolumeAndRate();
      sendWpSignal({ action: 'rate', rate: wp.rate, time: wp.time });
      renderWatchStatus();
    } else if (act === 'wp-full') {
      const media = document.getElementById('wp-media');
      if (media?.requestFullscreen) media.requestFullscreen().catch(() => {});
      else if (media?.webkitEnterFullscreen) try { media.webkitEnterFullscreen(); } catch {}
    } else if (act === 'wp-close') {
      const closingRoom = getWpRoom();
      saveWpHistory(true);
      stopDetachedSse();
      destroyWpHls();
      clearWpSubtitles();
      stopWpCountdown();
      clearWpLocalMedia(true);
      stopWpTimers();
      try { screen.orientation?.unlock?.(); } catch {}
      wp.open = false; wp.room = ''; wp.detached = false; wp.minimized = false; wp.hall = false; wp.hallMoreReacts = false; wp.landscape = false; wp.settingsOpen = false; wp.histOpen = false; wp.url = ''; wp.rawUrl = ''; wp.provider = ''; wp.thumb = ''; wp.kind = ''; wp.title = ''; wp.embedId = ''; wp.loadingRemote = false; wp.uploading = ''; wp.uploadPct = 0; wp.playing = false; wp.duration = 0; wp.portrait = false; wp.aspect = 0; wp.time = 0; wp.ytPrevTime = 0; wp.pendingYtStart = 0; wp.pendingYtPlay = false; wp.ytStarted = false; wp.ytNeedTap = false; wp.ambColors = null; wp.ambImgId = ''; wp.ambPaletteId = ''; wp.ambTainted = false; wp.hostPid = ''; wp.hostOnly = false;
      wp.viewers.clear();
      if (closingRoom) sendWpSignal({ action: 'leave' }, closingRoom);
      syncWpImmersive();
      renderWatchOverlay();
    } else if (act === 'wp-change') {
      if (!canControlWp(true)) return;
      destroyWpHls();
      clearWpSubtitles();
      stopWpCountdown();
      clearWpLocalMedia(true);
      try { screen.orientation?.unlock?.(); } catch {}
      wp.landscape = false; wp.settingsOpen = false; wp.hallMoreReacts = false; wp.url = ''; wp.kind = ''; wp.title = ''; wp.embedId = ''; wp.loadingRemote = false; wp.uploading = ''; wp.uploadPct = 0; wp.playing = false; wp.duration = 0; wp.portrait = false; wp.aspect = 0; wp.time = 0; wp.ytPrevTime = 0; wp.pendingYtStart = 0; wp.pendingYtPlay = false; wp.ytStarted = false; wp.ytNeedTap = false; wp.ambColors = null; wp.ambImgId = ''; wp.ambPaletteId = ''; wp.ambTainted = false;
      renderWatchOverlay();
    } else if (act === 'wp-sync-req') {
      wp.settingsOpen = false;
      sendWpSignal({ action: 'sync_req' });
      toast('Synchronisation envoyée.');
      syncWpSettingsPop();
    } else if (act === 'wp-toggle') {
      triggerWpToggle();
    } else if (act === 'wp-back' || act === 'wp-fwd') {
      triggerWpSeekDelta(act === 'wp-fwd' ? 10 : -10);
    } else if (act === 'wp-amb') {
      const order = ['live', 'soft', 'off'];
      const next = order[(order.indexOf(wp.ambMode) + 1) % order.length];
      setWpAmbMode(next);
    } else if (act === 'wp-ambmode') {
      setWpAmbMode(arg);
    } else if (act === 'wp-pip') {
      toggleWpPip();
    } else if (act === 'wp-queue-toggle') {
      wp.menuTab = 'queue';
      wp.queueOpen = true;
      wp.histOpen = false;
      syncWpSettingsPop();
    } else if (act === 'wp-hist-toggle') {
      wp.menuTab = 'hist';
      wp.histOpen = true;
      wp.queueOpen = false;
      syncWpSettingsPop();
    } else if (act === 'wp-hist-play') {
      const it = loadWpHistory()[Number(arg)];
      if (it) loadWatchPartyUrl(it.rawUrl || it.url, it.title, true, it.time || 0, it.thumb || '');
    } else if (act === 'wp-queue-add') {
      const inp = document.getElementById('wp-q-inp');
      if (addToWpQueue(inp?.value || '')) { if (inp) inp.value = ''; }
    } else if (act === 'wp-queue-play') {
      playWpQueueItem(arg);
    } else if (act === 'wp-queue-up') {
      moveWpQueueItem(arg, -1);
    } else if (act === 'wp-queue-dn') {
      moveWpQueueItem(arg, 1);
    } else if (act === 'wp-queue-rm') {
      removeWpQueueItem(arg);
    } else if (act === 'wp-next') {
      playNextFromQueue(true);
    } else if (act === 'wp-loop') {
      const order = ['off', 'all', 'one'];
      wp.loopMode = order[(order.indexOf(wp.loopMode) + 1) % order.length];
      broadcastWpQueue();
      syncWpSettingsPop();
    } else if (act === 'wp-shuffle') {
      wp.shuffle = !wp.shuffle;
      broadcastWpQueue();
      syncWpSettingsPop();
    } else if (act === 'wp-react') {
      const myName = ctx?.getMyName?.() || '';
      spawnWpReaction(arg, true, myName);
      sendWpSignal({ action: 'react', em: arg, name: myName });
    }
  });

  // ── 2. Glisser-déposer libre de la bulle réduite ──
  let wpMinDrag = null;
  let wpMinDragged = false;
  document.addEventListener('pointerdown', (ev) => {
    if (!wp.open || !wp.minimized) return;
    const box = document.getElementById('duova-wp-box');
    if (!box || !box.contains(ev.target)) return;
    if (ev.target.closest('.wp-mini-play, [data-fx="wp-close"]')) return;
    const r = box.getBoundingClientRect();
    wpMinDrag = { id: ev.pointerId, sx: ev.clientX, sy: ev.clientY, ox: r.left, oy: r.top, box, moved: false };
    wpMinDragged = false;
  });
  document.addEventListener('pointermove', (ev) => {
    if (!wpMinDrag || ev.pointerId !== wpMinDrag.id) return;
    const dx = ev.clientX - wpMinDrag.sx;
    const dy = ev.clientY - wpMinDrag.sy;
    if (!wpMinDrag.moved && Math.hypot(dx, dy) < 6) return;
    wpMinDrag.moved = true;
    wpMinDragged = true;
    const c = clampMinPos(wpMinDrag.ox + dx, wpMinDrag.oy + dy, wpMinDrag.box);
    wpMinDrag.box.style.left = `${c.x}px`;
    wpMinDrag.box.style.top = `${c.y}px`;
    wpMinDrag.box.style.right = 'auto';
    wpMinDrag.box.style.bottom = 'auto';
    wpMinDrag.box.style.transform = 'none';
    wpMinDrag.box.classList.add('is-free-pos', 'is-dragging');
  });
  const endMinDrag = (ev) => {
    if (!wpMinDrag || (ev && ev.pointerId !== wpMinDrag.id)) return;
    const { box, moved } = wpMinDrag;
    wpMinDrag = null;
    box.classList.remove('is-dragging');
    if (moved) {
      const r = box.getBoundingClientRect();
      const vw = window.innerWidth || 390;
      let fx = r.left;
      if (fx < 20) fx = 8;
      else if (vw - (fx + r.width) < 20) fx = vw - r.width - 8;
      const snapped = clampMinPos(fx, r.top, box);
      saveMinPos(snapped);
      applyMinPos(box);
      setTimeout(() => { wpMinDragged = false; }, 120);
    }
  };
  document.addEventListener('pointerup', endMinDrag);
  document.addEventListener('pointercancel', endMinDrag);

  // Gestes tactiles Watch Party : glisser vers le bas pour réduire, gauche/droite pour ±10 s
  let wpTouch = null;
  document.addEventListener('touchstart', (ev) => {
    if (!wp.open || wp.minimized || ev.touches.length !== 1) return;
    const t = ev.touches[0];
    const target = ev.target;
    const box = document.getElementById('duova-wp-box');
    if (!box || !box.contains(target)) return;
    if (target.closest('input, textarea, select, button, a, .wp-pop, .wp-menu-drawer, .wp-hall-msgs, .wp-hall-compose')) return;
    const inHeader = Boolean(target.closest('.wp-hd, .wp-hall-hd'));
    const inStage = Boolean(wp.url && wp.kind !== 'audio' && !wp.ytNeedTap && target.closest('.wp-stage'));
    if (!inHeader && !inStage) return;
    wpTouch = { x: t.clientX, y: t.clientY, inHeader, inStage, box, locked: '' };
  }, { passive: true });
  document.addEventListener('touchmove', (ev) => {
    if (!wpTouch || ev.touches.length !== 1) return;
    const t = ev.touches[0];
    const dx = t.clientX - wpTouch.x;
    const dy = t.clientY - wpTouch.y;
    if (!wpTouch.locked) {
      if (wpTouch.inHeader && dy > 14 && Math.abs(dy) > Math.abs(dx) * 1.25) wpTouch.locked = 'down';
      else if (wpTouch.inStage && Math.abs(dx) > 18 && Math.abs(dx) > Math.abs(dy) * 1.4) wpTouch.locked = 'seek';
    }
    if (wpTouch.locked === 'down' && !wp.landscape) {
      const pull = Math.min(120, Math.max(0, dy));
      wpTouch.box.style.transform = wp.hall ? `translate3d(0,${pull}px,0)` : `translate3d(-50%,${pull}px,0)`;
      wpTouch.box.style.transition = 'none';
    }
  }, { passive: true });
  document.addEventListener('touchend', (ev) => {
    if (!wpTouch) return;
    const st = wpTouch;
    wpTouch = null;
    if (st.locked === 'down') {
      st.box.style.transition = '';
      st.box.style.transform = '';
      const t = ev.changedTouches[0];
      const dy = t ? (t.clientY - st.y) : 0;
      if (dy > 62) {
        if (wp.hall) {
          wp.hall = false; wp.landscape = false; wp.settingsOpen = false;
          st.box.classList.remove('is-hall', 'is-landscape', 'is-hud-hidden');
          syncWpSettingsPop();
          renderWpViewers();
          updateWpAmbilight({ drawNow: true });
          setTimeout(syncWpAmbilightRect, 180);
        } else {
          wp.minimized = true; wp.settingsOpen = false;
          st.box.classList.add('is-min');
          syncWpSettingsPop();
          updateWpAmbilight();
        }
      }
    } else if (st.locked === 'seek') {
      const t = ev.changedTouches[0];
      const dx = t ? (t.clientX - st.x) : 0;
      if (Math.abs(dx) > 64) {
        const delta = dx > 0 ? 10 : -10;
        const media = document.getElementById('wp-media');
        const nextT = Math.max(0, (media ? media.currentTime : wp.time) + delta);
        wp.time = nextT;
        wp.ytPrevTime = nextT;
        if (media) { try { media.currentTime = nextT; } catch {} }
        else postYtCmd(document.getElementById('wp-yt'), 'seekTo', [nextT, true]);
        suppressWp(650);
        wp.lastSyncAt = Date.now();
        sendWpSignal({ action: 'seek', time: nextT });
        showWpSeekRipple(delta > 0 ? 'right' : 'left', delta > 0 ? '+10 s' : '−10 s');
        renderWatchStatus();
        kickWpHud(wp.playing);
      }
    }
  }, { passive: true });
  document.addEventListener('touchcancel', () => {
    if (wpTouch) { wpTouch.box.style.transition = ''; wpTouch.box.style.transform = ''; wpTouch = null; }
  }, { passive: true });

  document.addEventListener('change', (e) => {
    const inp = e.target;
    if (inp?.id === 'wp-file' && inp.files?.[0]) {
      const f = inp.files[0];
      inp.value = '';
      uploadWatchPartyFile(f);
    } else if (inp?.id === 'wp-sub-file' && inp.files?.[0]) {
      const f = inp.files[0];
      inp.value = '';
      loadWpSubtitleFile(f);
    }
  });

  // Raccourcis clavier desktop : Espace/K lecture, ←/J −10s, →/L +10s, M muet, F plein écran
  document.addEventListener('keydown', (ev) => {
    if (!wp.open || !wp.url || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const tag = String(ev.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || ev.target?.isContentEditable) return;
    const k = ev.key.toLowerCase();
    if (k === ' ' || k === 'k') {
      ev.preventDefault();
      triggerWpToggle();
    } else if (k === 'arrowleft' || k === 'j') {
      ev.preventDefault();
      triggerWpSeekDelta(-10);
    } else if (k === 'arrowright' || k === 'l') {
      ev.preventDefault();
      triggerWpSeekDelta(10);
    } else if (k === 'm') {
      wp.muted = !wp.muted;
      if (!wp.muted && wp.volume === 0) wp.volume = 80;
      applyWpVolumeAndRate();
      renderWatchStatus();
    } else if (k === 'f') {
      document.getElementById('wp-rot-btn')?.click();
    }
  });

  // Audio ducking automatique (appels vocaux DUOVA + messages vocaux / autres médias)
  const setWpDuck = (source, active) => {
    if (!source) return;
    const prev = wp.duckSources.size > 0;
    if (active) wp.duckSources.add(source);
    else wp.duckSources.delete(source);
    const next = wp.duckSources.size > 0;
    if (prev !== next) {
      applyWpVolumeAndRate();
      if (wp.settingsOpen) syncWpSettingsPop();
    }
  };
  window.addEventListener('duova:audio-duck', (ev) => {
    setWpDuck(ev?.detail?.source || 'call', Boolean(ev?.detail?.active));
  });
  let duckMediaSeq = 0;
  const duckMediaIds = new WeakMap();
  const getDuckKey = (el) => {
    let id = duckMediaIds.get(el);
    if (!id) { id = `m_${++duckMediaSeq}`; duckMediaIds.set(el, id); }
    return id;
  };
  document.addEventListener('play', (ev) => {
    const el = ev.target;
    if (!(el instanceof HTMLMediaElement) || el.id === 'wp-media' || el.closest?.('#duova-wp-box')) return;
    setWpDuck(getDuckKey(el), true);
  }, true);
  const stopMediaDuck = (ev) => {
    const el = ev.target;
    if (!(el instanceof HTMLMediaElement) || el.id === 'wp-media' || el.closest?.('#duova-wp-box')) return;
    const id = duckMediaIds.get(el);
    if (id) setWpDuck(id, false);
  };
  document.addEventListener('pause', stopMediaDuck, true);
  document.addEventListener('ended', stopMediaDuck, true);
  document.addEventListener('keydown', (ev) => {
    if (!wp.open || !wp.settingsOpen) return;
    if (ev.key === 'Escape') {
      wp.settingsOpen = false;
      syncWpSettingsPop();
      document.querySelector('#duova-wp-box [data-fx="wp-settings"]')?.focus?.();
      return;
    }
    if ((ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') && ev.target?.closest?.('#duova-wp-menu [role="tab"]')) {
      const order = ['settings', 'queue', 'hist'];
      const cur = order.indexOf(wp.menuTab);
      const nextIdx = (cur + (ev.key === 'ArrowRight' ? 1 : -1) + order.length) % order.length;
      wp.menuTab = order[nextIdx];
      wp.queueOpen = wp.menuTab === 'queue';
      wp.histOpen = wp.menuTab === 'hist';
      syncWpSettingsPop();
      document.querySelectorAll('#duova-wp-menu [role="tab"]')[nextIdx]?.focus?.();
    }
  });

  window.__DUOVA_FX_MODS__ = window.__DUOVA_FX_MODS__ || {};
  window.__DUOVA_FX_MODS__.watch = {
    openWatchParty,
    applyWpMediaAction,
    isOpen: () => wp.open,
    getRoom: () => (wp.open ? wp.room : ''),
    onState() {
      if (!wp.open) return;
      const activeRoom = ctx?.getRoom?.() || '';
      const wasDetached = wp.detached;
      wp.detached = Boolean(wp.room && activeRoom !== wp.room);
      if (wasDetached && !wp.detached && activeRoom === wp.room) {
        stopDetachedSse();
        sendWpPing();
      } else if (wp.detached && wp.room) {
        startDetachedSse(wp.room);
      }
      renderWpViewers();
      if (wp.hall && activeRoom === wp.room) renderWpHallChat();
    },
    onRoomLeave() {
      if (!wp.open) return;
      saveWpHistory(true);
      // Garde la Watch Party ouverte et active en quittant la salle + flux SSE léger bidirectionnel
      wp.detached = true;
      if (wp.room) startDetachedSse(wp.room);
      if (wp.hall || wp.landscape) {
        wp.hall = false;
        wp.hallMoreReacts = false;
        wp.landscape = false;
        wp.settingsOpen = false;
        try { screen.orientation?.unlock?.(); } catch {}
        const b = document.getElementById('duova-wp-box');
        b?.classList.remove('is-hall', 'is-landscape', 'is-hud-hidden');
        syncWpImmersive();
        syncWpSettingsPop();
        updateWpAmbilight({ drawNow: true });
        setTimeout(syncWpAmbilightRect, 140);
      }
      syncWpImmersive();
      renderWpViewers(true);
    },
  };
})();
