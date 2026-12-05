// Procedural Web Audio sound effects (zero external assets)

let audioCtx = null;
let muted = false;

function getCtx() {
  if (muted) return null;
  if (!audioCtx && typeof window !== 'undefined') {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function setMuted(val) {
  muted = Boolean(val);
}

export function isMuted() {
  return muted;
}

function tone(freq, dur, type = 'sine', gainVal = 0.08, delay = 0) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + dur + 0.02);
}

export function playDiceRoll() {
  const ticks = [0, 0.06, 0.13, 0.21, 0.31];
  ticks.forEach((d, i) => {
    tone(220 + i * 35, 0.045, 'triangle', 0.055, d);
  });
}

export function playHop(stepIdx = 0) {
  tone(320 + Math.min(stepIdx, 6) * 28, 0.065, 'sine', 0.075);
}

export function playCapture() {
  tone(260, 0.09, 'triangle', 0.11, 0);
  tone(140, 0.18, 'sawtooth', 0.06, 0.05);
}

export function playGoal() {
  tone(523.25, 0.16, 'sine', 0.08, 0);
  tone(659.25, 0.18, 'sine', 0.08, 0.08);
  tone(783.99, 0.28, 'sine', 0.09, 0.16);
}

export function playWin() {
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
    tone(f, 0.35, 'triangle', 0.09, i * 0.1);
  });
}
