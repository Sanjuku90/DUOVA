import {
  BALL_R,
  CENTER_Y,
  FOOT_X,
  HEAD_X,
  POCKETS,
  TABLE_H,
  TABLE_W,
  clamp,
  computeAimPreview,
  createSimulation,
  isValidCuePlacement,
  launchShotOnSim,
  q4,
  stepSimulationFrame,
} from './physics.js';
import { isLegalTargetBall, needsPocketCall } from './rules.js';

export const FELT_THEMES = {
  tournament: {
    id: 'tournament',
    label: 'Tournoi',
    feltTop: '#165277',
    feltMid: '#11415f',
    feltEdge: '#0a293d',
    feltGlow: 'rgba(130, 210, 255, 0.085)',
    cushionHi: '#1c638e',
    cushionLo: '#092435',
    line: 'rgba(220, 238, 250, 0.22)',
  },
  emerald: {
    id: 'emerald',
    label: 'Émeraude',
    feltTop: '#155c3d',
    feltMid: '#104930',
    feltEdge: '#092e1e',
    feltGlow: 'rgba(140, 240, 185, 0.075)',
    cushionHi: '#1c6e4b',
    cushionLo: '#082719',
    line: 'rgba(235, 248, 240, 0.22)',
  },
  burgundy: {
    id: 'burgundy',
    label: 'Bordeaux',
    feltTop: '#641e2b',
    feltMid: '#4e1520',
    feltEdge: '#320b13',
    feltGlow: 'rgba(255, 170, 185, 0.065)',
    cushionHi: '#7a2535',
    cushionLo: '#2b0910',
    line: 'rgba(250, 232, 235, 0.22)',
  },
};

const STUDIO_THEMES = {
  obsidian: {
    railOuter: '#22140f',
    railMid: '#3a2219',
    railInner: '#4e2f22',
    railGrain: 'rgba(12, 6, 4, 0.28)',
    railHi: 'rgba(255, 238, 214, 0.17)',
    railShadow: 'rgba(0, 0, 0, 0.72)',
    brass: '#e2c588',
    brassMid: '#b59049',
    brassDark: '#694e20',
    plateHi: '#d4d8df',
    plateMid: '#8a919e',
    plateDark: '#474c56',
    diamond: '#f6ebd0',
    pocketWell: '#050608',
    pocketRim: '#1c1512',
    aimValid: 'rgba(250, 248, 242, 0.92)',
    aimFoul: 'rgba(244, 86, 78, 0.94)',
    aimObject: 'rgba(242, 208, 134, 0.90)',
    aimCueDeflect: 'rgba(255, 255, 255, 0.48)',
    placeOk: '#38d399',
    placeBad: '#f05a52',
  },
  alabaster: {
    railOuter: '#4a2e1e',
    railMid: '#68432d',
    railInner: '#7e5339',
    railGrain: 'rgba(38, 20, 10, 0.22)',
    railHi: 'rgba(255, 255, 255, 0.34)',
    railShadow: 'rgba(25, 16, 10, 0.38)',
    brass: '#d9b166',
    brassMid: '#b0863a',
    brassDark: '#70511a',
    plateHi: '#e6e8ec',
    plateMid: '#9aa0ac',
    plateDark: '#555b66',
    diamond: '#fbf5e6',
    pocketWell: '#0b0807',
    pocketRim: '#332016',
    aimValid: 'rgba(255, 252, 245, 0.94)',
    aimFoul: 'rgba(244, 82, 74, 0.94)',
    aimObject: 'rgba(255, 224, 140, 0.94)',
    aimCueDeflect: 'rgba(255, 255, 255, 0.5)',
    placeOk: '#34d399',
    placeBad: '#ef4444',
  },
};

export const BALL_COLORS = {
  0: { base: '#f7f2e4', shade: '#c8bfa8', hi: '#ffffff', stripe: false },
  1: { base: '#e69d00', shade: '#8f5900', hi: '#fbbf24', stripe: false },
  2: { base: '#1d4ed8', shade: '#172554', hi: '#3b82f6', stripe: false },
  3: { base: '#dc2626', shade: '#7f1d1d', hi: '#ef4444', stripe: false },
  4: { base: '#6d28d9', shade: '#3b0764', hi: '#8b5cf6', stripe: false },
  5: { base: '#ea580c', shade: '#9a3412', hi: '#f97316', stripe: false },
  6: { base: '#15803d', shade: '#052e16', hi: '#22c55e', stripe: false },
  7: { base: '#881337', shade: '#4c0519', hi: '#be123c', stripe: false },
  8: { base: '#16171d', shade: '#040406', hi: '#3f3f46', stripe: false },
  9: { base: '#e69d00', shade: '#8f5900', hi: '#fbbf24', stripe: true },
  10: { base: '#1d4ed8', shade: '#172554', hi: '#3b82f6', stripe: true },
  11: { base: '#dc2626', shade: '#7f1d1d', hi: '#ef4444', stripe: true },
  12: { base: '#6d28d9', shade: '#3b0764', hi: '#8b5cf6', stripe: true },
  13: { base: '#ea580c', shade: '#9a3412', hi: '#f97316', stripe: true },
  14: { base: '#15803d', shade: '#052e16', hi: '#22c55e', stripe: true },
  15: { base: '#881337', shade: '#4c0519', hi: '#be123c', stripe: true },
};

const RAIL_MARGIN = 84; // Compact wood/slate rail border around 2000x1000 surface to maximize play area

function normalizeAngle(a) {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function normalizeQuat(q) {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

function rotateQuatAxisAngle(q, ux, uy, uz, angle) {
  if (Math.abs(angle) < 1e-6) return q;
  const h = angle * 0.5;
  const s = Math.sin(h);
  const c = Math.cos(h);
  const qw = q[0], qx = q[1], qy = q[2], qz = q[3];
  const dw = c, dx = ux * s, dy = uy * s, dz = uz * s;
  return normalizeQuat([
    dw * qw - dx * qx - dy * qy - dz * qz,
    dw * qx + dx * qw + dy * qz - dz * qy,
    dw * qy - dx * qz + dy * qw + dz * qx,
    dw * qz + dx * qy - dy * qx + dz * qw,
  ]);
}

function createBallOrientation(id) {
  let q = [1, 0, 0, 0];
  if (id === 0) {
    q = rotateQuatAxisAngle(q, 1, 0, 0, 0.44);
    q = rotateQuatAxisAngle(q, 0, 1, 0, 0.32);
    return q;
  }
  q = rotateQuatAxisAngle(q, 0, 0, 1, ((id * 1.37) % (Math.PI * 2)) - Math.PI);
  q = rotateQuatAxisAngle(q, 1, 0, 0, ((id * 0.89) % 1.4) - 0.7);
  q = rotateQuatAxisAngle(q, 0, 1, 0, ((id * 0.63) % 1.1) - 0.55);
  return q;
}

function quatToBasis(q) {
  const [w, x, y, z] = q;
  return {
    T: [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)],
    B: [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)],
    N: [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)],
  };
}

export function createPoolBoard2D(container, callbacks = {}) {
  if (!container.style.position) {
    container.style.position = 'relative';
  }
  const canvas = document.createElement('canvas');
  canvas.style.position = 'absolute';
  canvas.style.inset = '0';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.style.touchAction = 'none';
  container.innerHTML = '';
  container.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  const tableCache = document.createElement('canvas');
  const tableCtx = tableCache.getContext('2d');
  const ballsCache = document.createElement('canvas');
  const ballsCtx = ballsCache.getContext('2d');

  let studioTheme = 'obsidian';
  let feltTheme = 'tournament';
  let width = 0;
  let height = 0;
  let dpr = 1;
  let portrait = false;
  let scale = 1;
  let originX = 0;
  let originY = 0;
  let tableDirty = true;
  let metricsVer = 0;
  let ballsEpoch = 0;
  let ballsCacheKey = '';
  let cachedAimKey = '';
  let cachedAimPreview = null;

  let gameState = null;
  let canInteract = false;
  let aimAngle = 0;
  let spinX = 0;
  let spinY = 0;
  let pullPower = 0; // 0..1 live cue pullback preview
  let strikeAnim = 0; // 0..1 forward follow-through animation after shot
  let activeSim = null;
  let animCallback = null;
  let lastAnimatedSeq = -1;
  let lastSimTs = 0;
  let simAccum = 0;
  let rafId = 0;
  let idleTimerId = 0;
  let disposed = false;

  function scheduleRender() {
    if (disposed) return;
    if (idleTimerId) {
      clearTimeout(idleTimerId);
      idleTimerId = 0;
    }
    if (!rafId) {
      rafId = requestAnimationFrame(renderFrame);
    }
  }

  // Visual 3D orientation state per ball id
  const orientations = new Map();
  for (let id = 0; id <= 15; id++) {
    orientations.set(id, createBallOrientation(id));
  }

  // Transient visual effects (potting rings, impact flashes, floating table callout)
  const dropAnims = []; // { id, x, y, px, py, t }
  const particles = []; // { x, y, vx, vy, life, color }
  let bannerText = '';
  let bannerTimer = 0;

  let draggingMode = null; // null | 'place' | 'aim'
  let activePointerId = null;
  let dragStartAngle = 0;
  let dragLastPointerAngle = 0;
  let placeValid = true;
  let hoverPocketId = null;

  function worldToCanvas(wx, wy) {
    if (portrait) {
      return {
        x: originX + wy * scale,
        y: originY + (TABLE_W - wx) * scale,
      };
    }
    return {
      x: originX + wx * scale,
      y: originY + wy * scale,
    };
  }

  function canvasToWorld(cx, cy) {
    if (portrait) {
      return {
        x: TABLE_W - (cy - originY) / scale,
        y: (cx - originX) / scale,
      };
    }
    return {
      x: (cx - originX) / scale,
      y: (cy - originY) / scale,
    };
  }

  function worldAngleToCanvas(theta) {
    return portrait ? theta - Math.PI / 2 : theta;
  }

  function rebuildMetrics() {
    const rect = container.getBoundingClientRect();
    width = Math.max(120, Math.round(rect.width));
    height = Math.max(120, Math.round(rect.height));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);

    portrait = height > width * 1.01;
    const totalWorldW = (portrait ? TABLE_H : TABLE_W) + RAIL_MARGIN * 2;
    const totalWorldH = (portrait ? TABLE_W : TABLE_H) + RAIL_MARGIN * 2;

    scale = Math.min((width - 2) / totalWorldW, (height - 2) / totalWorldH);
    const playW = (portrait ? TABLE_H : TABLE_W) * scale;
    const playH = (portrait ? TABLE_W : TABLE_H) * scale;
    originX = (width - playW) * 0.5;
    originY = (height - playH) * 0.5;
    tableDirty = true;
    metricsVer += 1;
    scheduleRender();
  }

  function renderTableCache() {
    tableDirty = false;
    tableCache.width = canvas.width;
    tableCache.height = canvas.height;
    const tctx = tableCtx;
    tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    tctx.clearRect(0, 0, width, height);

    const st = STUDIO_THEMES[studioTheme] || STUDIO_THEMES.obsidian;
    const ft = FELT_THEMES[feltTheme] || FELT_THEMES.tournament;

    const tl = worldToCanvas(-RAIL_MARGIN, -RAIL_MARGIN);
    const br = worldToCanvas(TABLE_W + RAIL_MARGIN, TABLE_H + RAIL_MARGIN);
    const outerX = Math.min(tl.x, br.x);
    const outerY = Math.min(tl.y, br.y);
    const outerW = Math.abs(br.x - tl.x);
    const outerH = Math.abs(br.y - tl.y);

    const p0 = worldToCanvas(0, 0);
    const p1 = worldToCanvas(TABLE_W, TABLE_H);
    const feltX = Math.min(p0.x, p1.x);
    const feltY = Math.min(p0.y, p1.y);
    const feltW = Math.abs(p1.x - p0.x);
    const feltH = Math.abs(p1.y - p0.y);

    const railPx = RAIL_MARGIN * scale;
    const cornerR = Math.max(14, railPx * 0.42);

    // Outer table cabinet drop shadow
    tctx.save();
    tctx.shadowColor = st.railShadow;
    tctx.shadowBlur = Math.max(22, railPx * 0.68);
    tctx.shadowOffsetY = Math.max(5, railPx * 0.16);
    tctx.beginPath();
    tctx.roundRect(outerX, outerY, outerW, outerH, cornerR);
    tctx.fillStyle = st.railOuter;
    tctx.fill();
    tctx.restore();

    // Rich mahogany / walnut cabinet rail with procedural woodgrain
    tctx.save();
    tctx.beginPath();
    tctx.roundRect(outerX, outerY, outerW, outerH, cornerR);
    tctx.clip();

    const frameGrad = tctx.createLinearGradient(outerX, outerY, outerX + outerW, outerY + outerH);
    frameGrad.addColorStop(0, st.railInner);
    frameGrad.addColorStop(0.28, st.railMid);
    frameGrad.addColorStop(0.55, st.railOuter);
    frameGrad.addColorStop(0.82, st.railMid);
    frameGrad.addColorStop(1, st.railInner);
    tctx.fillStyle = frameGrad;
    tctx.fillRect(outerX, outerY, outerW, outerH);

    // Subtle organic woodgrain streaks along the rail orientation
    tctx.strokeStyle = st.railGrain;
    tctx.lineWidth = Math.max(0.8, railPx * 0.045);
    const grainCount = 24;
    for (let i = 0; i < grainCount; i++) {
      const f = (i + 0.5) / grainCount;
      tctx.beginPath();
      if (portrait) {
        const gx = outerX + f * outerW;
        tctx.moveTo(gx, outerY);
        tctx.bezierCurveTo(
          gx + Math.sin(i * 1.7) * railPx * 0.14, outerY + outerH * 0.33,
          gx - Math.cos(i * 2.3) * railPx * 0.14, outerY + outerH * 0.66,
          gx, outerY + outerH
        );
      } else {
        const gy = outerY + f * outerH;
        tctx.moveTo(outerX, gy);
        tctx.bezierCurveTo(
          outerX + outerW * 0.33, gy + Math.sin(i * 1.7) * railPx * 0.14,
          outerX + outerW * 0.66, gy - Math.cos(i * 2.3) * railPx * 0.14,
          outerX + outerW, gy
        );
      }
      tctx.stroke();
    }

    // Outer bevel & warm wood rim highlight
    tctx.beginPath();
    tctx.roundRect(outerX + 1, outerY + 1, outerW - 2, outerH - 2, Math.max(12, cornerR - 1));
    tctx.strokeStyle = st.railHi;
    tctx.lineWidth = 1.4;
    tctx.stroke();

    // Inner inlaid brass fillet line around the wood frame
    const brassInset = railPx * 0.16;
    tctx.beginPath();
    tctx.roundRect(
      outerX + brassInset,
      outerY + brassInset,
      outerW - brassInset * 2,
      outerH - brassInset * 2,
      Math.max(10, cornerR - brassInset)
    );
    tctx.strokeStyle = 'rgba(226, 197, 136, 0.22)';
    tctx.lineWidth = 1;
    tctx.stroke();

    // Recessed slate pocket trim surround
    const trimPad = railPx * 0.27;
    tctx.beginPath();
    tctx.roundRect(
      feltX - trimPad,
      feltY - trimPad,
      feltW + trimPad * 2,
      feltH + trimPad * 2,
      Math.max(8, railPx * 0.2)
    );
    tctx.fillStyle = st.pocketRim;
    tctx.fill();
    tctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    tctx.lineWidth = 1.5;
    tctx.stroke();

    // Brushed metallic / champagne corner & side pocket castings
    const drawCornerBracket = (pk) => {
      const pt = worldToCanvas(pk.x, pk.y);
      const sz = railPx * (pk.kind === 'corner' ? 0.78 : 0.64);
      tctx.save();
      tctx.translate(pt.x, pt.y);
      const plateGrad = tctx.createLinearGradient(-sz, -sz, sz, sz);
      plateGrad.addColorStop(0, st.plateHi);
      plateGrad.addColorStop(0.45, st.plateMid);
      plateGrad.addColorStop(0.7, st.plateDark);
      plateGrad.addColorStop(1, st.plateMid);
      tctx.fillStyle = plateGrad;
      tctx.beginPath();
      tctx.arc(0, 0, sz * 0.68, 0, Math.PI * 2);
      tctx.fill();
      tctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      tctx.lineWidth = 0.9;
      tctx.stroke();

      // Tiny recessed brass bolts on corner castings
      if (pk.kind === 'corner') {
        const boltR = Math.max(1.2, railPx * 0.055);
        const dirX = pk.x < TABLE_W * 0.5 ? -1 : 1;
        const dirY = pk.y < TABLE_H * 0.5 ? -1 : 1;
        const b1 = worldToCanvas(pk.x + dirX * 16, pk.y + dirY * 38);
        const b2 = worldToCanvas(pk.x + dirX * 38, pk.y + dirY * 16);
        [b1, b2].forEach((bp) => {
          tctx.beginPath();
          tctx.arc(bp.x - pt.x, bp.y - pt.y, boltR, 0, Math.PI * 2);
          tctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
          tctx.fill();
        });
      }
      tctx.restore();
    };
    POCKETS.forEach(drawCornerBracket);

    // Championship Simonis Worsted Felt Surface
    tctx.save();
    tctx.beginPath();
    tctx.rect(feltX - 2, feltY - 2, feltW + 4, feltH + 4);
    tctx.clip();

    const feltGrad = tctx.createRadialGradient(
      feltX + feltW * 0.5,
      feltY + feltH * 0.48,
      Math.min(feltW, feltH) * 0.08,
      feltX + feltW * 0.5,
      feltY + feltH * 0.5,
      Math.max(feltW, feltH) * 0.72
    );
    feltGrad.addColorStop(0, ft.feltTop);
    feltGrad.addColorStop(0.56, ft.feltMid);
    feltGrad.addColorStop(1, ft.feltEdge);
    tctx.fillStyle = feltGrad;
    tctx.fillRect(feltX - 2, feltY - 2, feltW + 4, feltH + 4);

    // Overhead studio billiard lamp illumination pool
    const lampGrad = tctx.createRadialGradient(
      feltX + feltW * 0.5,
      feltY + feltH * 0.5,
      Math.min(feltW, feltH) * 0.04,
      feltX + feltW * 0.5,
      feltY + feltH * 0.5,
      Math.max(feltW, feltH) * 0.48
    );
    lampGrad.addColorStop(0, ft.feltGlow);
    lampGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    tctx.fillStyle = lampGrad;
    tctx.fillRect(feltX, feltY, feltW, feltH);

    // Fine worsted cloth micro-weave texture (baked once into offscreen cache)
    tctx.fillStyle = 'rgba(255, 255, 255, 0.018)';
    const step = 4;
    for (let y = feltY; y < feltY + feltH; y += step) {
      for (let x = feltX + ((Math.round(y) / step) % 2) * 2; x < feltX + feltW; x += step * 2) {
        tctx.fillRect(x, y, 1, 1);
      }
    }

    // Soft ambient-occlusion rail shadows cast onto the felt perimeter
    const aoDepth = Math.max(8, railPx * 0.34);
    const drawEdgeAo = (x0, y0, x1, y1, gx1, gy1) => {
      const g = tctx.createLinearGradient(x0, y0, gx1, gy1);
      g.addColorStop(0, 'rgba(0, 0, 0, 0.42)');
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      tctx.fillStyle = g;
      tctx.fillRect(Math.min(x0, gx1), Math.min(y0, gy1), Math.abs(gx1 - x0) || feltW, Math.abs(gy1 - y0) || feltH);
    };
    drawEdgeAo(feltX, feltY, feltX + feltW, feltY, feltX, feltY + aoDepth);
    drawEdgeAo(feltX, feltY + feltH, feltX + feltW, feltY + feltH, feltX, feltY + feltH - aoDepth);
    drawEdgeAo(feltX, feltY, feltX, feltY + feltH, feltX + aoDepth, feltY);
    drawEdgeAo(feltX + feltW, feltY, feltX + feltW, feltY + feltH, feltX + feltW - aoDepth, feltY);

    tctx.restore();

    // Sculpted 3D Cushion Strips (beveled felt cushions with shadow + nose specular)
    const cushDepth = railPx * 0.25;
    const drawCushionBand = (x1, y1, x2, y2, nx, ny) => {
      const a = worldToCanvas(x1, y1);
      const b = worldToCanvas(x2, y2);
      const cnx = portrait ? ny : nx;
      const cny = portrait ? -nx : ny;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const sx = dx === 0 ? 0 : Math.sign(dx) * cushDepth * 0.4;
      const sy = dy === 0 ? 0 : Math.sign(dy) * cushDepth * 0.4;

      // Cushion drop shadow onto cloth
      tctx.beginPath();
      tctx.moveTo(a.x, a.y);
      tctx.lineTo(b.x, b.y);
      tctx.lineTo(b.x + cnx * cushDepth * 0.48, b.y + cny * cushDepth * 0.48);
      tctx.lineTo(a.x + cnx * cushDepth * 0.48, a.y + cny * cushDepth * 0.48);
      tctx.closePath();
      const sg = tctx.createLinearGradient(a.x, a.y, a.x + cnx * cushDepth * 0.48, a.y + cny * cushDepth * 0.48);
      sg.addColorStop(0, 'rgba(0, 0, 0, 0.38)');
      sg.addColorStop(1, 'rgba(0, 0, 0, 0)');
      tctx.fillStyle = sg;
      tctx.fill();

      // Cushion bevel body
      tctx.beginPath();
      tctx.moveTo(a.x, a.y);
      tctx.lineTo(b.x, b.y);
      tctx.lineTo(b.x - cnx * cushDepth - sx, b.y - cny * cushDepth - sy);
      tctx.lineTo(a.x - cnx * cushDepth + sx, a.y - cny * cushDepth + sy);
      tctx.closePath();
      const cg = tctx.createLinearGradient(a.x, a.y, a.x - cnx * cushDepth, a.y - cny * cushDepth);
      cg.addColorStop(0, ft.cushionHi);
      cg.addColorStop(0.6, ft.feltMid);
      cg.addColorStop(1, ft.cushionLo);
      tctx.fillStyle = cg;
      tctx.fill();

      // Cushion nose specular catchlight
      tctx.beginPath();
      tctx.moveTo(a.x, a.y);
      tctx.lineTo(b.x, b.y);
      tctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      tctx.lineWidth = 1;
      tctx.stroke();
    };

    drawCushionBand(70, 0, 942, 0, 0, 1);
    drawCushionBand(1058, 0, 1930, 0, 0, 1);
    drawCushionBand(70, TABLE_H, 942, TABLE_H, 0, -1);
    drawCushionBand(1058, TABLE_H, 1930, TABLE_H, 0, -1);
    drawCushionBand(0, 70, 0, TABLE_H - 70, 1, 0);
    drawCushionBand(TABLE_W, 70, TABLE_W, TABLE_H - 70, -1, 0);

    // Table Markings: Baulk / Head String, Head Spot & Foot Spot
    const headA = worldToCanvas(HEAD_X, 0);
    const headB = worldToCanvas(HEAD_X, TABLE_H);
    tctx.beginPath();
    tctx.moveTo(headA.x, headA.y);
    tctx.lineTo(headB.x, headB.y);
    tctx.strokeStyle = ft.line;
    tctx.lineWidth = Math.max(1, 1.5 * scale * 1.2);
    tctx.stroke();

    // Foot Spot & Head Spot with crisp cloth ring
    [worldToCanvas(FOOT_X, CENTER_Y), worldToCanvas(HEAD_X, CENTER_Y)].forEach((sp) => {
      tctx.beginPath();
      tctx.arc(sp.x, sp.y, Math.max(2.6, 5.5 * scale), 0, Math.PI * 2);
      tctx.fillStyle = ft.line;
      tctx.fill();
    });

    // Subtle Triangle Rack Line Guide
    const footTop = worldToCanvas(FOOT_X, CENTER_Y - 115);
    const footBot = worldToCanvas(FOOT_X, CENTER_Y + 115);
    tctx.beginPath();
    tctx.moveTo(footTop.x, footTop.y);
    tctx.lineTo(footBot.x, footBot.y);
    tctx.strokeStyle = 'rgba(255,255,255,0.065)';
    tctx.lineWidth = 1;
    tctx.stroke();

    // Mother-of-Pearl Inlaid Diamond Sights
    const sightOffset = RAIL_MARGIN * 0.62;
    const drawDiamond = (wx, wy) => {
      const pt = worldToCanvas(wx, wy);
      const r = Math.max(2.4, railPx * 0.095);
      tctx.save();
      tctx.translate(pt.x, pt.y);
      tctx.rotate(Math.PI / 4);
      tctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      tctx.fillRect(-r - 0.6, -r - 0.6, r * 2 + 1.2, r * 2 + 1.2);
      const dg = tctx.createLinearGradient(-r, -r, r, r);
      dg.addColorStop(0, '#ffffff');
      dg.addColorStop(0.5, st.diamond);
      dg.addColorStop(1, st.brassMid);
      tctx.fillStyle = dg;
      tctx.fillRect(-r, -r, r * 2, r * 2);
      tctx.restore();
    };
    [250, 500, 750, 1250, 1500, 1750].forEach((wx) => {
      drawDiamond(wx, -sightOffset);
      drawDiamond(wx, TABLE_H + sightOffset);
    });
    [250, 500, 750].forEach((wy) => {
      drawDiamond(-sightOffset, wy);
      drawDiamond(TABLE_W + sightOffset, wy);
    });

    // 6 Leather-Lined Pocket Wells with Recessed Depth
    POCKETS.forEach((pk) => {
      const pt = worldToCanvas(pk.x, pk.y);
      const r = pk.r * scale;

      // Outer leather pocket rim
      const rimGrad = tctx.createRadialGradient(pt.x, pt.y, r * 0.8, pt.x, pt.y, r + Math.max(3.5, 8 * scale));
      rimGrad.addColorStop(0, '#0c0908');
      rimGrad.addColorStop(0.72, st.pocketRim);
      rimGrad.addColorStop(1, 'rgba(255, 255, 255, 0.08)');
      tctx.beginPath();
      tctx.arc(pt.x, pt.y, r + Math.max(3.5, 8 * scale), 0, Math.PI * 2);
      tctx.fillStyle = rimGrad;
      tctx.fill();

      // Deep abyss pocket well
      const wellGrad = tctx.createRadialGradient(pt.x - r * 0.14, pt.y - r * 0.14, r * 0.1, pt.x, pt.y, r);
      wellGrad.addColorStop(0, '#010102');
      wellGrad.addColorStop(0.7, st.pocketWell);
      wellGrad.addColorStop(1, '#181311');
      tctx.beginPath();
      tctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      tctx.fillStyle = wellGrad;
      tctx.fill();

      // Subtle beveled metallic rim highlight
      tctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      tctx.lineWidth = 1;
      tctx.stroke();
    });

    tctx.restore();
  }

  function fillSphericalCap(cx, cy, r, axis, radiusAngle, fillStyle, targetCtx = ctx) {
    const ax = axis[0], ay = axis[1], az = axis[2];
    const sinA = Math.sin(radiusAngle);
    const cosA = Math.cos(radiusAngle);
    if (az <= -sinA + 1e-4) return;

    // Orthonormal tangent basis (U, V) perpendicular to axis with U horizontal (Uz = 0)
    const rho = Math.hypot(ax, ay);
    let ux, uy, uz, vx, vy, vz;
    if (rho > 1e-5) {
      ux = -ay / rho;
      uy = ax / rho;
      uz = 0;
      vx = (-ax * az) / rho;
      vy = (-ay * az) / rho;
      vz = rho;
    } else {
      ux = 1; uy = 0; uz = 0;
      vx = 0; vy = 1; vz = 0;
    }

    targetCtx.beginPath();
    if (az >= sinA - 1e-4) {
      // Cap lies entirely on the front hemisphere
      const STEPS = 32;
      for (let i = 0; i <= STEPS; i++) {
        const phi = (i / STEPS) * Math.PI * 2;
        const cp = Math.cos(phi);
        const sp = Math.sin(phi);
        const px = cosA * ax + sinA * (cp * ux + sp * vx);
        const py = cosA * ay + sinA * (cp * uy + sp * vy);
        const sx = cx + px * r;
        const sy = cy + py * r;
        if (i === 0) targetCtx.moveTo(sx, sy);
        else targetCtx.lineTo(sx, sy);
      }
      targetCtx.closePath();
      targetCtx.fillStyle = fillStyle;
      targetCtx.fill();
      return;
    }

    // Cap crosses the limb z = 0: trace visible front arc (pz >= 0), then close along sphere limb
    const s0 = clamp(-(cosA * az) / (sinA * rho), -1, 1);
    const phiStart = Math.asin(s0);
    const phiEnd = Math.PI - phiStart;
    const STEPS = 28;
    let firstX = 0, firstY = 0, lastX = 0, lastY = 0;
    for (let i = 0; i <= STEPS; i++) {
      const phi = phiStart + (i / STEPS) * (phiEnd - phiStart);
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      const px = cosA * ax + sinA * (cp * ux + sp * vx);
      const py = cosA * ay + sinA * (cp * uy + sp * vy);
      const sx = cx + px * r;
      const sy = cy + py * r;
      if (i === 0) {
        firstX = sx;
        firstY = sy;
        targetCtx.moveTo(sx, sy);
      } else {
        targetCtx.lineTo(sx, sy);
      }
      if (i === STEPS) {
        lastX = sx;
        lastY = sy;
      }
    }
    const thetaStart = Math.atan2(firstY - cy, firstX - cx);
    const thetaEnd = Math.atan2(lastY - cy, lastX - cx);
    targetCtx.arc(cx, cy, r, thetaEnd, thetaStart, false);
    targetCtx.closePath();
    targetCtx.fillStyle = fillStyle;
    targetCtx.fill();
  }

  function mapVecToView(v) {
    return portrait ? [v[1], -v[0], v[2]] : v;
  }

  function drawBall(b, rScale = 1, alpha = 1, targetCtx = ctx) {
    const pt = worldToCanvas(b.x, b.y);
    const r = BALL_R * scale * rScale;
    const spec = BALL_COLORS[b.id] || BALL_COLORS[0];
    const q = orientations.get(b.id) || createBallOrientation(b.id);
    const basisWorld = quatToBasis(q);
    const T = mapVecToView(basisWorld.T);
    const B = mapVecToView(basisWorld.B);
    const N = mapVecToView(basisWorld.N);

    targetCtx.save();
    targetCtx.globalAlpha = alpha;

    // Overhead light ground shadow (radiates away from center of table)
    const lx = (b.x - TABLE_W * 0.5) * 0.014;
    const ly = (b.y - TABLE_H * 0.5) * 0.014;
    const sh = worldToCanvas(b.x + lx + 3.5, b.y + ly + 4.5);
    targetCtx.beginPath();
    targetCtx.ellipse(sh.x, sh.y, r * 1.04, r * 0.96, 0, 0, Math.PI * 2);
    targetCtx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    targetCtx.fill();

    // Clip sphere
    targetCtx.beginPath();
    targetCtx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
    targetCtx.clip();

    const bGrad = targetCtx.createRadialGradient(pt.x - r * 0.28, pt.y - r * 0.3, r * 0.06, pt.x, pt.y, r * 1.12);
    bGrad.addColorStop(0, spec.hi);
    bGrad.addColorStop(0.28, spec.base);
    bGrad.addColorStop(0.76, spec.base);
    bGrad.addColorStop(1, spec.shade);
    targetCtx.fillStyle = bGrad;
    targetCtx.fillRect(pt.x - r, pt.y - r, r * 2, r * 2);

    if (spec.stripe) {
      // Exact limb-clipped polar ivory caps (0.94 rad = bold 41% ivory caps + 59% vivid color band)
      const capAngle = 0.94;
      fillSphericalCap(pt.x, pt.y, r, B, capAngle, '#faf6ec', targetCtx);
      fillSphericalCap(pt.x, pt.y, r, [-B[0], -B[1], -B[2]], capAngle, '#faf6ec', targetCtx);
    }

    if (b.id !== 0) {
      // Draw opposing number medallions (+N and -N) with compact 0.30 radius so solids stay deeply colored
      const faces = [
        { F: N, R: T, D: B },
        { F: [-N[0], -N[1], -N[2]], R: [-T[0], -T[1], -T[2]], D: B },
      ];
      for (const face of faces) {
        const fz = face.F[2];
        if (fz <= -0.26) continue;
        fillSphericalCap(pt.x, pt.y, r, face.F, 0.30, '#fcfaf4', targetCtx);

        if (fz > 0.2 && r > 6) {
          targetCtx.save();
          targetCtx.globalAlpha = alpha * Math.min(1, (fz - 0.2) / 0.22);
          targetCtx.translate(pt.x + face.F[0] * r, pt.y + face.F[1] * r);
          targetCtx.transform(face.R[0], face.R[1], face.D[0], face.D[1], 0, 0);
          targetCtx.fillStyle = '#121318';
          targetCtx.font = `700 ${Math.max(6, Math.round(r * 0.42))}px "Plus Jakarta Sans", system-ui, sans-serif`;
          targetCtx.textAlign = 'center';
          targetCtx.textBaseline = 'middle';
          targetCtx.fillText(String(b.id), 0, 0.4);
          targetCtx.restore();
        }
      }
    } else {
      // Pro-Cup 6 octahedral red spots that tumble & spin in true 3D
      const spots = [
        N, [-N[0], -N[1], -N[2]],
        T, [-T[0], -T[1], -T[2]],
        B, [-B[0], -B[1], -B[2]],
      ];
      for (const sAxis of spots) {
        fillSphericalCap(pt.x, pt.y, r, sAxis, 0.13, '#d1342c', targetCtx);
      }

      // Live English / Draw / Follow chalk indicator while aiming idle
      if (!activeSim && Math.hypot(spinX, spinY) > 0.08) {
        const dotX = pt.x + (spinX * r * 0.44);
        const dotY = pt.y - (spinY * r * 0.44);
        targetCtx.beginPath();
        targetCtx.arc(dotX, dotY, Math.max(1.8, r * 0.15), 0, Math.PI * 2);
        targetCtx.fillStyle = 'rgba(37, 99, 235, 0.88)';
        targetCtx.strokeStyle = '#ffffff';
        targetCtx.lineWidth = 1;
        targetCtx.fill();
        targetCtx.stroke();
      }
    }

    // Studio 3D spherical lighting & subtle cloth bounce shading over all faces/caps
    const shadeGrad = targetCtx.createRadialGradient(
      pt.x - r * 0.34,
      pt.y - r * 0.36,
      r * 0.12,
      pt.x + r * 0.08,
      pt.y + r * 0.1,
      r * 1.06
    );
    shadeGrad.addColorStop(0, 'rgba(255, 255, 255, 0.11)');
    shadeGrad.addColorStop(0.48, 'rgba(0, 0, 0, 0)');
    shadeGrad.addColorStop(0.82, 'rgba(0, 0, 0, 0.24)');
    shadeGrad.addColorStop(1, 'rgba(0, 0, 0, 0.5)');
    targetCtx.fillStyle = shadeGrad;
    targetCtx.fillRect(pt.x - r, pt.y - r, r * 2, r * 2);

    // Subtle glossy overhead light-box reflection (phenolic resin clearcoat)
    targetCtx.beginPath();
    targetCtx.ellipse(pt.x - r * 0.34, pt.y - r * 0.36, r * 0.22, r * 0.11, -Math.PI / 4, 0, Math.PI * 2);
    targetCtx.fillStyle = r < 8.5 ? 'rgba(255, 255, 255, 0.36)' : 'rgba(255, 255, 255, 0.48)';
    targetCtx.fill();

    // Subtle crisp rim sheen on lower-right curve
    targetCtx.beginPath();
    targetCtx.arc(pt.x, pt.y, r - 0.5, 0.15 * Math.PI, 0.42 * Math.PI);
    targetCtx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    targetCtx.lineWidth = 0.8;
    targetCtx.stroke();

    targetCtx.restore();
  }

  function renderBallsCache(balls) {
    if (ballsCache.width !== canvas.width || ballsCache.height !== canvas.height) {
      ballsCache.width = canvas.width;
      ballsCache.height = canvas.height;
    }
    ballsCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ballsCtx.clearRect(0, 0, width, height);
    for (const b of balls) {
      if (b.potted || b.id === 0) continue;
      drawBall(b, 1, 1, ballsCtx);
    }
  }

  function drawAimAndCue(cue, balls) {
    if (!gameState || gameState.phase === 'over' || !cue || cue.potted) return;

    const st = STUDIO_THEMES[studioTheme] || STUDIO_THEMES.obsidian;
    const isPlacing = gameState.phase === 'place' && gameState.ballInHand;

    // Behind-head-string shaded placement zone when breaking / break foul
    if (isPlacing && gameState.ballInHandBehindHead) {
      const a = worldToCanvas(0, 0);
      const b = worldToCanvas(HEAD_X, TABLE_H);
      ctx.save();
      ctx.fillStyle = 'rgba(216, 184, 120, 0.08)';
      ctx.fillRect(
        Math.min(a.x, b.x),
        Math.min(a.y, b.y),
        Math.abs(b.x - a.x),
        Math.abs(b.y - a.y)
      );
      ctx.restore();
    }

    // Cue-ball-in-hand placement halo
    if (isPlacing && canInteract) {
      const cp = worldToCanvas(cue.x, cue.y);
      const pr = BALL_R * scale * 1.45;
      const pulse = 1 + Math.sin(performance.now() * 0.006) * 0.08;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cp.x, cp.y, pr * pulse, 0, Math.PI * 2);
      ctx.strokeStyle = placeValid ? st.placeOk : st.placeBad;
      ctx.lineWidth = 2.2;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.restore();
    }

    // Legal Target Subtle Halo (only when aiming & player's turn)
    if (canInteract && !gameState.isBreak) {
      const pulse = 0.45 + 0.25 * Math.sin(performance.now() * 0.0045);
      for (const b of balls) {
        if (b.potted || !isLegalTargetBall(gameState, b.id, gameState.turnSeat)) continue;
        const bp = worldToCanvas(b.x, b.y);
        ctx.save();
        ctx.beginPath();
        ctx.arc(bp.x, bp.y, BALL_R * scale * 1.24, 0, Math.PI * 2);
        ctx.strokeStyle = b.id === 8 ? `rgba(216, 184, 120, ${pulse + 0.2})` : `rgba(255, 255, 255, ${pulse * 0.5})`;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Pocket Call Reticles for 8-ball
    if (canInteract && needsPocketCall(gameState, gameState.turnSeat)) {
      const t = performance.now() * 0.005;
      POCKETS.forEach((pk) => {
        const pt = worldToCanvas(pk.x, pk.y);
        const selected = gameState.calledPocket === pk.id;
        const hovered = hoverPocketId === pk.id;
        const r = (pk.r + 12) * scale * (selected ? 1.05 : 1 + Math.sin(t) * 0.05);
        ctx.save();
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        ctx.strokeStyle = selected ? '#38d399' : hovered ? '#f6d37a' : 'rgba(216, 184, 120, 0.72)';
        ctx.lineWidth = selected ? 3 : 2;
        if (!selected) ctx.setLineDash([6, 5]);
        ctx.stroke();
        if (selected) {
          ctx.fillStyle = 'rgba(56, 211, 153, 0.16)';
          ctx.fill();
        }
        ctx.restore();
      });
    }

    // Aim Raycast Preview (shown whenever not actively animating, memoized while aiming)
    const aimKey = `${gameState?.seq ?? -1}:${cue.x}:${cue.y}:${aimAngle}:${spinY}`;
    let preview;
    if (!activeSim && draggingMode !== 'place' && aimKey === cachedAimKey) {
      preview = cachedAimPreview;
    } else {
      preview = computeAimPreview(balls, aimAngle, spinY);
      cachedAimKey = aimKey;
      cachedAimPreview = preview;
    }
    if (preview) {
      const cp = worldToCanvas(preview.cueX, preview.cueY);
      const gp = worldToCanvas(preview.ghostX, preview.ghostY);

      let isFoulTarget = false;
      if (preview.kind === 'ball' && !gameState.isBreak) {
        isFoulTarget = !isLegalTargetBall(gameState, preview.hitBallId, gameState.turnSeat);
      }

      ctx.save();
      // Main Cue Aim Line
      ctx.beginPath();
      ctx.moveTo(cp.x, cp.y);
      ctx.lineTo(gp.x, gp.y);
      ctx.strokeStyle = isFoulTarget ? st.aimFoul : st.aimValid;
      ctx.lineWidth = Math.max(1.3, 2 * scale * 1.1);
      ctx.setLineDash([7, 6]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Ghost Ball Circle
      const br = BALL_R * scale;
      ctx.beginPath();
      ctx.arc(gp.x, gp.y, br, 0, Math.PI * 2);
      ctx.strokeStyle = isFoulTarget ? st.aimFoul : st.aimValid;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      if (preview.kind === 'ball') {
        if (isFoulTarget) {
          // Cross mark inside ghost ball for illegal target
          const xr = br * 0.45;
          ctx.beginPath();
          ctx.moveTo(gp.x - xr, gp.y - xr);
          ctx.lineTo(gp.x + xr, gp.y + xr);
          ctx.moveTo(gp.x + xr, gp.y - xr);
          ctx.lineTo(gp.x - xr, gp.y + xr);
          ctx.strokeStyle = st.aimFoul;
          ctx.lineWidth = 2;
          ctx.stroke();
        } else {
          // Object Ball Projected Split Line
          const hp = worldToCanvas(preview.hitX, preview.hitY);
          const ep = worldToCanvas(preview.objEndX, preview.objEndY);
          ctx.beginPath();
          ctx.moveTo(hp.x, hp.y);
          ctx.lineTo(ep.x, ep.y);
          ctx.strokeStyle = st.aimObject;
          ctx.lineWidth = Math.max(1.8, 2.6 * scale * 1.1);
          ctx.stroke();

          // Cue Ball Tangent / Spin Deflection Hint
          if (preview.cuePostLen > 0) {
            const defEnd = worldToCanvas(
              preview.ghostX + preview.cuePostX * preview.cuePostLen,
              preview.ghostY + preview.cuePostY * preview.cuePostLen
            );
            ctx.beginPath();
            ctx.moveTo(gp.x, gp.y);
            ctx.lineTo(defEnd.x, defEnd.y);
            ctx.strokeStyle = st.aimCueDeflect;
            ctx.lineWidth = 1.3;
            ctx.setLineDash([4, 4]);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }
      } else if (preview.kind === 'rail') {
        const bp = worldToCanvas(preview.bankEndX, preview.bankEndY);
        ctx.beginPath();
        ctx.moveTo(gp.x, gp.y);
        ctx.lineTo(bp.x, bp.y);
        ctx.strokeStyle = preview.nearPocket ? st.aimFoul : st.aimCueDeflect;
        ctx.lineWidth = 1.3;
        ctx.setLineDash([4, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.restore();
    }

    // Custom Tournament Inlaid Pool Cue Stick
    if (canInteract || strikeAnim > 0) {
      const cp = worldToCanvas(cue.x, cue.y);
      const ca = worldAngleToCanvas(aimAngle);
      const pullOffsetWorld = strikeAnim > 0
        ? -Math.sin(strikeAnim * Math.PI) * 18
        : pullPower * 195;
      const tipDist = (BALL_R + 14 + pullOffsetWorld) * scale;
      const cueLen = 820 * scale;
      const tipW = Math.max(2.3, 4.5 * scale);
      const buttW = Math.max(4.8, 11.2 * scale);

      ctx.save();
      ctx.translate(cp.x, cp.y);
      ctx.rotate(ca + Math.PI); // Stick extends behind cue ball

      // Side English visual tip offset
      const sideOffset = spinX * BALL_R * 0.42 * scale;
      ctx.translate(tipDist, sideOffset);

      // Dynamic cloth shadow underneath cue
      ctx.save();
      ctx.translate(4 * scale, 9 * scale);
      ctx.beginPath();
      ctx.moveTo(0, -tipW * 0.5);
      ctx.lineTo(cueLen, -buttW * 0.52);
      ctx.lineTo(cueLen, buttW * 0.52);
      ctx.lineTo(0, tipW * 0.5);
      ctx.closePath();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
      ctx.fill();
      ctx.restore();

      // Chalked blue tip + red fiber pad + ivory ferrule
      ctx.fillStyle = '#2563eb';
      ctx.beginPath();
      ctx.roundRect(0, -tipW * 0.5, 5 * scale, tipW, [2 * scale, 0, 0, 2 * scale]);
      ctx.fill();
      ctx.fillStyle = '#b91c1c';
      ctx.fillRect(5 * scale, -tipW * 0.51, 2 * scale, tipW * 1.02);
      ctx.fillStyle = '#f6f1e4';
      ctx.fillRect(7 * scale, -tipW * 0.52, 12 * scale, tipW * 1.04);

      // Canadian hard-rock maple shaft
      const shaftLen = cueLen * 0.47;
      const shaftGrad = ctx.createLinearGradient(0, -buttW * 0.5, 0, buttW * 0.5);
      shaftGrad.addColorStop(0, '#f7e5c3');
      shaftGrad.addColorStop(0.45, '#e2bd85');
      shaftGrad.addColorStop(1, '#ae7f44');
      ctx.beginPath();
      ctx.moveTo(19 * scale, -tipW * 0.52);
      ctx.lineTo(shaftLen, -buttW * 0.36);
      ctx.lineTo(shaftLen, buttW * 0.36);
      ctx.lineTo(19 * scale, tipW * 0.52);
      ctx.closePath();
      ctx.fillStyle = shaftGrad;
      ctx.fill();

      // Phenolic collar + brushed brass joint ring
      ctx.fillStyle = '#141312';
      ctx.fillRect(shaftLen, -buttW * 0.37, 4 * scale, buttW * 0.74);
      ctx.fillStyle = '#e2c588';
      ctx.fillRect(shaftLen + 4 * scale, -buttW * 0.38, 6 * scale, buttW * 0.76);
      ctx.fillStyle = '#141312';
      ctx.fillRect(shaftLen + 10 * scale, -buttW * 0.38, 4 * scale, buttW * 0.76);

      // Rosewood & ebony spliced forearm + butt
      const buttStart = shaftLen + 14 * scale;
      const buttGrad = ctx.createLinearGradient(0, -buttW * 0.5, 0, buttW * 0.5);
      buttGrad.addColorStop(0, '#5a2d1d');
      buttGrad.addColorStop(0.35, '#2b1610');
      buttGrad.addColorStop(0.7, '#18110f');
      buttGrad.addColorStop(1, '#3b1d14');
      ctx.beginPath();
      ctx.moveTo(buttStart, -buttW * 0.38);
      ctx.lineTo(cueLen, -buttW * 0.5);
      ctx.lineTo(cueLen, buttW * 0.5);
      ctx.lineTo(buttStart, buttW * 0.38);
      ctx.closePath();
      ctx.fillStyle = buttGrad;
      ctx.fill();

      // Mother-of-pearl point inlays along forearm
      const inlayX = buttStart + (cueLen - buttStart) * 0.22;
      const inlayLen = 46 * scale;
      ctx.fillStyle = 'rgba(246, 236, 212, 0.78)';
      ctx.beginPath();
      ctx.moveTo(inlayX, 0);
      ctx.lineTo(inlayX + inlayLen * 0.5, -buttW * 0.14);
      ctx.lineTo(inlayX + inlayLen, 0);
      ctx.lineTo(inlayX + inlayLen * 0.5, buttW * 0.14);
      ctx.closePath();
      ctx.fill();

      // Textured Irish linen wrap grip + brass butt cap + rubber bumper
      const wrapStart = buttStart + (cueLen - buttStart) * 0.44;
      const wrapLen = (cueLen - buttStart) * 0.34;
      ctx.fillStyle = 'rgba(12, 12, 14, 0.78)';
      ctx.fillRect(wrapStart, -buttW * 0.46, wrapLen, buttW * 0.92);
      ctx.fillStyle = '#d8b878';
      ctx.fillRect(cueLen - 16 * scale, -buttW * 0.49, 7 * scale, buttW * 0.98);
      ctx.fillStyle = '#0c0c0e';
      ctx.fillRect(cueLen - 9 * scale, -buttW * 0.48, 9 * scale, buttW * 0.96);

      ctx.restore();
    }
  }

  function updateBallOrientationsFromSim(prevPositions) {
    if (!activeSim) return;
    for (const b of activeSim.balls) {
      if (b.potted) continue;
      const prev = prevPositions.get(b.id);
      if (!prev) continue;
      const dx = b.x - prev.x;
      const dy = b.y - prev.y;
      const spinStepX = dx + (b.sx || 0) * (1 / 60) * 1.45;
      const spinStepY = dy + (b.sy || 0) * (1 / 60) * 1.45;
      const dist = Math.hypot(spinStepX, spinStepY);
      let q = orientations.get(b.id) || createBallOrientation(b.id);

      if (dist >= 0.03) {
        const angle = dist / BALL_R;
        const wx = -spinStepY / dist;
        const wy = spinStepX / dist;
        q = rotateQuatAxisAngle(q, wx, wy, 0, angle);
      }

      if (Math.abs(b.sideSpin || 0) > 1.5) {
        const zAngle = ((b.sideSpin * (1 / 60) * 1.25) / BALL_R);
        q = rotateQuatAxisAngle(q, 0, 0, 1, zAngle);
      }

      orientations.set(b.id, q);
    }
  }

  function spawnPocketParticles(wx, wy, color) {
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 40 + Math.random() * 90;
      particles.push({
        x: wx,
        y: wy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 1,
        color,
      });
    }
  }

  function renderFrame(ts) {
    if (disposed) return;
    rafId = 0;
    const now = typeof ts === 'number' ? ts : performance.now();
    if (tableDirty) renderTableCache();

    let settledCb = null;
    // Advance active physics playback at fixed 60 Hz real-time cadence
    if (activeSim) {
      const STEP_MS = 1000 / 60;
      if (!lastSimTs) {
        lastSimTs = now;
        simAccum = STEP_MS;
      } else {
        const dt = Math.min(50, Math.max(0, now - lastSimTs));
        lastSimTs = now;
        if (simAccum < STEP_MS && dt >= 14.5 && dt <= 19.5 && simAccum + dt >= STEP_MS - 2) {
          simAccum = STEP_MS;
        } else {
          simAccum += dt;
        }
      }

      let steps = 0;
      while (simAccum >= STEP_MS && steps < 3 && activeSim) {
        simAccum -= STEP_MS;
        steps += 1;
        const prevPositions = new Map();
        for (const b of activeSim.balls) prevPositions.set(b.id, { x: b.x, y: b.y });

        const stillMoving = stepSimulationFrame(activeSim, {
          onBallHit: (intensity) => callbacks.onSound?.('ball', intensity),
          onRail: (intensity) => callbacks.onSound?.('rail', intensity),
          onPocket: (ballId, pk) => {
            callbacks.onSound?.('pocket', 1);
            const sp = BALL_COLORS[ballId] || BALL_COLORS[0];
            dropAnims.push({ id: ballId, x: pk.x, y: pk.y, t: 0 });
            spawnPocketParticles(pk.x, pk.y, ballId === 0 ? '#f05a52' : sp.base);
          },
        });
        updateBallOrientationsFromSim(prevPositions);

        if (!stillMoving) {
          activeSim = null;
          lastSimTs = 0;
          simAccum = 0;
          ballsEpoch += 1;
          settledCb = animCallback;
          animCallback = null;
          break;
        }
      }
    } else {
      lastSimTs = 0;
      simAccum = 0;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(tableCache, 0, 0, width, height);

    // Draw pocket drop shrinking animations
    for (let i = dropAnims.length - 1; i >= 0; i--) {
      const d = dropAnims[i];
      d.t += 0.085;
      if (d.t >= 1) {
        dropAnims.splice(i, 1);
      } else {
        drawBall({ id: d.id, x: d.x, y: d.y }, 1 - d.t * 0.55, 1 - d.t);
      }
    }

    const balls = activeSim ? activeSim.balls : (gameState?.balls || []);
    const cue = balls.find((b) => b.id === 0);

    // Draw object balls (cached offscreen when stationary), cue ball on top
    if (!activeSim && balls.length) {
      const nextKey = `${metricsVer}:${ballsEpoch}:${gameState?.seq ?? -1}:${balls.length}`;
      if (nextKey !== ballsCacheKey) {
        ballsCacheKey = nextKey;
        renderBallsCache(balls);
      }
      ctx.drawImage(ballsCache, 0, 0, width, height);
    } else {
      for (const b of balls) {
        if (b.potted || b.id === 0) continue;
        drawBall(b);
      }
    }
    if (cue && !cue.potted) {
      drawBall(cue);
    }

    if (!activeSim) {
      drawAimAndCue(cue, balls);
    }

    // Particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * (1 / 60);
      p.y += p.vy * (1 / 60);
      p.life -= 0.045;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      const pt = worldToCanvas(p.x, p.y);
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, Math.max(1.5, 3.2 * scale), 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.restore();
    }

    // Transient Callout Banner on Table
    if (bannerTimer > 0 && bannerText) {
      bannerTimer -= 1;
      const alpha = Math.min(1, bannerTimer / 18);
      ctx.save();
      ctx.globalAlpha = alpha;
      const boxW = Math.min(width * 0.78, 320);
      const boxH = 38;
      const bx = (width - boxW) * 0.5;
      const by = Math.max(16, originY + 14);
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, boxH, 12);
      ctx.fillStyle = 'rgba(10, 12, 18, 0.82)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(216, 184, 120, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#f6f3eb';
      ctx.font = '600 13px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(bannerText, width * 0.5, by + boxH * 0.5 + 0.5);
      ctx.restore();
    }

    if (strikeAnim > 0) {
      strikeAnim = Math.max(0, strikeAnim - 0.14);
    }

    if (settledCb) settledCb();

    const needsFastLoop =
      Boolean(activeSim) ||
      dropAnims.length > 0 ||
      particles.length > 0 ||
      bannerTimer > 0 ||
      strikeAnim > 0 ||
      draggingMode !== null;

    if (needsFastLoop) {
      scheduleRender();
    } else if (
      canInteract &&
      gameState &&
      gameState.phase !== 'over' &&
      ((gameState.phase === 'place' && gameState.ballInHand) ||
        !gameState.isBreak ||
        needsPocketCall(gameState, gameState.turnSeat))
    ) {
      if (!idleTimerId) {
        idleTimerId = setTimeout(() => {
          idleTimerId = 0;
          scheduleRender();
        }, 64);
      }
    }
  }

  function pointerToCanvas(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      cx: e.clientX - rect.left,
      cy: e.clientY - rect.top,
    };
  }

  function hitTestPocket(wx, wy) {
    for (const pk of POCKETS) {
      if (Math.hypot(wx - pk.x, wy - pk.y) <= pk.r + 48) {
        return pk.id;
      }
    }
    return null;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!canInteract || activeSim || !gameState || gameState.phase === 'over') return;
    const { cx, cy } = pointerToCanvas(e);
    const { x: wx, y: wy } = canvasToWorld(cx, cy);

    // Check pocket call click when shooting 8-ball
    if (needsPocketCall(gameState, gameState.turnSeat)) {
      const pkId = hitTestPocket(wx, wy);
      if (pkId !== null) {
        callbacks.onCallPocket?.(pkId);
        return;
      }
    }

    const cue = gameState.balls.find((b) => b.id === 0);
    if (!cue || cue.potted) return;

    activePointerId = e.pointerId;
    canvas.setPointerCapture(e.pointerId);

    if (gameState.phase === 'place' && gameState.ballInHand) {
      const distCue = Math.hypot(wx - cue.x, wy - cue.y);
      if (distCue <= BALL_R * 2.8) {
        draggingMode = 'place';
        placeValid = true;
        scheduleRender();
        return;
      }
    }

    draggingMode = 'aim';
    const ptrAngle = Math.atan2(wy - cue.y, wx - cue.x);
    const distFromCue = Math.hypot(wx - cue.x, wy - cue.y);
    if (distFromCue > BALL_R * 1.4) {
      aimAngle = q4(ptrAngle);
      callbacks.onAimChange?.(aimAngle);
    }
    dragStartAngle = aimAngle;
    dragLastPointerAngle = ptrAngle;
    scheduleRender();
  });

  canvas.addEventListener('pointermove', (e) => {
    const { cx, cy } = pointerToCanvas(e);
    const { x: wx, y: wy } = canvasToWorld(cx, cy);

    const prevHover = hoverPocketId;
    if (canInteract && !activeSim && gameState && needsPocketCall(gameState, gameState.turnSeat)) {
      hoverPocketId = hitTestPocket(wx, wy);
    } else {
      hoverPocketId = null;
    }
    if (hoverPocketId !== prevHover) scheduleRender();

    if (e.pointerId !== activePointerId || !draggingMode || !gameState) return;
    const cue = gameState.balls.find((b) => b.id === 0);
    if (!cue) return;

    if (draggingMode === 'place') {
      const maxX = gameState.ballInHandBehindHead ? HEAD_X : TABLE_W - BALL_R - 3;
      const nx = clamp(wx, BALL_R + 3, maxX);
      const ny = clamp(wy, BALL_R + 3, TABLE_H - BALL_R - 3);
      placeValid = isValidCuePlacement(gameState.balls, nx, ny, {
        behindHead: gameState.ballInHandBehindHead,
      });
      if (placeValid) {
        cue.x = q4(nx);
        cue.y = q4(ny);
      }
      scheduleRender();
      return;
    }

    if (draggingMode === 'aim') {
      const ptrAngle = Math.atan2(wy - cue.y, wx - cue.x);
      const delta = normalizeAngle(ptrAngle - dragLastPointerAngle);
      dragLastPointerAngle = ptrAngle;
      // Precision scaling when pointer is closer to cue ball
      const dist = Math.hypot(wx - cue.x, wy - cue.y);
      const damp = dist < 140 ? 0.45 : 1.0;
      dragStartAngle = normalizeAngle(dragStartAngle + delta * damp);
      aimAngle = q4(dragStartAngle);
      callbacks.onAimChange?.(aimAngle);
      scheduleRender();
    }
  });

  function finishPointer(e) {
    if (e.pointerId !== activePointerId) return;
    if (draggingMode === 'place' && gameState) {
      const cue = gameState.balls.find((b) => b.id === 0);
      if (cue) callbacks.onPlaceCue?.(cue.x, cue.y);
      placeValid = true;
    }
    draggingMode = null;
    activePointerId = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch {}
    scheduleRender();
  }

  canvas.addEventListener('pointerup', finishPointer);
  canvas.addEventListener('pointercancel', finishPointer);

  const ro = new ResizeObserver(() => rebuildMetrics());
  ro.observe(container);
  rebuildMetrics();

  return {
    syncState(nextState, opts = {}) {
      gameState = nextState;
      canInteract = Boolean(opts.canInteract);

      if (typeof opts.spinX === 'number') spinX = opts.spinX;
      if (typeof opts.spinY === 'number') spinY = opts.spinY;

      // Auto-point toward nearest legal ball on turn change when idle
      if (opts.autoAim && gameState && gameState.phase !== 'over') {
        const cue = gameState.balls.find((b) => b.id === 0);
        if (cue && !cue.potted) {
          let best = null;
          let bestD = Infinity;
          for (const b of gameState.balls) {
            if (b.potted || !isLegalTargetBall(gameState, b.id, gameState.turnSeat)) continue;
            const d = Math.hypot(b.x - cue.x, b.y - cue.y);
            if (d < bestD) { bestD = d; best = b; }
          }
          if (best) {
            aimAngle = q4(Math.atan2(best.y - cue.y, best.x - cue.x));
            callbacks.onAimChange?.(aimAngle);
          }
        }
      }

      if (opts.animateShot && opts.animateShot.seq !== lastAnimatedSeq) {
        lastAnimatedSeq = opts.animateShot.seq;
        const shot = opts.animateShot;
        aimAngle = shot.params.angle;
        spinX = shot.params.spinX || 0;
        spinY = shot.params.spinY || 0;
        strikeAnim = 1;
        lastSimTs = 0;
        simAccum = 0;
        activeSim = createSimulation(shot.beforeBalls);
        launchShotOnSim(activeSim, shot.params);
        callbacks.onSound?.('cue', shot.params.power);
        animCallback = typeof opts.onShotSettled === 'function' ? opts.onShotSettled : null;
      } else if (!activeSim) {
        ballsEpoch += 1;
      }
      scheduleRender();
    },

    setAimAngle(a) {
      aimAngle = q4(normalizeAngle(a));
      scheduleRender();
    },

    nudgeAim(deltaRad) {
      aimAngle = q4(normalizeAngle(aimAngle + deltaRad));
      scheduleRender();
      return aimAngle;
    },

    getAimAngle() {
      return aimAngle;
    },

    setSpin(x, y) {
      spinX = x;
      spinY = y;
      scheduleRender();
    },

    setPullPower(p) {
      pullPower = clamp(p, 0, 1);
      scheduleRender();
    },

    showCallout(text) {
      bannerText = String(text || '').slice(0, 48);
      bannerTimer = 110;
      scheduleRender();
    },

    setStudioTheme(t) {
      studioTheme = t === 'alabaster' ? 'alabaster' : 'obsidian';
      tableDirty = true;
      scheduleRender();
    },

    setFeltTheme(f) {
      if (FELT_THEMES[f]) {
        feltTheme = f;
        tableDirty = true;
        scheduleRender();
      }
    },

    isAnimating() {
      return Boolean(activeSim);
    },

    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      if (idleTimerId) {
        clearTimeout(idleTimerId);
        idleTimerId = 0;
      }
      ro.disconnect();
    },
  };
}
