// DUOVA — Module Appels vocaux P2P chiffrés (chargé à la demande)
(function () {
  'use strict';
  const H = window.__DUOVA_FX_HOST__;
  if (!H) return;
  const { esc, toast, sendSignal } = H;
  const getCtx = () => H.getCtx();
  const ctx = new Proxy({}, { get(_, k) { return getCtx()?.[k]; } });

  // ═══════════════════════════════════════════════════════════
  // 5. APPEL VOCAL P2P CHIFFRÉ (WebRTC DTLS-SRTP + E2EE SIGNAL)
  // ═══════════════════════════════════════════════════════════
  const DEFAULT_ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];
  const OUTGOING_TIMEOUT_MS = 45000;
  const DISCONNECT_GRACE_MS = 5000;
  const RING_INTERVAL_MS = 2400;
  const MAX_PENDING_ICE = 64;
  // Tiny valid silent WAV (44 bytes + 1 sample) to unlock iOS Safari audio inside tap gesture
  const SILENT_WAV_URI = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

  const ICO = {
    lock: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    phone: '<svg viewBox="0 0 24 24" width="25" height="25" fill="currentColor" aria-hidden="true"><path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.01-.24 11.36 11.36 0 0 0 3.57.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1 11.36 11.36 0 0 0 .57 3.57 1 1 0 0 1-.25 1.02l-2.2 2.2z"/></svg>',
    hangup: '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.996.996 0 0 1 0-1.41C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.1-.7-.28a11.27 11.27 0 0 0-2.67-1.85.996.996 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"/></svg>',
    hangupSm: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.996.996 0 0 1 0-1.41C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.1-.7-.28a11.27 11.27 0 0 0-2.67-1.85.996.996 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"/></svg>',
    mic: '<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8"/></svg>',
    micOff: '<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 2 20 20"/><path d="M18.89 13.23A7.12 7.12 0 0 0 19 10M5 10a7 7 0 0 0 12 5M15 9.34V5a3 3 0 0 0-5.68-1.33M9 9v1a3 3 0 0 0 5.12 2.12M12 17v5M8 22h8"/></svg>',
    micSm: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5"/></svg>',
    micOffSm: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 2 20 20"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33M5 10a7 7 0 0 0 12 5M12 17v5"/></svg>',
    vol: '<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    volOff: '<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="m22 9-6 6M16 9l6 6"/></svg>',
    bellOff: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 2 20 20"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14M18 8a6 6 0 0 0-9.33-5"/></svg>',
    chevronDown: '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
    soundOn: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>',
  };

  const call = {
    state: 'idle', // idle | calling | incoming | active
    callId: '',
    pc: null,
    localStream: null,
    remoteAudio: null,
    remoteStream: null,
    peerId: '',
    peerName: '',
    peerImg: '',
    peerColor: '#5e8dff',
    muted: false,
    deafened: false,
    ringMuted: false,
    minimized: false,
    connected: false,
    reconnecting: false,
    peerOffline: false,
    hasTurn: false,
    audioBlocked: false,
    iceRestarted: false,
    startedAt: 0,
    timer: 0,
    ringTimer: 0,
    ringCtx: null,
    missTimer: 0,
    disconnectTimer: 0,
    statsTimer: 0,
    prevAudioEnergy: 0,
    prevEnergyTs: 0,
    smoothLevel: 0,
    pendingOffer: null,
    pendingIce: [],
    prevAudioSessionType: null,
    savedMetaThemes: null,
  };

  let rtcCache = { at: 0, iceServers: null, hasTurn: false };

  async function loadIceServers() {
    if (Array.isArray(window.DUOVA_ICE_SERVERS) && window.DUOVA_ICE_SERVERS.length) {
      const hasTurn = window.DUOVA_ICE_SERVERS.some((s) => {
        const u = Array.isArray(s?.urls) ? s.urls : [s?.urls || ''];
        return u.some((x) => /^turns?:/i.test(String(x)));
      });
      call.hasTurn = hasTurn;
      return window.DUOVA_ICE_SERVERS;
    }
    const now = Date.now();
    if (rtcCache.iceServers && now - rtcCache.at < 10 * 60 * 1000) {
      call.hasTurn = rtcCache.hasTurn;
      return rtcCache.iceServers;
    }
    try {
      const ctrl = new AbortController();
      const tmo = setTimeout(() => ctrl.abort(), 1800);
      const r = await fetch('/api/rtc-config', { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(tmo);
      if (r.ok) {
        const d = await r.json();
        if (Array.isArray(d?.iceServers) && d.iceServers.length) {
          rtcCache = { at: now, iceServers: d.iceServers, hasTurn: Boolean(d.hasTurn) };
          call.hasTurn = rtcCache.hasTurn;
          return rtcCache.iceServers;
        }
      }
    } catch {}
    call.hasTurn = false;
    return DEFAULT_ICE_SERVERS;
  }

  function genCallId() {
    try {
      const a = new Uint8Array(6);
      crypto.getRandomValues(a);
      return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      return String(Date.now()) + Math.random().toString(36).slice(2, 7);
    }
  }

  function safeAccent(hex) {
    return typeof hex === 'string' && /^#[0-9a-f]{3,8}$/i.test(hex.trim()) ? hex.trim() : '#5e8dff';
  }

  function safeImgSrc(src) {
    if (typeof src !== 'string' || !src) return '';
    if (/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(src)) return src;
    if (/^https?:\/\//i.test(src) || (src.startsWith('/') && !src.startsWith('//'))) return src;
    return '';
  }

  function initials(name) {
    const clean = String(name || 'D').trim();
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return clean.slice(0, 2).toUpperCase() || 'D';
  }

  function lookupPeerInfo(peerId, fallbackName) {
    let name = fallbackName || 'Ton duo';
    let img = '';
    let color = '#5e8dff';
    try {
      const members = ctx?.getWatchMembers?.() || [];
      const found = members.find((m) => m && m.id === peerId);
      if (found) {
        if (found.name) name = found.name;
        img = safeImgSrc(found.img || '');
        color = safeAccent(found.color || color);
      }
    } catch {}
    return { name, img, color };
  }

  function fmtDur(startedAt) {
    if (!startedAt) return '00:00';
    const s = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  function setDarkThemeColor(enable) {
    const metas = Array.from(document.querySelectorAll('meta[name="theme-color"]'));
    if (enable) {
      if (!call.savedMetaThemes) {
        call.savedMetaThemes = metas.map((m) => ({
          el: m,
          content: m.getAttribute('content'),
          media: m.getAttribute('media'),
        }));
      }
      metas.forEach((m) => m.setAttribute('content', '#090b10'));
    } else if (call.savedMetaThemes) {
      call.savedMetaThemes.forEach(({ el, content, media }) => {
        if (content != null) el.setAttribute('content', content);
        if (media != null) el.setAttribute('media', media);
      });
      call.savedMetaThemes = null;
    }
  }

  function setVoiceAudioSession(enable) {
    try {
      const session = navigator.audioSession;
      if (!session) return;
      if (enable) {
        if (call.prevAudioSessionType === null) call.prevAudioSessionType = session.type || 'auto';
        session.type = 'play-and-record';
      } else if (call.prevAudioSessionType !== null) {
        session.type = call.prevAudioSessionType;
        call.prevAudioSessionType = null;
      }
    } catch {}
  }

  // Create & unlock remote <audio> synchronously inside user tap (critical for iOS Safari)
  function ensureRemoteAudio() {
    if (!call.remoteAudio) {
      const a = document.createElement('audio');
      a.autoplay = true;
      a.playsInline = true;
      a.setAttribute('playsinline', '');
      a.setAttribute('webkit-playsinline', '');
      a.volume = 1;
      a.muted = call.deafened;
      a.style.position = 'fixed';
      a.style.width = '1px';
      a.style.height = '1px';
      a.style.opacity = '0';
      a.style.pointerEvents = 'none';
      document.body.appendChild(a);
      call.remoteAudio = a;
    }
    return call.remoteAudio;
  }

  function unlockRemoteAudioGesture() {
    const a = ensureRemoteAudio();
    try {
      a.muted = false;
      a.volume = 1;
      if (!a.srcObject) {
        a.src = SILENT_WAV_URI;
        const p = a.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            if (!a.srcObject) {
              try { a.pause(); a.removeAttribute('src'); } catch {}
            }
          }).catch(() => {});
        }
      } else {
        a.muted = call.deafened;
        const p = a.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            if (call.audioBlocked) { call.audioBlocked = false; renderCallOverlay(); }
          }).catch(() => {});
        }
      }
    } catch {}
  }

  function playRemoteAudio() {
    const a = call.remoteAudio;
    if (!a) return;
    a.muted = call.deafened;
    a.volume = 1;
    try {
      const p = a.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (call.audioBlocked) {
            call.audioBlocked = false;
            renderCallOverlay();
          }
        }).catch(() => {
          if (call.state !== 'idle' && !call.deafened && !call.audioBlocked) {
            call.audioBlocked = true;
            renderCallOverlay();
          }
        });
      }
    } catch {
      if (call.state !== 'idle' && !call.deafened && !call.audioBlocked) {
        call.audioBlocked = true;
        renderCallOverlay();
      }
    }
  }

  async function sendCallSignal(payload, retries = 0, opts = null) {
    const full = call.callId ? { ...payload, callId: call.callId } : payload;
    for (let i = 0; i <= retries; i++) {
      if (typeof H.sendCallSignal === 'function') {
        const res = await H.sendCallSignal(full, opts);
        if (res?.ok) return res;
      } else {
        const ok = await sendSignal('call', full);
        if (ok) return { ok: true, delivered: 1, httpOk: true, cloudOk: false };
      }
      if (i < retries) await new Promise((r) => setTimeout(r, 350 * (i + 1)));
    }
    return { ok: false, delivered: 0, httpOk: false, cloudOk: false };
  }

  function stopRingTone() {
    if (call.ringTimer) {
      clearInterval(call.ringTimer);
      call.ringTimer = 0;
    }
    if (call.ringCtx) {
      try { call.ringCtx.close?.(); } catch {}
      call.ringCtx = null;
    }
    try { navigator.vibrate?.(0); } catch {}
  }

  function playRingTone() {
    stopRingTone();
    if (call.ringMuted) return;
    const chime = () => {
      if (call.ringMuted || call.state !== 'incoming') return;
      try { navigator.vibrate?.([240, 140, 240]); } catch {}
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        if (call.ringCtx) {
          try { call.ringCtx.close?.(); } catch {}
          call.ringCtx = null;
        }
        const ac = new AC();
        call.ringCtx = ac;
        const now = ac.currentTime;
        const notes = [
          { f: 523.25, t: 0, d: 0.42 },
          { f: 659.25, t: 0.14, d: 0.48 },
          { f: 783.99, t: 0.28, d: 0.56 },
        ];
        notes.forEach(({ f, t, d }) => {
          const osc = ac.createOscillator();
          const gain = ac.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, now + t);
          gain.gain.setValueAtTime(0.0001, now + t);
          gain.gain.linearRampToValueAtTime(0.04, now + t + 0.035);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + t + d);
          osc.connect(gain);
          gain.connect(ac.destination);
          osc.start(now + t);
          osc.stop(now + t + d + 0.04);
        });
        setTimeout(() => {
          if (call.ringCtx === ac) {
            try { ac.close?.(); } catch {}
            call.ringCtx = null;
          }
        }, 1200);
      } catch {}
    };
    chime();
    call.ringTimer = setInterval(chime, RING_INTERVAL_MS);
  }

  // Use RTCPeerConnection.getStats() instead of AudioContext.createMediaStreamSource(remoteStream)
  // because creating a separate AudioContext on remote WebRTC streams can mute/break audio on iOS Safari.
  function stopStatsMeter() {
    if (call.statsTimer) {
      clearInterval(call.statsTimer);
      call.statsTimer = 0;
    }
    call.prevAudioEnergy = 0;
    call.prevEnergyTs = 0;
    call.smoothLevel = 0;
  }

  function applyLevelToDom(level) {
    const ring = document.getElementById('dv-call-level');
    if (ring) {
      const l = call.deafened ? 0 : level;
      ring.style.transform = `scale(${(1 + l * 0.22).toFixed(3)})`;
      ring.style.opacity = (0.12 + l * 0.45).toFixed(3);
    }
    const bars = document.querySelectorAll('#dv-call-wave i');
    if (bars.length) {
      const weights = [0.58, 0.88, 1.0, 0.84, 0.56];
      const now = performance.now() / 170;
      bars.forEach((b, idx) => {
        if (call.deafened || level < 0.03) {
          b.style.transform = 'scaleY(0.18)';
          return;
        }
        const wave = 0.72 + 0.28 * Math.sin(now + idx * 1.15);
        const v = Math.max(0.2, Math.min(1, level * weights[idx] * wave * 1.4));
        b.style.transform = `scaleY(${v.toFixed(3)})`;
      });
    }
  }

  function startStatsMeter(pc) {
    stopStatsMeter();
    if (!pc || call.minimized || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    call.statsTimer = setInterval(async () => {
      if (call.pc !== pc || call.state !== 'active' || call.minimized) {
        stopStatsMeter();
        return;
      }
      try {
        const stats = await pc.getStats();
        let raw = 0;
        let ts = 0;
        stats.forEach((report) => {
          if (report.type === 'inbound-rtp' && (report.kind === 'audio' || report.mediaType === 'audio')) {
            if (typeof report.audioLevel === 'number') {
              raw = Math.max(raw, Math.min(1, report.audioLevel * 2.2));
            } else if (typeof report.totalAudioEnergy === 'number') {
              ts = report.timestamp || Date.now();
              if (call.prevEnergyTs > 0 && ts > call.prevEnergyTs) {
                const dt = (ts - call.prevEnergyTs) / 1000;
                const de = Math.max(0, report.totalAudioEnergy - call.prevAudioEnergy);
                if (dt > 0) raw = Math.max(raw, Math.min(1, Math.sqrt(de / dt) * 2.6));
              }
              call.prevAudioEnergy = report.totalAudioEnergy;
              call.prevEnergyTs = ts;
            }
          }
        });
        call.smoothLevel = call.smoothLevel * 0.55 + raw * 0.45;
        applyLevelToDom(call.smoothLevel);
      } catch {}
    }, 180);
  }

  function clearMissTimer() {
    if (call.missTimer) { clearTimeout(call.missTimer); call.missTimer = 0; }
  }

  function clearDisconnectTimer() {
    if (call.disconnectTimer) { clearTimeout(call.disconnectTimer); call.disconnectTimer = 0; }
  }

  function cleanupCall() {
    stopRingTone();
    stopStatsMeter();
    clearMissTimer();
    clearDisconnectTimer();
    if (call.timer) { clearInterval(call.timer); call.timer = 0; }
    try {
      if (call.pc) {
        call.pc.onicecandidate = null;
        call.pc.ontrack = null;
        call.pc.onconnectionstatechange = null;
        call.pc.oniceconnectionstatechange = null;
        call.pc.close();
      }
    } catch {}
    call.pc = null;
    if (call.localStream) {
      call.localStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      call.localStream = null;
    }
    if (call.remoteAudio) {
      try { call.remoteAudio.pause(); call.remoteAudio.srcObject = null; call.remoteAudio.removeAttribute('src'); } catch {}
      call.remoteAudio.remove();
      call.remoteAudio = null;
    }
    call.remoteStream = null;
    call.state = 'idle';
    call.callId = '';
    call.muted = false;
    call.deafened = false;
    call.ringMuted = false;
    call.minimized = false;
    call.connected = false;
    call.reconnecting = false;
    call.peerOffline = false;
    call.audioBlocked = false;
    call.iceRestarted = false;
    call.startedAt = 0;
    call.pendingOffer = null;
    call.pendingIce = [];
    call.peerId = '';
    call.peerName = '';
    call.peerImg = '';
    call.peerColor = '#5e8dff';
    setVoiceAudioSession(false);
    setDarkThemeColor(false);
    renderCallOverlay();
  }

  function startDurTimer() {
    if (call.timer) return;
    call.timer = setInterval(() => {
      const txt = fmtDur(call.startedAt);
      const el = document.getElementById('call-dur');
      if (el && call.startedAt) el.textContent = txt;
    }, 1000);
  }

  function markConnected(pc) {
    if (call.pc !== pc || call.state === 'idle') return;
    clearMissTimer();
    clearDisconnectTimer();
    const changed = !call.connected || call.reconnecting || call.state !== 'active';
    call.connected = true;
    call.reconnecting = false;
    call.peerOffline = false;
    call.iceRestarted = false;
    if (!call.startedAt) call.startedAt = Date.now();
    call.state = 'active';
    stopRingTone();
    startDurTimer();
    if (call.remoteAudio && call.remoteAudio.srcObject && call.remoteAudio.paused && !call.deafened) {
      playRemoteAudio();
    }
    if (!call.minimized && !call.statsTimer) startStatsMeter(pc);
    if (changed) renderCallOverlay();
  }

  async function tryIceRestart(pc) {
    if (call.pc !== pc || call.state === 'idle' || call.iceRestarted) return false;
    call.iceRestarted = true;
    call.reconnecting = true;
    renderCallOverlay();
    try {
      if (typeof pc.restartIce === 'function') pc.restartIce();
      const offer = await pc.createOffer({ iceRestart: true });
      await pc.setLocalDescription(offer);
      await sendCallSignal({ type: 'offer', sdp: offer.sdp, restart: true, to: call.peerId }, 1);
      return true;
    } catch {
      return false;
    }
  }

  function handlePeerStateUpdate(pc) {
    if (call.pc !== pc || call.state === 'idle') return;
    const cs = pc.connectionState || '';
    const is = pc.iceConnectionState || '';
    if (cs === 'connected' || is === 'connected' || is === 'completed') {
      markConnected(pc);
      return;
    }
    if (cs === 'closed' || is === 'closed') {
      toast('Appel terminé.');
      cleanupCall();
      return;
    }
    if (cs === 'failed' || is === 'failed') {
      const failMsg = call.hasTurn
        ? 'Connexion audio impossible · Vérifie ton réseau.'
        : 'Réseau trop strict (4G/Wi-Fi).';
      if (!call.iceRestarted) {
        tryIceRestart(pc).then((ok) => {
          if (!ok && call.pc === pc && call.state !== 'idle') {
            toast(failMsg);
            cleanupCall();
          }
        });
        clearDisconnectTimer();
        call.disconnectTimer = setTimeout(() => {
          if (call.pc === pc && !['connected', 'completed'].includes(pc.iceConnectionState) && pc.connectionState !== 'connected') {
            toast(failMsg);
            cleanupCall();
          }
        }, 7000);
      } else {
        toast(failMsg);
        cleanupCall();
      }
      return;
    }
    if (cs === 'disconnected' || is === 'disconnected') {
      if (!call.reconnecting) {
        call.reconnecting = true;
        renderCallOverlay();
      }
      if (!call.disconnectTimer) {
        call.disconnectTimer = setTimeout(() => {
          if (call.pc === pc && call.state !== 'idle' && (pc.connectionState === 'disconnected' || pc.iceConnectionState === 'disconnected')) {
            tryIceRestart(pc);
            call.disconnectTimer = setTimeout(() => {
              if (call.pc === pc && call.state !== 'idle' && pc.connectionState !== 'connected' && !['connected', 'completed'].includes(pc.iceConnectionState)) {
                toast('Connexion perdue, appel terminé.');
                cleanupCall();
              }
            }, 4500);
          }
        }, DISCONNECT_GRACE_MS);
      }
    }
  }

  async function flushPendingIce(pc) {
    if (!pc || !pc.remoteDescription || !call.pendingIce.length) return;
    const queued = call.pendingIce.splice(0, call.pendingIce.length);
    for (const cand of queued) {
      try { await pc.addIceCandidate(cand); } catch {}
    }
  }

  async function acquireMicStream() {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    } catch (e) {
      if (e?.name === 'OverconstrainedError' || e?.name === 'TypeError') {
        return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      }
      throw e;
    }
  }

  async function ensureCallPc(peerId) {
    const iceServers = await loadIceServers();
    const pc = new RTCPeerConnection({
      iceServers,
      iceCandidatePoolSize: 2,
    });
    call.pc = pc;
    pc.onicecandidate = (e) => {
      if (e.candidate && call.pc === pc) {
        sendCallSignal({ type: 'ice', candidate: e.candidate.toJSON(), to: peerId }, 0);
      }
    };
    pc.ontrack = (e) => {
      if (call.pc !== pc) return;
      const stream = (e.streams && e.streams[0]) || new MediaStream([e.track]);
      call.remoteStream = stream;
      const a = ensureRemoteAudio();
      if (a.getAttribute('src')) a.removeAttribute('src');
      if (a.srcObject !== stream) a.srcObject = stream;
      playRemoteAudio();
      if (e.track && typeof e.track.addEventListener === 'function') {
        e.track.addEventListener('unmute', () => {
          if (call.pc === pc && !call.deafened) playRemoteAudio();
        });
      }
      if (!call.minimized) startStatsMeter(pc);
    };
    pc.onconnectionstatechange = () => handlePeerStateUpdate(pc);
    pc.oniceconnectionstatechange = () => handlePeerStateUpdate(pc);

    const stream = await acquireMicStream();
    if (call.pc !== pc) {
      stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      throw new Error('cancelled');
    }
    call.localStream = stream;
    stream.getAudioTracks().forEach((tr) => {
      tr.enabled = !call.muted;
      pc.addTrack(tr, stream);
    });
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
    if (!other?.id) return toast('En attente de ton duo pour appeler.');
    const info = lookupPeerInfo(other.id, other.name || 'Ton duo');
    call.callId = genCallId();
    call.peerId = other.id;
    call.peerName = info.name;
    call.peerImg = info.img;
    call.peerColor = info.color;
    call.state = 'calling';
    call.minimized = false;
    call.connected = false;
    call.reconnecting = false;
    call.peerOffline = false;
    call.audioBlocked = false;
    call.iceRestarted = false;
    call.pendingIce = [];
    // Unlock audio element & audio session synchronously inside the tap gesture
    setVoiceAudioSession(true);
    unlockRemoteAudioGesture();
    renderCallOverlay();
    clearMissTimer();
    call.missTimer = setTimeout(() => {
      if (call.state === 'calling') {
        sendCallSignal({ type: 'hangup', to: call.peerId }, 0);
        toast('Pas de réponse.');
        cleanupCall();
      }
    }, OUTGOING_TIMEOUT_MS);
    try {
      const pc = await ensureCallPc(call.peerId);
      const offer = await pc.createOffer({ offerToReceiveAudio: true });
      await pc.setLocalDescription(offer);
      const res = await sendCallSignal(
        { type: 'offer', sdp: offer.sdp, to: call.peerId, callerName: ctx?.getMyName?.() || '' },
        1,
        { notify: 'call' }
      );
      if (!res?.ok && call.pc === pc) {
        toast('Impossible d’envoyer l’appel.');
        cleanupCall();
        return;
      }
      if (call.state === 'calling' && res?.httpOk && res.delivered === 0) {
        call.peerOffline = true;
        renderCallOverlay();
      }
    } catch (e) {
      if (e?.message !== 'cancelled') {
        toast(e?.name === 'NotAllowedError' ? 'Autorise le micro pour appeler.' : 'Impossible de démarrer l’appel.');
        cleanupCall();
      }
    }
  }

  async function acceptCall() {
    if (call.state !== 'incoming' || !call.pendingOffer) return;
    stopRingTone();
    call.state = 'active';
    call.minimized = false;
    call.audioBlocked = false;
    // Unlock audio element & audio session synchronously inside the tap gesture
    setVoiceAudioSession(true);
    unlockRemoteAudioGesture();
    renderCallOverlay();
    try {
      const offerSdp = call.pendingOffer.sdp;
      const pc = await ensureCallPc(call.peerId);
      await pc.setRemoteDescription({ type: 'offer', sdp: offerSdp });
      await flushPendingIce(pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      const res = await sendCallSignal({ type: 'answer', sdp: answer.sdp, to: call.peerId }, 1);
      if (!res?.ok && call.pc === pc) {
        toast('Impossible de répondre à l’appel.');
        cleanupCall();
      }
    } catch (e) {
      if (e?.message !== 'cancelled') {
        toast(e?.name === 'NotAllowedError' ? 'Autorise le micro pour répondre.' : 'Impossible de répondre à l’appel.');
        cleanupCall();
      }
    }
  }

  function declineCall() {
    if (call.peerId) sendCallSignal({ type: 'hangup', to: call.peerId }, 1);
    cleanupCall();
  }

  function toggleMuteCall() {
    if (!call.localStream) return;
    call.muted = !call.muted;
    call.localStream.getAudioTracks().forEach((t) => { t.enabled = !call.muted; });
    renderCallOverlay();
  }

  function toggleDeafenCall() {
    call.deafened = !call.deafened;
    if (call.remoteAudio) {
      call.remoteAudio.muted = call.deafened;
      if (!call.deafened && call.remoteAudio.srcObject) playRemoteAudio();
    }
    if (call.deafened) call.audioBlocked = false;
    renderCallOverlay();
  }

  function unblockRemoteAudio() {
    call.deafened = false;
    call.audioBlocked = false;
    ensureRemoteAudio();
    playRemoteAudio();
    renderCallOverlay();
  }

  function toggleRingMute() {
    call.ringMuted = !call.ringMuted;
    if (call.ringMuted) stopRingTone();
    else if (call.state === 'incoming') playRingTone();
    renderCallOverlay();
  }

  function setMinimized(val) {
    if (call.state === 'idle' || call.state === 'incoming') return;
    call.minimized = Boolean(val);
    if (call.minimized) stopStatsMeter();
    else if (call.pc && call.connected) startStatsMeter(call.pc);
    renderCallOverlay();
  }

  async function handleCallSignal(msg, fromPid) {
    const me = ctx?.getMe?.();
    if (!msg || fromPid === me) return;
    if (msg.to && msg.to !== me) return;

    if (msg.type === 'offer') {
      // Handle ICE restart renegotiation offer on active call
      if (msg.restart && call.state === 'active' && call.pc && fromPid === call.peerId) {
        try {
          await call.pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
          await flushPendingIce(call.pc);
          const answer = await call.pc.createAnswer();
          await call.pc.setLocalDescription(answer);
          await sendCallSignal({ type: 'answer', sdp: answer.sdp, to: fromPid }, 1);
        } catch {}
        return;
      }
      // Ignore duplicate offer for the same incoming callId
      if (call.state === 'incoming' && msg.callId && call.callId && msg.callId === call.callId) {
        return;
      }
      if (call.state !== 'idle') {
        sendSignal('call', { type: 'busy', to: fromPid, callId: msg.callId || '' });
        return;
      }
      const g = ctx?.getState?.();
      const sender = g?.players?.find((p) => p.id === fromPid);
      const info = lookupPeerInfo(fromPid, sender?.name || msg.callerName || 'Ton duo');
      call.state = 'incoming';
      call.callId = msg.callId || genCallId();
      call.peerId = fromPid;
      call.peerName = info.name;
      call.peerImg = info.img;
      call.peerColor = info.color;
      call.ringMuted = false;
      call.minimized = false;
      call.connected = false;
      call.reconnecting = false;
      call.audioBlocked = false;
      call.iceRestarted = false;
      call.pendingIce = [];
      call.pendingOffer = { sdp: msg.sdp };
      playRingTone();
      renderCallOverlay();
    } else if (msg.type === 'answer' && call.pc && (call.state === 'calling' || call.state === 'active')) {
      if (msg.callId && call.callId && msg.callId !== call.callId) return;
      clearMissTimer();
      try {
        await call.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
        await flushPendingIce(call.pc);
        if (call.state === 'calling') {
          call.state = 'active';
          renderCallOverlay();
        }
      } catch {}
    } else if (msg.type === 'ice' && msg.candidate) {
      if (call.state === 'idle') return;
      if (msg.callId && call.callId && msg.callId !== call.callId) return;
      if (call.pc && call.pc.remoteDescription) {
        try { await call.pc.addIceCandidate(msg.candidate); } catch {}
      } else if (call.pendingIce.length < MAX_PENDING_ICE) {
        call.pendingIce.push(msg.candidate);
      }
    } else if (msg.type === 'hangup' || msg.type === 'busy') {
      if (msg.callId && call.callId && msg.callId !== call.callId) return;
      if (msg.type === 'busy') toast('Ligne occupée.');
      else if (call.state !== 'idle') toast('Appel terminé.');
      cleanupCall();
    }
  }

  function avatarHtml(cls) {
    if (call.peerImg) {
      return `<div class="${cls}" style="--call-accent:${esc(call.peerColor)}"><img src="${esc(call.peerImg)}" alt="${esc(call.peerName)}" referrerpolicy="no-referrer"></div>`;
    }
    return `<div class="${cls} is-ini" style="--call-accent:${esc(call.peerColor)}"><span>${esc(initials(call.peerName))}</span></div>`;
  }

  let lastCallDuck = false;
  function renderCallOverlay() {
    const shouldDuck = call.state !== 'idle';
    if (shouldDuck !== lastCallDuck) {
      lastCallDuck = shouldDuck;
      try {
        window.dispatchEvent(new CustomEvent('duova:audio-duck', { detail: { source: 'call', active: shouldDuck } }));
      } catch {}
    }

    let ov = document.getElementById('duova-call-ov');
    if (call.state === 'idle') {
      document.documentElement.classList.remove('has-call-fullscreen');
      setDarkThemeColor(false);
      ov?.remove();
      return;
    }

    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'duova-call-ov';
      document.body.appendChild(ov);
    }

    const durStr = fmtDur(call.startedAt);
    const accent = safeAccent(call.peerColor);
    ov.style.setProperty('--call-accent', accent);

    // ── Mode réduit (barre flottante discrète) ──
    if (call.minimized && call.state !== 'incoming') {
      document.documentElement.classList.remove('has-call-fullscreen');
      setDarkThemeColor(false);
      ov.className = 'call-mini-wrap';
      ov.innerHTML = `
        <div class="call-mini" role="region" aria-label="Appel en cours">
          <button type="button" class="call-mini-main" data-fx="call-expand" aria-label="Agrandir l’appel">
            ${avatarHtml('call-mini-av')}
            <span class="call-mini-txt">
              <b>${esc(call.peerName || 'Ton duo')}</b>
              <span class="call-mini-sub${call.reconnecting ? ' is-warn' : ''}">${call.reconnecting ? 'Reconnexion…' : call.connected ? `<span id="call-dur">${durStr}</span>` : (call.state === 'calling' ? 'Appel…' : 'Connexion…')}${call.muted ? ' · Micro coupé' : ''}</span>
            </span>
          </button>
          <div class="call-mini-acts">
            <button type="button" class="call-mini-btn${call.muted ? ' is-on' : ''}" data-fx="call-mute" aria-label="${call.muted ? 'Réactiver le micro' : 'Couper le micro'}" aria-pressed="${call.muted}">${call.muted ? ICO.micOffSm : ICO.micSm}</button>
            <button type="button" class="call-mini-btn is-end" data-fx="call-hangup" aria-label="Raccrocher">${ICO.hangupSm}</button>
          </div>
        </div>
      `;
      return;
    }

    // ── Mode plein écran (iOS FaceTime / Liquid Glass épuré) ──
    document.documentElement.classList.add('has-call-fullscreen');
    setDarkThemeColor(true);
    const isIncoming = call.state === 'incoming';
    const isCalling = call.state === 'calling';
    ov.className = `call-fs${isIncoming ? ' is-incoming' : ''}${call.connected ? ' is-connected' : ''}${call.peerImg ? ' has-photo' : ''}`;

    const statusLine = isIncoming
      ? (call.ringMuted ? 'Sonnerie coupée' : 'Appel vocal entrant…')
      : isCalling
        ? (call.peerOffline ? 'Notification envoyée…' : 'Appel en cours…')
        : call.reconnecting
          ? 'Reconnexion…'
          : call.connected
            ? (call.deafened ? 'Audio en sourdine' : call.muted ? 'Micro coupé' : 'Connecté')
            : 'Connexion audio…';

    const topBar = isIncoming
      ? `<div class="call-fs-top is-center"><span class="call-fs-sec">${ICO.lock}<span>Appel chiffré</span></span></div>`
      : `<div class="call-fs-top">
          <button type="button" class="call-fs-ico-btn" data-fx="call-minimize" aria-label="Réduire l’appel">${ICO.chevronDown}</button>
          <button type="button" class="call-fs-sec is-btn" data-fx="open-safety" aria-label="Vérifier le chiffrement de bout en bout">${ICO.lock}<span>Chiffré</span></button>
          <span class="call-fs-spacer" aria-hidden="true"></span>
        </div>`;

    const bgHtml = call.peerImg
      ? `<div class="call-fs-bg" aria-hidden="true"><img class="call-fs-bg-img" src="${esc(call.peerImg)}" alt="" referrerpolicy="no-referrer"><span class="call-fs-scrim"></span></div>`
      : `<div class="call-fs-bg" aria-hidden="true"><span class="call-fs-scrim"></span></div>`;

    const audioBtnHtml = call.audioBlocked && !isIncoming
      ? `<button type="button" class="call-unblock-btn" data-fx="call-unblock-audio">${ICO.soundOn}<span>Activer le son</span></button>`
      : '';

    const centerContent = `
      <div class="call-fs-hero">
        <div class="call-av-stage${(isIncoming && !call.ringMuted) || isCalling ? ' is-ringing' : ''}">
          <span class="call-ring r1" aria-hidden="true"></span>
          <span class="call-ring r2" aria-hidden="true"></span>
          <span class="call-level-ring" id="dv-call-level" aria-hidden="true"></span>
          ${avatarHtml('call-fs-av')}
        </div>
        <h2 class="call-fs-name">${esc(call.peerName || 'Ton duo')}</h2>
        <div class="call-fs-meta">
          ${call.connected && call.state === 'active' && !call.reconnecting
            ? `<span class="call-fs-dur" id="call-dur">${durStr}</span><span class="call-fs-dot" aria-hidden="true">·</span><span>${esc(statusLine)}</span>`
            : `<span>${esc(statusLine)}</span>`}
        </div>
        ${call.connected && call.state === 'active' && !call.reconnecting
          ? `<div class="call-wave" id="dv-call-wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>`
          : ''}
        ${audioBtnHtml}
      </div>
    `;

    const bottomDock = isIncoming
      ? `<div class="call-fs-bottom is-incoming">
          <button type="button" class="call-quiet-btn${call.ringMuted ? ' is-on' : ''}" data-fx="call-ring-mute">
            ${ICO.bellOff}<span>${call.ringMuted ? 'Sonnerie coupée' : 'Silencieux'}</span>
          </button>
          <div class="call-dock is-inc">
            <div class="call-ctl-slot">
              <button type="button" class="call-circle is-end" data-fx="call-hangup" aria-label="Refuser l’appel">${ICO.hangup}</button>
              <span class="call-ctl-lbl">Refuser</span>
            </div>
            <div class="call-ctl-slot">
              <button type="button" class="call-circle is-accept" data-fx="call-accept" aria-label="Répondre à l’appel">${ICO.phone}</button>
              <span class="call-ctl-lbl">Répondre</span>
            </div>
          </div>
        </div>`
      : `<div class="call-fs-bottom">
          <div class="call-dock">
            <div class="call-ctl-slot">
              <button type="button" class="call-circle is-soft${call.muted ? ' is-active' : ''}" data-fx="call-mute" aria-label="${call.muted ? 'Réactiver le micro' : 'Couper le micro'}" aria-pressed="${call.muted}">${call.muted ? ICO.micOff : ICO.mic}</button>
              <span class="call-ctl-lbl">${call.muted ? 'Coupé' : 'Micro'}</span>
            </div>
            <div class="call-ctl-slot">
              <button type="button" class="call-circle is-soft${call.deafened ? ' is-active' : ''}" data-fx="call-deafen" aria-label="${call.deafened ? 'Réactiver le son' : 'Couper le son'}" aria-pressed="${call.deafened}">${call.deafened ? ICO.volOff : ICO.vol}</button>
              <span class="call-ctl-lbl">${call.deafened ? 'Sourdine' : 'Audio'}</span>
            </div>
            <div class="call-ctl-slot">
              <button type="button" class="call-circle is-end" data-fx="call-hangup" aria-label="Raccrocher">${ICO.hangup}</button>
              <span class="call-ctl-lbl">Fin</span>
            </div>
          </div>
        </div>`;

    ov.innerHTML = `${bgHtml}<div class="call-fs-inner" role="dialog" aria-modal="true" aria-label="Appel vocal avec ${esc(call.peerName || 'Ton duo')}">${topBar}${centerContent}${bottomDock}</div>`;
  }

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-fx]');
    if (!el) return;
    const act = (el.dataset.fx || '').split(':')[0];
    if (act === 'call-accept') acceptCall();
    else if (act === 'call-hangup') declineCall();
    else if (act === 'call-mute') toggleMuteCall();
    else if (act === 'call-deafen') toggleDeafenCall();
    else if (act === 'call-ring-mute') toggleRingMute();
    else if (act === 'call-minimize') setMinimized(true);
    else if (act === 'call-expand') setMinimized(false);
    else if (act === 'call-unblock-audio') unblockRemoteAudio();
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && call.state === 'active' && call.remoteAudio?.srcObject && call.remoteAudio.paused && !call.deafened) {
      playRemoteAudio();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && call.state !== 'idle' && !call.minimized) {
      if (call.state !== 'incoming') setMinimized(true);
    }
  });

  window.__DUOVA_FX_MODS__ = window.__DUOVA_FX_MODS__ || {};
  window.__DUOVA_FX_MODS__.calls = {
    startCall,
    handleCallSignal,
    onRoomLeave() { if (call.state !== 'idle') cleanupCall(); },
  };
})();
