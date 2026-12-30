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
  const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
  const OUTGOING_TIMEOUT_MS = 45000;
  const RING_INTERVAL_MS = 2400;

  const ICO = {
    lock: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    phone: '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.01-.24 11.36 11.36 0 0 0 3.57.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1 11.36 11.36 0 0 0 .57 3.57 1 1 0 0 1-.25 1.02l-2.2 2.2z"/></svg>',
    hangup: '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true"><path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.996.996 0 0 1 0-1.41C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.1-.7-.28a11.27 11.27 0 0 0-2.67-1.85.996.996 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"/></svg>',
    hangupSm: '<svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor" aria-hidden="true"><path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.996.996 0 0 1 0-1.41C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.1-.7-.28a11.27 11.27 0 0 0-2.67-1.85.996.996 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"/></svg>',
    mic: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8"/></svg>',
    micOff: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 2 20 20"/><path d="M18.89 13.23A7.12 7.12 0 0 0 19 10M5 10a7 7 0 0 0 12 5M15 9.34V5a3 3 0 0 0-5.68-1.33M9 9v1a3 3 0 0 0 5.12 2.12M12 17v5M8 22h8"/></svg>',
    micSm: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5"/></svg>',
    micOffSm: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 2 20 20"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33M5 10a7 7 0 0 0 12 5M12 17v5"/></svg>',
    vol: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    volOff: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="m22 9-6 6M16 9l6 6"/></svg>',
    bellOff: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 2 20 20"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14M18 8a6 6 0 0 0-9.33-5"/></svg>',
    shield: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>',
    chevronDown: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  };

  const call = {
    state: 'idle', // idle | calling | incoming | active
    pc: null,
    localStream: null,
    remoteAudio: null,
    remoteStream: null,
    peerId: '',
    peerName: '',
    peerImg: '',
    peerColor: '#7c5cff',
    muted: false,
    deafened: false,
    ringMuted: false,
    minimized: false,
    connected: false,
    startedAt: 0,
    timer: 0,
    ringTimer: 0,
    missTimer: 0,
    pendingOffer: null,
    audioCtx: null,
    analyser: null,
    levelRaf: 0,
  };

  function safeAccent(hex) {
    return typeof hex === 'string' && /^#[0-9a-f]{3,8}$/i.test(hex.trim()) ? hex.trim() : '#7c5cff';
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
    let color = '#7c5cff';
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

  function playRingTone() {
    stopRingTone();
    if (call.ringMuted) return;
    const chime = () => {
      if (call.ringMuted || call.state !== 'incoming') return;
      try { navigator.vibrate?.([260, 140, 260]); } catch {}
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const ac = new AC();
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
          gain.gain.linearRampToValueAtTime(0.045, now + t + 0.035);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + t + d);
          osc.connect(gain);
          gain.connect(ac.destination);
          osc.start(now + t);
          osc.stop(now + t + d + 0.04);
        });
        setTimeout(() => { try { ac.close?.(); } catch {} }, 1200);
      } catch {}
    };
    chime();
    call.ringTimer = setInterval(chime, RING_INTERVAL_MS);
  }

  function stopRingTone() {
    if (call.ringTimer) {
      clearInterval(call.ringTimer);
      call.ringTimer = 0;
    }
    try { navigator.vibrate?.(0); } catch {}
  }

  function stopAudioMeter() {
    if (call.levelRaf) {
      cancelAnimationFrame(call.levelRaf);
      call.levelRaf = 0;
    }
    if (call.audioCtx) {
      try { call.audioCtx.close?.(); } catch {}
      call.audioCtx = null;
    }
    call.analyser = null;
  }

  function startAudioMeter(stream) {
    stopAudioMeter();
    if (!stream || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ac = new AC();
      const src = ac.createMediaStreamSource(stream);
      const analyser = ac.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.78;
      src.connect(analyser);
      call.audioCtx = ac;
      call.analyser = analyser;
      const buf = new Uint8Array(analyser.frequencyBinCount);
      let smoothed = 0;
      const tick = () => {
        if (!call.analyser || call.state === 'idle') return;
        analyser.getByteFrequencyData(buf);
        let sum = 0;
        const bins = Math.min(18, buf.length);
        for (let i = 0; i < bins; i++) sum += buf[i];
        const raw = bins ? Math.min(1, (sum / (bins * 255)) * 2.1) : 0;
        smoothed = smoothed * 0.72 + raw * 0.28;
        const ring = document.getElementById('dv-call-level');
        if (ring && !call.deafened) {
          const sc = (1 + smoothed * 0.22).toFixed(3);
          const op = (0.14 + smoothed * 0.42).toFixed(3);
          ring.style.transform = `scale(${sc})`;
          ring.style.opacity = op;
        }
        const bars = document.querySelectorAll('#dv-call-wave i');
        if (bars.length) {
          bars.forEach((b, idx) => {
            const v = call.deafened ? 0.14 : Math.max(0.18, Math.min(1, (buf[idx * 2 + 1] || 0) / 185));
            b.style.transform = `scaleY(${v.toFixed(3)})`;
          });
        }
        call.levelRaf = requestAnimationFrame(tick);
      };
      call.levelRaf = requestAnimationFrame(tick);
    } catch {
      stopAudioMeter();
    }
  }

  function clearMissTimer() {
    if (call.missTimer) {
      clearTimeout(call.missTimer);
      call.missTimer = 0;
    }
  }

  function cleanupCall() {
    stopRingTone();
    stopAudioMeter();
    clearMissTimer();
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
    call.remoteStream = null;
    call.state = 'idle';
    call.muted = false;
    call.deafened = false;
    call.ringMuted = false;
    call.minimized = false;
    call.connected = false;
    call.startedAt = 0;
    call.pendingOffer = null;
    call.peerId = '';
    call.peerName = '';
    call.peerImg = '';
    call.peerColor = '#7c5cff';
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

  async function ensureCallPc(peerId) {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    call.pc = pc;
    pc.onicecandidate = (e) => {
      if (e.candidate) {
        sendSignal('call', { type: 'ice', candidate: e.candidate.toJSON(), to: peerId });
      }
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0];
      call.remoteStream = stream;
      if (!call.remoteAudio) {
        const a = document.createElement('audio');
        a.autoplay = true;
        a.playsInline = true;
        document.body.appendChild(a);
        call.remoteAudio = a;
      }
      call.remoteAudio.srcObject = stream;
      call.remoteAudio.muted = call.deafened;
      call.remoteAudio.play?.().catch(() => {});
      if (!call.minimized) startAudioMeter(stream);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        clearMissTimer();
        call.connected = true;
        if (!call.startedAt) call.startedAt = Date.now();
        call.state = 'active';
        stopRingTone();
        startDurTimer();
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
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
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
    const info = lookupPeerInfo(other?.id || '', other?.name || 'Ton duo');
    call.peerId = other?.id || '';
    call.peerName = info.name;
    call.peerImg = info.img;
    call.peerColor = info.color;
    call.state = 'calling';
    call.minimized = false;
    call.connected = false;
    renderCallOverlay();
    clearMissTimer();
    call.missTimer = setTimeout(() => {
      if (call.state === 'calling') {
        sendSignal('call', { type: 'hangup', to: call.peerId });
        toast('Pas de réponse.');
        cleanupCall();
      }
    }, OUTGOING_TIMEOUT_MS);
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
    call.minimized = false;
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

  function toggleDeafenCall() {
    call.deafened = !call.deafened;
    if (call.remoteAudio) call.remoteAudio.muted = call.deafened;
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
    if (call.minimized) stopAudioMeter();
    else if (call.remoteStream) startAudioMeter(call.remoteStream);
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
      const info = lookupPeerInfo(fromPid, sender?.name || msg.callerName || 'Ton duo');
      call.state = 'incoming';
      call.peerId = fromPid;
      call.peerName = info.name;
      call.peerImg = info.img;
      call.peerColor = info.color;
      call.ringMuted = false;
      call.minimized = false;
      call.pendingOffer = { sdp: msg.sdp };
      playRingTone();
      renderCallOverlay();
    } else if (msg.type === 'answer' && call.pc && call.state === 'calling') {
      clearMissTimer();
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

    // ── Mode réduit (barre flottante discrète pour discuter / jouer pendant l'appel) ──
    if (call.minimized && call.state !== 'incoming') {
      document.documentElement.classList.remove('has-call-fullscreen');
      ov.className = 'call-mini-wrap';
      ov.innerHTML = `
        <div class="call-mini" role="region" aria-label="Appel en cours">
          <button type="button" class="call-mini-main" data-fx="call-expand" aria-label="Agrandir l’appel">
            ${avatarHtml('call-mini-av')}
            <span class="call-mini-txt">
              <b>${esc(call.peerName || 'Ton duo')}</b>
              <span class="call-mini-sub">${call.connected ? `<span id="call-dur">${durStr}</span>` : (call.state === 'calling' ? 'Appel…' : 'Connexion…')}${call.muted ? ' · Micro coupé' : ''}</span>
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

    // ── Mode plein écran (appel entrant, sortant ou actif) ──
    document.documentElement.classList.add('has-call-fullscreen');
    const isIncoming = call.state === 'incoming';
    const isCalling = call.state === 'calling';
    ov.className = `call-fs${isIncoming ? ' is-incoming' : ''}${call.connected ? ' is-connected' : ''}`;

    const statusLine = isIncoming
      ? (call.ringMuted ? 'Sonnerie coupée' : 'Appel vocal entrant…')
      : isCalling
        ? 'Appel en cours…'
        : call.connected
          ? (call.deafened ? 'Audio en sourdine' : call.muted ? 'Micro coupé' : 'Connecté')
          : 'Connexion audio…';

    const topBar = isIncoming
      ? `<div class="call-fs-top is-center"><span class="call-fs-sec">${ICO.lock}<span>Appel chiffré</span></span></div>`
      : `<div class="call-fs-top">
          <button type="button" class="call-fs-ico-btn" data-fx="call-minimize" aria-label="Réduire l’appel">${ICO.chevronDown}</button>
          <span class="call-fs-sec">${ICO.lock}<span>Chiffré</span></span>
          <button type="button" class="call-fs-ico-btn" data-fx="open-safety" aria-label="Vérifier l’empreinte de sécurité">${ICO.shield}</button>
        </div>`;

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
          ${call.connected && call.state === 'active'
            ? `<span class="call-fs-dur" id="call-dur">${durStr}</span><span class="call-fs-dot" aria-hidden="true">·</span><span>${esc(statusLine)}</span>`
            : `<span>${esc(statusLine)}</span>`}
        </div>
        ${call.connected && call.state === 'active'
          ? `<div class="call-wave" id="dv-call-wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>`
          : ''}
      </div>
    `;

    const bottomDock = isIncoming
      ? `<div class="call-fs-bottom is-incoming">
          <button type="button" class="call-quiet-btn${call.ringMuted ? ' is-on' : ''}" data-fx="call-ring-mute">
            ${ICO.bellOff}<span>${call.ringMuted ? 'Sonnerie coupée' : 'Silencieux'}</span>
          </button>
          <div class="call-inc-row">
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
          <div class="call-act-grid">
            <div class="call-ctl-slot">
              <button type="button" class="call-circle is-soft${call.muted ? ' is-active' : ''}" data-fx="call-mute" aria-label="${call.muted ? 'Réactiver le micro' : 'Couper le micro'}" aria-pressed="${call.muted}">${call.muted ? ICO.micOff : ICO.mic}</button>
              <span class="call-ctl-lbl">${call.muted ? 'Coupé' : 'Micro'}</span>
            </div>
            <div class="call-ctl-slot">
              <button type="button" class="call-circle is-soft${call.deafened ? ' is-active' : ''}" data-fx="call-deafen" aria-label="${call.deafened ? 'Réactiver le son' : 'Couper le son'}" aria-pressed="${call.deafened}">${call.deafened ? ICO.volOff : ICO.vol}</button>
              <span class="call-ctl-lbl">${call.deafened ? 'Sourdine' : 'Audio'}</span>
            </div>
            <div class="call-ctl-slot">
              <button type="button" class="call-circle is-soft" data-fx="call-minimize" aria-label="Revenir à la discussion">${ICO.chevronDown}</button>
              <span class="call-ctl-lbl">Réduire</span>
            </div>
          </div>
          <div class="call-end-row">
            <button type="button" class="call-circle is-end" data-fx="call-hangup" aria-label="Raccrocher">${ICO.hangup}</button>
          </div>
        </div>`;

    ov.innerHTML = `<div class="call-fs-bg" aria-hidden="true"></div><div class="call-fs-inner" role="dialog" aria-modal="true" aria-label="Appel vocal avec ${esc(call.peerName || 'Ton duo')}">${topBar}${centerContent}${bottomDock}</div>`;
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
