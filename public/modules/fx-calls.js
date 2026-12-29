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


  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-fx]');
    if (!el) return;
    const act = (el.dataset.fx || '').split(':')[0];
    if (act === 'call-accept') acceptCall();
    else if (act === 'call-hangup') declineCall();
    else if (act === 'call-mute') toggleMuteCall();
  });

  window.__DUOVA_FX_MODS__ = window.__DUOVA_FX_MODS__ || {};
  window.__DUOVA_FX_MODS__.calls = {
    startCall,
    handleCallSignal,
    onRoomLeave() { if (call.state !== 'idle') cleanupCall(); },
  };
})();
