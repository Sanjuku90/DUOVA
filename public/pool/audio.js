// Procedural Web Audio API sound effects for 8-Ball Pool (zero external assets)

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

let lastBallClackAt = 0;
let lastRailThumpAt = 0;

export function playCueStrike(power = 0.5) {
  const ctx = getCtx();
  if (!ctx) return;
  const p = Math.max(0.1, Math.min(1, power));
  const now = ctx.currentTime;

  // Chalked leather tip transient
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(160 + p * 120, now);
  osc.frequency.exponentialRampToValueAtTime(52, now + 0.065);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.06 + p * 0.14, now + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.095);

  // Subtle wooden shaft click
  const hi = ctx.createOscillator();
  const hiGain = ctx.createGain();
  hi.type = 'sine';
  hi.frequency.setValueAtTime(980 + p * 420, now);
  hi.frequency.exponentialRampToValueAtTime(340, now + 0.025);
  hiGain.gain.setValueAtTime(0.0001, now);
  hiGain.gain.exponentialRampToValueAtTime(0.025 + p * 0.055, now + 0.002);
  hiGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
  hi.connect(hiGain);
  hiGain.connect(ctx.destination);
  hi.start(now);
  hi.stop(now + 0.035);
}

export function playBallHit(intensity = 0.5) {
  const ctx = getCtx();
  if (!ctx) return;
  const nowMs = performance.now();
  if (nowMs - lastBallClackAt < 18) return;
  lastBallClackAt = nowMs;

  const v = Math.max(0.05, Math.min(1, intensity));
  const now = ctx.currentTime;
  const pitchVar = 0.96 + Math.random() * 0.08;

  // Phenolic resin click (bright fundamental + harmonic)
  const osc1 = ctx.createOscillator();
  const g1 = ctx.createGain();
  osc1.type = 'sine';
  osc1.frequency.setValueAtTime(2250 * pitchVar, now);
  osc1.frequency.exponentialRampToValueAtTime(920 * pitchVar, now + 0.028);
  g1.gain.setValueAtTime(0.0001, now);
  g1.gain.exponentialRampToValueAtTime(0.03 + v * 0.13, now + 0.0015);
  g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.034);
  osc1.connect(g1);
  g1.connect(ctx.destination);
  osc1.start(now);
  osc1.stop(now + 0.04);

  const osc2 = ctx.createOscillator();
  const g2 = ctx.createGain();
  osc2.type = 'triangle';
  osc2.frequency.setValueAtTime(4100 * pitchVar, now);
  osc2.frequency.exponentialRampToValueAtTime(1600, now + 0.014);
  g2.gain.setValueAtTime(0.0001, now);
  g2.gain.exponentialRampToValueAtTime(0.015 + v * 0.06, now + 0.001);
  g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);
  osc2.connect(g2);
  g2.connect(ctx.destination);
  osc2.start(now);
  osc2.stop(now + 0.022);
}

export function playCushionHit(intensity = 0.4) {
  const ctx = getCtx();
  if (!ctx) return;
  const nowMs = performance.now();
  if (nowMs - lastRailThumpAt < 28) return;
  lastRailThumpAt = nowMs;

  const v = Math.max(0.08, Math.min(1, intensity));
  const now = ctx.currentTime;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(135 + v * 45, now);
  osc.frequency.exponentialRampToValueAtTime(48, now + 0.075);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.02 + v * 0.075, now + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.09);
}

export function playPocketDrop() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  // Soft leather pocket rattle + deep drop thump
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(190, now);
  osc.frequency.exponentialRampToValueAtTime(72, now + 0.14);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.095, now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.17);

  const rim = ctx.createOscillator();
  const rimG = ctx.createGain();
  rim.type = 'sine';
  rim.frequency.setValueAtTime(520, now + 0.05);
  rim.frequency.exponentialRampToValueAtTime(280, now + 0.13);
  rimG.gain.setValueAtTime(0.0001, now + 0.05);
  rimG.gain.exponentialRampToValueAtTime(0.04, now + 0.058);
  rimG.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
  rim.connect(rimG);
  rimG.connect(ctx.destination);
  rim.start(now + 0.05);
  rim.stop(now + 0.15);
}

export function playFoul() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  [280, 210].forEach((freq, i) => {
    const t = now + i * 0.11;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.075, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.18);
  });
}

export function playWin() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
    const t = now + i * 0.095;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.085, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.36);
  });
}
