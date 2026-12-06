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
    railOuter: '#1b1613',
    railInner: '#2c211b',
    railHi: 'rgba(255, 255, 255, 0.12)',
    railShadow: 'rgba(0, 0, 0, 0.65)',
    brass: '#d8b878',
    brassDark: '#7a5d29',
    diamond: '#e8d4a2',
    pocketWell: '#07080b',
    pocketRim: '#221c18',
    aimValid: 'rgba(248, 245, 238, 0.90)',
    aimFoul: 'rgba(240, 90, 82, 0.92)',
    aimObject: 'rgba(232, 200, 132, 0.88)',
    aimCueDeflect: 'rgba(255, 255, 255, 0.44)',
    placeOk: '#38d399',
    placeBad: '#f05a52',
  },
  alabaster: {
    railOuter: '#5b3c28',
    railInner: '#704b33',
    railHi: 'rgba(255, 255, 255, 0.28)',
    railShadow: 'rgba(25, 16, 10, 0.35)',
    brass: '#c99e52',
    brassDark: '#7d5a20',
    diamond: '#f7efd9',
    pocketWell: '#100c0a',
    pocketRim: '#3f2a1d',
    aimValid: 'rgba(255, 252, 245, 0.92)',
    aimFoul: 'rgba(244, 82, 74, 0.94)',
    aimObject: 'rgba(255, 224, 140, 0.92)',
    aimCueDeflect: 'rgba(255, 255, 255, 0.48)',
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
  let rafId = 0;
  let disposed = false;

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
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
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

    // Outer table shadow
    tctx.save();
    tctx.shadowColor = st.railShadow;
    tctx.shadowBlur = Math.max(18, railPx * 0.55);
    tctx.shadowOffsetY = Math.max(4, railPx * 0.14);
    tctx.beginPath();
    tctx.roundRect(outerX, outerY, outerW, outerH, cornerR);
    tctx.fillStyle = st.railOuter;
    tctx.fill();
    tctx.restore();

    // Multi-tone cabinet wood / slate frame
    tctx.save();
    tctx.beginPath();
    tctx.roundRect(outerX, outerY, outerW, outerH, cornerR);
    const frameGrad = tctx.createLinearGradient(outerX, outerY, outerX + outerW, outerY + outerH);
    frameGrad.addColorStop(0, st.railInner);
    frameGrad.addColorStop(0.5, st.railOuter);
    frameGrad.addColorStop(1, st.railInner);
    tctx.fillStyle = frameGrad;
    tctx.fill();

    // Inner bevel & top highlight
    tctx.strokeStyle = st.railHi;
    tctx.lineWidth = 1.25;
    tctx.stroke();

    // Recessed slate pocket trim ring
    const trimPad = railPx * 0.28;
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

    // Brass corner & side castings
    const drawCornerBracket = (wx, wy, sx, sy) => {
      const pt = worldToCanvas(wx, wy);
      const sz = railPx * 0.72;
      tctx.save();
      tctx.translate(pt.x, pt.y);
      const brassGrad = tctx.createLinearGradient(-sz, -sz, sz, sz);
      brassGrad.addColorStop(0, st.brass);
      brassGrad.addColorStop(0.55, st.brassDark);
      brassGrad.addColorStop(1, st.brass);
      tctx.fillStyle = brassGrad;
      tctx.beginPath();
      tctx.arc(0, 0, sz * 0.62, 0, Math.PI * 2);
      tctx.fill();
      tctx.restore();
    };
    POCKETS.forEach((pk) => drawCornerBracket(pk.x, pk.y, 1, 1));

    // Championship Felt Surface
    tctx.beginPath();
    tctx.rect(feltX - 2, feltY - 2, feltW + 4, feltH + 4);
    const feltGrad = tctx.createRadialGradient(
      feltX + feltW * 0.5,
      feltY + feltH * 0.5,
      Math.min(feltW, feltH) * 0.08,
      feltX + feltW * 0.5,
      feltY + feltH * 0.5,
      Math.max(feltW, feltH) * 0.75
    );
    feltGrad.addColorStop(0, ft.feltTop);
    feltGrad.addColorStop(0.58, ft.feltMid);
    feltGrad.addColorStop(1, ft.feltEdge);
    tctx.fillStyle = feltGrad;
    tctx.fill();

    // Subtle overhead billiard lamp sheen
    tctx.fillStyle = ft.feltGlow;
    tctx.fillRect(feltX, feltY, feltW, feltH);

    // Subtle Cushion Strips (beveled felt cushions along the 6 segments)
    const cushDepth = railPx * 0.25;
    const cCut = 70 * scale;
    const sCut = 58 * scale;

    const drawCushionBand = (x1, y1, x2, y2, nx, ny) => {
      const a = worldToCanvas(x1, y1);
      const b = worldToCanvas(x2, y2);
      const cnx = portrait ? ny : nx;
      const cny = portrait ? -nx : ny;
      tctx.beginPath();
      tctx.moveTo(a.x, a.y);
      tctx.lineTo(b.x, b.y);
      tctx.lineTo(b.x - cnx * cushDepth + (b.x - a.x === 0 ? 0 : Math.sign(a.x - b.x) * cushDepth * 0.35), b.y - cny * cushDepth + (b.y - a.y === 0 ? 0 : Math.sign(a.y - b.y) * cushDepth * 0.35));
      tctx.lineTo(a.x - cnx * cushDepth + (b.x - a.x === 0 ? 0 : Math.sign(b.x - a.x) * cushDepth * 0.35), a.y - cny * cushDepth + (b.y - a.y === 0 ? 0 : Math.sign(b.y - a.y) * cushDepth * 0.35));
      tctx.closePath();
      const cg = tctx.createLinearGradient(
        a.x,
        a.y,
        a.x - cnx * cushDepth,
        a.y - cny * cushDepth
      );
      cg.addColorStop(0, ft.cushionHi);
      cg.addColorStop(1, ft.cushionLo);
      tctx.fillStyle = cg;
      tctx.fill();
      tctx.strokeStyle = 'rgba(0,0,0,0.34)';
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

    // Foot Spot & Head Spot
    [worldToCanvas(FOOT_X, CENTER_Y), worldToCanvas(HEAD_X, CENTER_Y)].forEach((sp) => {
      tctx.beginPath();
      tctx.arc(sp.x, sp.y, Math.max(2.5, 5.5 * scale), 0, Math.PI * 2);
      tctx.fillStyle = ft.line;
      tctx.fill();
    });

    // Subtle Center Break Box / Triangle Apex Guide
    const footTop = worldToCanvas(FOOT_X, CENTER_Y - 115);
    const footBot = worldToCanvas(FOOT_X, CENTER_Y + 115);
    tctx.beginPath();
    tctx.moveTo(footTop.x, footTop.y);
    tctx.lineTo(footBot.x, footBot.y);
    tctx.strokeStyle = 'rgba(255,255,255,0.06)';
    tctx.lineWidth = 1;
    tctx.stroke();

    // Rail Diamond Sights (3 per half long rail, 3 on each short rail)
    const sightOffset = RAIL_MARGIN * 0.62;
    const drawDiamond = (wx, wy) => {
      const pt = worldToCanvas(wx, wy);
      const r = Math.max(2.2, railPx * 0.09);
      tctx.save();
      tctx.translate(pt.x, pt.y);
      tctx.rotate(Math.PI / 4);
      tctx.fillStyle = st.diamond;
      tctx.globalAlpha = 0.85;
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

    // 6 Pocket Wells
    POCKETS.forEach((pk) => {
      const pt = worldToCanvas(pk.x, pk.y);
      const r = pk.r * scale;

      // Outer leather rim
      tctx.beginPath();
      tctx.arc(pt.x, pt.y, r + Math.max(3, 7 * scale), 0, Math.PI * 2);
      tctx.fillStyle = st.pocketRim;
      tctx.fill();

      // Deep drop well
      const wellGrad = tctx.createRadialGradient(pt.x, pt.y, r * 0.18, pt.x, pt.y, r);
      wellGrad.addColorStop(0, '#020203');
      wellGrad.addColorStop(0.76, st.pocketWell);
      wellGrad.addColorStop(1, 'rgba(0,0,0,0.92)');
      tctx.beginPath();
      tctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      tctx.fillStyle = wellGrad;
      tctx.fill();

      // Subtle inner pocket ring
      tctx.strokeStyle = 'rgba(255,255,255,0.08)';
      tctx.lineWidth = 1;
      tctx.stroke();
    });

    tctx.restore();
    void cCut;
    void sCut;
  }

  function fillSphericalCap(cx, cy, r, axis, radiusAngle, fillStyle) {
    const ax = axis[0], ay = axis[1], az = axis[2];
    const sinA = Math.sin(radiusAngle);
    if (az <= -sinA - 0.02) return;
    const cosA = Math.cos(radiusAngle);

    // Orthonormal tangent basis (U, V) perpendicular to axis
    let ux, uy, uz;
    if (Math.abs(az) < 0.9) {
      ux = -ay;
      uy = ax;
      uz = 0;
    } else {
      ux = 0;
      uy = -az;
      uz = ay;
    }
    const uLen = Math.hypot(ux, uy, uz) || 1;
    ux /= uLen; uy /= uLen; uz /= uLen;

    const vx = ay * uz - az * uy;
    const vy = az * ux - ax * uz;
    const vz = ax * uy - ay * ux;

    const STEPS = 28;
    ctx.beginPath();
    for (let i = 0; i <= STEPS; i++) {
      const phi = (i / STEPS) * Math.PI * 2;
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      let px = cosA * ax + sinA * (cp * ux + sp * vx);
      let py = cosA * ay + sinA * (cp * uy + sp * vy);
      const pz = cosA * az + sinA * (cp * uz + sp * vz);
      if (pz < 0) {
        const len = Math.hypot(px, py) || 1;
        px /= len;
        py /= len;
      }
      const sx = cx + px * r;
      const sy = cy + py * r;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }

  function mapVecToView(v) {
    return portrait ? [v[1], -v[0], v[2]] : v;
  }

  function drawBall(b, rScale = 1, alpha = 1) {
    const pt = worldToCanvas(b.x, b.y);
    const r = BALL_R * scale * rScale;
    const spec = BALL_COLORS[b.id] || BALL_COLORS[0];
    const q = orientations.get(b.id) || createBallOrientation(b.id);
    const basisWorld = quatToBasis(q);
    const T = mapVecToView(basisWorld.T);
    const B = mapVecToView(basisWorld.B);
    const N = mapVecToView(basisWorld.N);

    ctx.save();
    ctx.globalAlpha = alpha;

    // Overhead light ground shadow (radiates away from center of table)
    const lx = (b.x - TABLE_W * 0.5) * 0.014;
    const ly = (b.y - TABLE_H * 0.5) * 0.014;
    const sh = worldToCanvas(b.x + lx + 3.5, b.y + ly + 4.5);
    ctx.beginPath();
    ctx.ellipse(sh.x, sh.y, r * 1.04, r * 0.96, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.fill();

    // Clip sphere
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
    ctx.clip();

    const bGrad = ctx.createRadialGradient(pt.x - r * 0.28, pt.y - r * 0.3, r * 0.06, pt.x, pt.y, r * 1.12);
    bGrad.addColorStop(0, spec.hi);
    bGrad.addColorStop(0.28, spec.base);
    bGrad.addColorStop(0.76, spec.base);
    bGrad.addColorStop(1, spec.shade);
    ctx.fillStyle = bGrad;
    ctx.fillRect(pt.x - r, pt.y - r, r * 2, r * 2);

    if (spec.stripe) {
      // Polar ivory caps strictly < pi/4 (0.66 rad) guarantee rich equatorial stripe & zero horizon inversion
      const capAngle = 0.66;
      fillSphericalCap(pt.x, pt.y, r, B, capAngle, '#f8f4ea');
      fillSphericalCap(pt.x, pt.y, r, [-B[0], -B[1], -B[2]], capAngle, '#f8f4ea');
    }

    if (b.id !== 0) {
      // Draw opposing number medallions (+N and -N) with true 3D spherical foreshortening
      const faces = [
        { F: N, R: T, D: B },
        { F: [-N[0], -N[1], -N[2]], R: [-T[0], -T[1], -T[2]], D: B },
      ];
      for (const face of faces) {
        const fz = face.F[2];
        if (fz <= -0.26) continue;
        fillSphericalCap(pt.x, pt.y, r, face.F, 0.38, '#fbf9f3');

        if (fz > 0.2 && r > 6) {
          ctx.save();
          ctx.globalAlpha = alpha * Math.min(1, (fz - 0.2) / 0.22);
          ctx.translate(pt.x + face.F[0] * r, pt.y + face.F[1] * r);
          ctx.transform(face.R[0], face.R[1], face.D[0], face.D[1], 0, 0);
          ctx.fillStyle = '#121318';
          ctx.font = `700 ${Math.max(6.5, Math.round(r * 0.48))}px "Plus Jakarta Sans", system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(b.id), 0, 0.4);
          ctx.restore();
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
        fillSphericalCap(pt.x, pt.y, r, sAxis, 0.14, '#d1342c');
      }

      // Live English / Draw / Follow chalk indicator while aiming idle
      if (!activeSim && Math.hypot(spinX, spinY) > 0.08) {
        const dotX = pt.x + (spinX * r * 0.44);
        const dotY = pt.y - (spinY * r * 0.44);
        ctx.beginPath();
        ctx.arc(dotX, dotY, Math.max(1.8, r * 0.15), 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(37, 99, 235, 0.88)';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.fill();
        ctx.stroke();
      }
    }

    // Studio 3D spherical lighting & rim shading over all faces/caps
    const shadeGrad = ctx.createRadialGradient(
      pt.x - r * 0.34,
      pt.y - r * 0.36,
      r * 0.14,
      pt.x + r * 0.06,
      pt.y + r * 0.08,
      r * 1.08
    );
    shadeGrad.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
    shadeGrad.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
    shadeGrad.addColorStop(0.84, 'rgba(0, 0, 0, 0.22)');
    shadeGrad.addColorStop(1, 'rgba(0, 0, 0, 0.46)');
    ctx.fillStyle = shadeGrad;
    ctx.fillRect(pt.x - r, pt.y - r, r * 2, r * 2);

    // Subtle glossy overhead light reflection (clean crescent, never mistaken for a 2nd dot)
    ctx.beginPath();
    ctx.ellipse(pt.x - r * 0.34, pt.y - r * 0.36, r * 0.19, r * 0.1, -Math.PI / 4, 0, Math.PI * 2);
    ctx.fillStyle = r < 8.5 ? 'rgba(255, 255, 255, 0.34)' : 'rgba(255, 255, 255, 0.44)';
    ctx.fill();

    ctx.restore();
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

    // Aim Raycast Preview (shown whenever not actively animating)
    const preview = computeAimPreview(balls, aimAngle, spinY);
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

    // Pro Cue Stick
    if (canInteract || strikeAnim > 0) {
      const cp = worldToCanvas(cue.x, cue.y);
      const ca = worldAngleToCanvas(aimAngle);
      const pullOffsetWorld = strikeAnim > 0
        ? -Math.sin(strikeAnim * Math.PI) * 18
        : pullPower * 195;
      const tipDist = (BALL_R + 14 + pullOffsetWorld) * scale;
      const cueLen = 780 * scale;
      const tipW = Math.max(2.2, 4.4 * scale);
      const buttW = Math.max(4.5, 10.5 * scale);

      ctx.save();
      ctx.translate(cp.x, cp.y);
      ctx.rotate(ca + Math.PI); // Stick extends behind cue ball

      // Side English visual tip offset
      const sideOffset = spinX * BALL_R * 0.42 * scale;
      ctx.translate(tipDist, sideOffset);

      // Soft cue shadow
      ctx.save();
      ctx.translate(0, 7 * scale);
      ctx.beginPath();
      ctx.moveTo(0, -tipW * 0.5);
      ctx.lineTo(cueLen, -buttW * 0.5);
      ctx.lineTo(cueLen, buttW * 0.5);
      ctx.lineTo(0, tipW * 0.5);
      ctx.closePath();
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.fill();
      ctx.restore();

      // Blue Chalked Tip + Ivory Ferrule
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(0, -tipW * 0.5, 5 * scale, tipW);
      ctx.fillStyle = '#f4efe2';
      ctx.fillRect(5 * scale, -tipW * 0.52, 12 * scale, tipW * 1.04);

      // Maple Shaft
      const shaftLen = cueLen * 0.48;
      const shaftGrad = ctx.createLinearGradient(0, -buttW * 0.5, 0, buttW * 0.5);
      shaftGrad.addColorStop(0, '#f3dcb5');
      shaftGrad.addColorStop(0.5, '#dfb87f');
      shaftGrad.addColorStop(1, '#b6894c');
      ctx.beginPath();
      ctx.moveTo(17 * scale, -tipW * 0.52);
      ctx.lineTo(shaftLen, -buttW * 0.36);
      ctx.lineTo(shaftLen, buttW * 0.36);
      ctx.lineTo(17 * scale, tipW * 0.52);
      ctx.closePath();
      ctx.fillStyle = shaftGrad;
      ctx.fill();

      // Brass Joint Ring
      ctx.fillStyle = '#d8b878';
      ctx.fillRect(shaftLen, -buttW * 0.37, 8 * scale, buttW * 0.74);

      // Ebony / Walnut Inlaid Butt
      const buttGrad = ctx.createLinearGradient(0, -buttW * 0.5, 0, buttW * 0.5);
      buttGrad.addColorStop(0, '#3a241b');
      buttGrad.addColorStop(0.5, '#191311');
      buttGrad.addColorStop(1, '#2b1b15');
      ctx.beginPath();
      ctx.moveTo(shaftLen + 8 * scale, -buttW * 0.37);
      ctx.lineTo(cueLen, -buttW * 0.5);
      ctx.lineTo(cueLen, buttW * 0.5);
      ctx.lineTo(shaftLen + 8 * scale, buttW * 0.37);
      ctx.closePath();
      ctx.fillStyle = buttGrad;
      ctx.fill();

      // Wrap accent
      ctx.fillStyle = 'rgba(216, 184, 120, 0.65)';
      ctx.fillRect(cueLen - 16 * scale, -buttW * 0.49, 6 * scale, buttW * 0.98);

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

  function renderFrame() {
    if (disposed) return;
    if (tableDirty) renderTableCache();

    // Advance active physics playback
    if (activeSim) {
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
        const doneCb = animCallback;
        animCallback = null;
        if (doneCb) doneCb();
      }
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

    // Draw object balls first, cue ball on top
    for (const b of balls) {
      if (b.potted || b.id === 0) continue;
      drawBall(b);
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

    rafId = requestAnimationFrame(renderFrame);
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
  });

  canvas.addEventListener('pointermove', (e) => {
    const { cx, cy } = pointerToCanvas(e);
    const { x: wx, y: wy } = canvasToWorld(cx, cy);

    if (canInteract && !activeSim && gameState && needsPocketCall(gameState, gameState.turnSeat)) {
      hoverPocketId = hitTestPocket(wx, wy);
    } else {
      hoverPocketId = null;
    }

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
  }

  canvas.addEventListener('pointerup', finishPointer);
  canvas.addEventListener('pointercancel', finishPointer);

  const ro = new ResizeObserver(() => rebuildMetrics());
  ro.observe(container);
  rebuildMetrics();
  rafId = requestAnimationFrame(renderFrame);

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
        activeSim = createSimulation(shot.beforeBalls);
        launchShotOnSim(activeSim, shot.params);
        callbacks.onSound?.('cue', shot.params.power);
        animCallback = typeof opts.onShotSettled === 'function' ? opts.onShotSettled : null;
      }
    },

    setAimAngle(a) {
      aimAngle = q4(normalizeAngle(a));
    },

    nudgeAim(deltaRad) {
      aimAngle = q4(normalizeAngle(aimAngle + deltaRad));
      return aimAngle;
    },

    getAimAngle() {
      return aimAngle;
    },

    setSpin(x, y) {
      spinX = x;
      spinY = y;
    },

    setPullPower(p) {
      pullPower = clamp(p, 0, 1);
    },

    showCallout(text) {
      bannerText = String(text || '').slice(0, 48);
      bannerTimer = 110;
    },

    setStudioTheme(t) {
      studioTheme = t === 'alabaster' ? 'alabaster' : 'obsidian';
      tableDirty = true;
    },

    setFeltTheme(f) {
      if (FELT_THEMES[f]) {
        feltTheme = f;
        tableDirty = true;
      }
    },

    isAnimating() {
      return Boolean(activeSim);
    },

    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
    },
  };
}
