import {
  COLORS,
  GOAL_STEP,
  HOME_COORDS,
  SAFE_TRACK_INDICES,
  START_TRACK_INDICES,
  STAR_TRACK_INDICES,
  TRACK_COORDS,
  YARD_COORDS,
  computeMovePath,
  globalTrackIndex,
  stepToGrid,
} from './engine.js';

const THEMES = {
  obsidian: {
    frameOuter: '#171a24',
    frameInner: '#0d1017',
    frameBevelHi: 'rgba(255, 255, 255, 0.14)',
    frameBevelLo: 'rgba(0, 0, 0, 0.72)',
    brassLine: 'rgba(94, 168, 255, 0.36)',
    well: '#090b10',
    tileTop: '#1e2330',
    tileBot: '#181c27',
    tileAltTop: '#242a39',
    tileAltBot: '#1d222f',
    tileEdgeHi: 'rgba(255, 255, 255, 0.085)',
    tileLine: 'rgba(0, 0, 0, 0.48)',
    safeTileTop: '#292521',
    safeTileBot: '#211d19',
    safeTileBorder: 'rgba(94, 168, 255, 0.36)',
    yardInner: '#10131b',
    dockTop: '#080a0f',
    dockRim: 'rgba(255, 255, 255, 0.12)',
    dockShadow: 'rgba(0, 0, 0, 0.78)',
    starStroke: 'rgba(232, 212, 168, 0.85)',
    starFill: 'rgba(94, 168, 255, 0.20)',
    centerBg: '#10131b',
    medallion: '#5ea8ff',
    medallionDark: '#8b6e38',
    focusRing: '#f6efe0',
    captureRing: '#ff5d55',
    shadow: 'rgba(0, 0, 0, 0.58)',
    plaqueBg: 'rgba(15, 18, 26, 0.92)',
    plaqueText: '#f3efe6',
  },
  alabaster: {
    frameOuter: '#ffffff',
    frameInner: '#f4efe4',
    frameBevelHi: 'rgba(255, 255, 255, 0.95)',
    frameBevelLo: 'rgba(35, 28, 18, 0.16)',
    brassLine: 'rgba(37, 99, 235, 0.34)',
    well: '#e5dfd1',
    tileTop: '#ffffff',
    tileBot: '#f8f4eb',
    tileAltTop: '#fbf8f1',
    tileAltBot: '#efe9dc',
    tileEdgeHi: 'rgba(255, 255, 255, 0.95)',
    tileLine: 'rgba(42, 34, 24, 0.13)',
    safeTileTop: '#faf3e4',
    safeTileBot: '#f1e6cf',
    safeTileBorder: 'rgba(37, 99, 235, 0.42)',
    yardInner: '#fdfcf8',
    dockTop: '#e3dccd',
    dockRim: 'rgba(42, 34, 24, 0.15)',
    dockShadow: 'rgba(42, 34, 24, 0.2)',
    starStroke: 'rgba(130, 96, 40, 0.82)',
    starFill: 'rgba(37, 99, 235, 0.20)',
    centerBg: '#fcfaf4',
    medallion: '#2563eb',
    medallionDark: '#785722',
    focusRing: '#1b1814',
    captureRing: '#dc3b34',
    shadow: 'rgba(28, 22, 14, 0.28)',
    plaqueBg: 'rgba(253, 252, 248, 0.95)',
    plaqueText: '#1c1a17',
  },
};

const START_DIRECTIONS = {
  0: 0,
  13: Math.PI / 2,
  26: Math.PI,
  39: -Math.PI / 2,
};

const HOME_DIRECTIONS = [0, Math.PI / 2, Math.PI, -Math.PI / 2];

const YARD_QUADS = [
  { col: 0, row: 0 },
  { col: 9, row: 0 },
  { col: 9, row: 9 },
  { col: 0, row: 9 },
];

const PIP_LAYOUTS = {
  1: [[16, 16]],
  2: [[9.5, 9.5], [22.5, 22.5]],
  3: [[9.5, 9.5], [16, 16], [22.5, 22.5]],
  4: [[9.5, 9.5], [22.5, 9.5], [9.5, 22.5], [22.5, 22.5]],
  5: [[9.5, 9.5], [22.5, 9.5], [16, 16], [9.5, 22.5], [22.5, 22.5]],
  6: [[9.5, 8.5], [22.5, 8.5], [9.5, 16], [22.5, 16], [9.5, 23.5], [22.5, 23.5]],
};

export function renderDieSvg(value, { highlight = false } = {}) {
  const pips = PIP_LAYOUTS[value];
  if (!pips) {
    return `<svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
      <rect x="3" y="3" width="26" height="26" rx="7" fill="none" stroke="currentColor" stroke-opacity="0.24" stroke-width="1.4"/>
      <circle cx="11" cy="16" r="1.7" fill="currentColor" opacity="0.45"/>
      <circle cx="16" cy="16" r="1.7" fill="currentColor" opacity="0.75"/>
      <circle cx="21" cy="16" r="1.7" fill="currentColor" opacity="0.45"/>
    </svg>`;
  }
  const dots = pips
    .map(([x, y]) => {
      const r = value === 1 ? 3.2 : 2.25;
      const accent = value === 1 || (value === 6 && highlight);
      const fill = accent ? 'var(--gold, var(--accent, #5ea8ff))' : 'currentColor';
      return `<circle cx="${x}" cy="${y + 0.4}" r="${r}" fill="rgba(0,0,0,0.22)"/><circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
    })
    .join('');
  return `<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
    <rect x="2.5" y="2.5" width="27" height="27" rx="7" fill="none" stroke="currentColor" stroke-opacity="${highlight ? '0.35' : '0.14'}" stroke-width="1.2"/>
    ${dots}
  </svg>`;
}

const CUBE_PIPS = {
  1: [4],
  2: [2, 6],
  3: [2, 4, 6],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

export function renderDie3d(value = null, { highlight = false, spinning = false } = {}) {
  const face = value >= 1 && value <= 6 ? value : 0;
  const sides = [1, 2, 3, 4, 5, 6]
    .map((n) => {
      const set = new Set(CUBE_PIPS[n]);
      let cells = '';
      for (let i = 0; i < 9; i++) {
        cells += set.has(i)
          ? `<span class="dpip${n === 1 ? ' p1' : n === 6 ? ' p6' : ''}"></span>`
          : '<span></span>';
      }
      return `<span class="die-side f${n}">${cells}</span>`;
    })
    .join('');
  return `<span class="die-scene" aria-hidden="true"><span class="die-cube${spinning ? ' spinning' : ''}${highlight ? ' is-six' : ''}" data-face="${spinning ? 0 : face}">${sides}</span></span>`;
}

function hexToRgba(hex, alpha) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, rad);
  } else {
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
  }
  ctx.closePath();
}

function drawCompassStar(ctx, cx, cy, outerR, innerR, points = 8) {
  ctx.beginPath();
  const total = points * 2;
  for (let i = 0; i < total; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / points;
    const r = i % 2 === 0 ? outerR : i % 4 === 2 ? outerR * 0.62 : innerR;
    const x = cx + Math.cos(ang) * r;
    const y = cy + Math.sin(ang) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawChevron(ctx, cx, cy, size, angle) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(-size * 0.34, -size * 0.42);
  ctx.lineTo(size * 0.26, 0);
  ctx.lineTo(-size * 0.34, size * 0.42);
  ctx.stroke();
  ctx.restore();
}

const STACK_OFFSETS = {
  1: [[0, 0]],
  2: [[-0.19, -0.13], [0.19, 0.13]],
  3: [[0, -0.2], [-0.19, 0.15], [0.19, 0.15]],
  4: [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]],
};

export function createLudoBoard2D(container, { onPawnClick, onCenterClick } = {}) {
  const canvas = document.createElement('canvas');
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.touchAction = 'manipulation';
  container.innerHTML = '';
  container.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  const boardCache = document.createElement('canvas');
  const boardCtx = boardCache.getContext('2d');
  const reducedMotion = Boolean(
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );

  let themeName = 'obsidian';
  let state = null;
  let legalMoves = [];
  let canInteract = false;
  let viewerSeatIdx = null;
  let hoveredPawnKey = null;

  let width = 360;
  let height = 360;
  let dpr = 1;
  let metrics = { ox: 0, oy: 0, boardSize: 360, gridOriginX: 0, gridOriginY: 0, cell: 24 };
  let boardCacheKey = '';

  let activeAnim = null;
  let ripples = [];
  let sparks = [];
  let hitTargets = [];
  let rafId = 0;
  let idleTimerId = 0;
  let disposed = false;

  function computeMetrics() {
    const size = Math.max(180, Math.floor(Math.min(width, height)));
    const pad = Math.max(10, Math.round(size * 0.038));
    const gridSize = size - pad * 2;
    const cell = gridSize / 15;
    const ox = Math.round((width - size) / 2);
    const oy = Math.round((height - size) / 2);
    metrics = {
      ox,
      oy,
      boardSize: size,
      pad,
      gridSize,
      gridOriginX: ox + pad,
      gridOriginY: oy + pad,
      cell,
    };
  }

  function resize() {
    if (disposed) return;
    const rect = container.getBoundingClientRect();
    width = Math.max(180, rect.width || container.clientWidth || 360);
    height = Math.max(180, rect.height || container.clientHeight || 360);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    boardCacheKey = '';
    computeMetrics();
    draw();
  }

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  ro?.observe(container);
  window.addEventListener('resize', resize);

  function gridToPx(col, row) {
    return {
      x: metrics.gridOriginX + (col + 0.5) * metrics.cell,
      y: metrics.gridOriginY + (row + 0.5) * metrics.cell,
    };
  }

  function spawnRipple(col, row, colorCss, withSparks = false) {
    if (reducedMotion) return;
    const now = performance.now();
    ripples.push({ col, row, colorCss, startMs: now, durMs: 560 });
    if (withSparks) {
      for (let i = 0; i < 8; i++) {
        sparks.push({
          col,
          row,
          colorCss,
          ang: (i * Math.PI) / 4 + 0.2,
          dist: 0.55 + (i % 2) * 0.25,
          startMs: now,
          durMs: 480,
        });
      }
    }
    ensureLoop();
  }

  function setStudioTheme(next) {
    themeName = next === 'alabaster' ? 'alabaster' : 'obsidian';
    draw();
  }

  function syncState(nextState, nextLegal = [], opts = {}) {
    state = nextState;
    legalMoves = Array.isArray(nextLegal) ? nextLegal : [];
    if (opts.canInteract !== undefined) canInteract = Boolean(opts.canInteract);
    if (opts.viewerSeatIdx !== undefined) viewerSeatIdx = opts.viewerSeatIdx;

    if (opts.animateMove) {
      const m = opts.animateMove;
      const points = computeMovePath(m.colorIdx, m.pawnIdx, m.fromStep, m.toStep);
      activeAnim = {
        colorIdx: m.colorIdx,
        pawnIdx: m.pawnIdx,
        points,
        startMs: performance.now(),
        stepMs: reducedMotion ? 45 : m.fromStep < 0 ? 210 : 116,
        lastTickedStep: -1,
        onHopStep: opts.onHopStep || null,
        finishCol: points[points.length - 1][0],
        finishRow: points[points.length - 1][1],
        finishColor: COLORS[m.colorIdx]?.css || '#5ea8ff',
        capturedOrGoal: Boolean(m.capturesCount > 0 || m.reachedGoal),
      };
    }

    ensureLoop();
    draw();
  }

  function ensureLoop() {
    if (disposed) return;
    const hasActiveAnim = Boolean(activeAnim) || ripples.length > 0 || sparks.length > 0;
    const hasIdlePulse =
      !reducedMotion && canInteract && (state?.phase === 'roll' || legalMoves.length > 0);
    if (!hasActiveAnim && !hasIdlePulse) return;

    if (hasActiveAnim && idleTimerId) {
      clearTimeout(idleTimerId);
      idleTimerId = 0;
    }
    if (rafId || (!hasActiveAnim && idleTimerId)) return;

    const tick = () => {
      if (disposed) return;
      rafId = 0;
      draw();
      const keepActive = Boolean(activeAnim) || ripples.length > 0 || sparks.length > 0;
      const keepIdle =
        !reducedMotion && canInteract && (state?.phase === 'roll' || legalMoves.length > 0);
      if (keepActive) {
        rafId = requestAnimationFrame(tick);
      } else if (keepIdle && !idleTimerId) {
        idleTimerId = setTimeout(() => {
          idleTimerId = 0;
          if (!disposed && !rafId) rafId = requestAnimationFrame(tick);
        }, 48);
      }
    };

    if (hasActiveAnim) {
      rafId = requestAnimationFrame(tick);
    } else {
      idleTimerId = setTimeout(() => {
        idleTimerId = 0;
        if (!disposed && !rafId) rafId = requestAnimationFrame(tick);
      }, 48);
    }
  }

  function hasCaptureAt(colorIdx, toStep) {
    if (!state?.players) return false;
    const targetTrack = globalTrackIndex(colorIdx, toStep);
    if (targetTrack === null || SAFE_TRACK_INDICES.has(targetTrack)) return false;
    for (const opp of state.players) {
      if (opp.colorIdx === colorIdx) continue;
      for (let i = 0; i < 4; i++) {
        if (globalTrackIndex(opp.colorIdx, opp.pawns[i]) === targetTrack) return true;
      }
    }
    return false;
  }

  function renderBoardCache(t, activeColorSet, turnColorIdx) {
    if (boardCache.width !== canvas.width || boardCache.height !== canvas.height) {
      boardCache.width = canvas.width;
      boardCache.height = canvas.height;
    }
    const bctx = boardCtx;
    const { ox, oy, boardSize, gridOriginX, gridOriginY, gridSize, cell } = metrics;

    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bctx.clearRect(0, 0, width, height);

    // 0. Architectural Tabletop Slab + Mitered Brass Inlay
    const outerR = cell * 0.92;
    const slabGrad = bctx.createLinearGradient(ox, oy, ox + boardSize, oy + boardSize);
    slabGrad.addColorStop(0, t.frameOuter);
    slabGrad.addColorStop(1, t.frameInner);
    drawRoundedRect(bctx, ox + 0.5, oy + 0.5, boardSize - 1, boardSize - 1, outerR);
    bctx.fillStyle = slabGrad;
    bctx.fill();
    bctx.lineWidth = 1.25;
    bctx.strokeStyle = t.frameBevelHi;
    bctx.stroke();

    // Fine inlaid brass perimeter rule + subtle corner accents
    const inset = Math.max(4, cell * 0.24);
    drawRoundedRect(bctx, ox + inset, oy + inset, boardSize - inset * 2, boardSize - inset * 2, outerR * 0.72);
    bctx.lineWidth = 1;
    bctx.strokeStyle = t.brassLine;
    bctx.stroke();

    // Recessed grid tray
    const wellPad = Math.max(2, cell * 0.12);
    drawRoundedRect(
      bctx,
      gridOriginX - wellPad,
      gridOriginY - wellPad,
      gridSize + wellPad * 2,
      gridSize + wellPad * 2,
      cell * 0.48
    );
    bctx.fillStyle = t.well;
    bctx.fill();
    bctx.lineWidth = 1;
    bctx.strokeStyle = t.frameBevelLo;
    bctx.stroke();

    // 1. 52-Square Outer Circuit
    const gap = Math.max(1.3, cell * 0.072);
    const tileR = Math.max(2.5, cell * 0.17);

    for (let i = 0; i < TRACK_COORDS.length; i++) {
      const [col, row] = TRACK_COORDS[i];
      const tx = gridOriginX + col * cell + gap * 0.5;
      const ty = gridOriginY + row * cell + gap * 0.5;
      const ts = cell - gap;

      const isStart = START_TRACK_INDICES.has(i);
      const isStar = STAR_TRACK_INDICES.has(i);
      const startColorIdx = isStart ? Math.floor(i / 13) : -1;

      drawRoundedRect(bctx, tx, ty, ts, ts, tileR);
      if (startColorIdx >= 0) {
        const sc = COLORS[startColorIdx];
        const gStart = bctx.createLinearGradient(tx, ty, tx, ty + ts);
        gStart.addColorStop(0, hexToRgba(sc.css, themeName === 'obsidian' ? 0.38 : 0.28));
        gStart.addColorStop(1, hexToRgba(sc.css, themeName === 'obsidian' ? 0.20 : 0.14));
        bctx.fillStyle = gStart;
        bctx.fill();
        bctx.lineWidth = 1.25;
        bctx.strokeStyle = hexToRgba(sc.css, 0.82);
        bctx.stroke();

        // Subtle inner start ring + directional chevron
        bctx.strokeStyle = themeName === 'obsidian' ? sc.hi : sc.rim;
        bctx.lineWidth = Math.max(1.7, cell * 0.082);
        bctx.lineCap = 'round';
        bctx.lineJoin = 'round';
        drawChevron(bctx, tx + ts / 2, ty + ts / 2, cell * 0.36, START_DIRECTIONS[i] || 0);
      } else {
        const tg = bctx.createLinearGradient(tx, ty, tx, ty + ts);
        if (isStar) {
          tg.addColorStop(0, t.safeTileTop);
          tg.addColorStop(1, t.safeTileBot);
        } else {
          const alt = i % 2 === 1;
          tg.addColorStop(0, alt ? t.tileAltTop : t.tileTop);
          tg.addColorStop(1, alt ? t.tileAltBot : t.tileBot);
        }
        bctx.fillStyle = tg;
        bctx.fill();

        bctx.lineWidth = 0.9;
        bctx.strokeStyle = isStar ? t.safeTileBorder : t.tileLine;
        bctx.stroke();

        bctx.beginPath();
        bctx.moveTo(tx + tileR, ty + 0.75);
        bctx.lineTo(tx + ts - tileR, ty + 0.75);
        bctx.strokeStyle = t.tileEdgeHi;
        bctx.stroke();

        if (isStar) {
          bctx.fillStyle = t.starFill;
          bctx.strokeStyle = t.starStroke;
          bctx.lineWidth = 1.05;
          drawCompassStar(bctx, tx + ts / 2, ty + ts / 2, cell * 0.29, cell * 0.11, 4);
          bctx.fill();
          bctx.stroke();
        }
      }
    }

    // 2. Home Corridors (steps 51..55 per color)
    for (let c = 0; c < 4; c++) {
      const colObj = COLORS[c];
      const activeSeat = activeColorSet.size === 0 || activeColorSet.has(c);

      for (let s = 0; s < 5; s++) {
        const [col, row] = HOME_COORDS[c][s];
        const tx = gridOriginX + col * cell + gap * 0.5;
        const ty = gridOriginY + row * cell + gap * 0.5;
        const ts = cell - gap;
        const depthBoost = 0.036 * s;
        const fillAlpha = activeSeat ? (themeName === 'obsidian' ? 0.24 + depthBoost : 0.17 + depthBoost) : 0.055;

        drawRoundedRect(bctx, tx, ty, ts, ts, tileR);
        bctx.fillStyle = hexToRgba(colObj.css, fillAlpha);
        bctx.fill();
        bctx.lineWidth = 1;
        bctx.strokeStyle = hexToRgba(colObj.css, activeSeat ? 0.56 : 0.14);
        bctx.stroke();

        if (activeSeat) {
          bctx.strokeStyle = hexToRgba(themeName === 'obsidian' ? colObj.hi : colObj.rim, 0.62);
          bctx.lineWidth = Math.max(1.25, cell * 0.058);
          bctx.lineCap = 'round';
          bctx.lineJoin = 'round';
          drawChevron(bctx, tx + ts / 2, ty + ts / 2, cell * 0.22, HOME_DIRECTIONS[c]);
        }
      }
    }

    // 3. Center Finish Shrine (3x3 jewel facets + finished-pawn pips + compass medallion base)
    const cx0 = gridOriginX + 6 * cell;
    const cy0 = gridOriginY + 6 * cell;
    const cs = cell * 3;
    const midX = cx0 + cs / 2;
    const midY = cy0 + cs / 2;

    const tris = [
      { c: 0, pts: [[cx0, cy0], [midX, midY], [cx0, cy0 + cs]], cx: cx0 + cs * 0.22, cy: midY },
      { c: 1, pts: [[cx0, cy0], [cx0 + cs, cy0], [midX, midY]], cx: midX, cy: cy0 + cs * 0.22 },
      { c: 2, pts: [[cx0 + cs, cy0], [cx0 + cs, cy0 + cs], [midX, midY]], cx: cx0 + cs * 0.78, cy: midY },
      { c: 3, pts: [[cx0, cy0 + cs], [cx0 + cs, cy0 + cs], [midX, midY]], cx: midX, cy: cy0 + cs * 0.78 },
    ];

    bctx.save();
    drawRoundedRect(bctx, cx0 + 0.5, cy0 + 0.5, cs - 1, cs - 1, cell * 0.28);
    bctx.clip();
    for (const tri of tris) {
      const isPresent = activeColorSet.size === 0 || activeColorSet.has(tri.c);
      const baseC = COLORS[tri.c];
      const triGrad = bctx.createLinearGradient(tri.pts[0][0], tri.pts[0][1], midX, midY);
      triGrad.addColorStop(
        0,
        hexToRgba(baseC.css, isPresent ? (themeName === 'obsidian' ? 0.52 : 0.38) : 0.08)
      );
      triGrad.addColorStop(
        1,
        hexToRgba(baseC.rim, isPresent ? (themeName === 'obsidian' ? 0.30 : 0.22) : 0.05)
      );
      bctx.beginPath();
      bctx.moveTo(tri.pts[0][0], tri.pts[0][1]);
      bctx.lineTo(tri.pts[1][0], tri.pts[1][1]);
      bctx.lineTo(tri.pts[2][0], tri.pts[2][1]);
      bctx.closePath();
      bctx.fillStyle = triGrad;
      bctx.fill();
      bctx.lineWidth = 1.3;
      bctx.strokeStyle = t.well;
      bctx.stroke();

      // Goal completion pips on each triangle
      const pObj = state?.players?.find((p) => p.colorIdx === tri.c);
      if (pObj) {
        const doneCount = pObj.pawns.filter((s) => s === GOAL_STEP).length;
        if (doneCount > 0) {
          const isHoriz = tri.c === 1 || tri.c === 3;
          const span = cell * 0.28;
          for (let d = 0; d < doneCount; d++) {
            const offset = (d - (doneCount - 1) / 2) * span;
            const px = tri.cx + (isHoriz ? offset : 0);
            const py = tri.cy + (isHoriz ? 0 : offset);
            bctx.beginPath();
            bctx.arc(px, py, cell * 0.1, 0, Math.PI * 2);
            bctx.fillStyle = t.medallion;
            bctx.fill();
            bctx.lineWidth = 0.8;
            bctx.strokeStyle = 'rgba(255,255,255,0.65)';
            bctx.stroke();
          }
        }
      }
    }
    bctx.restore();

    drawRoundedRect(bctx, cx0 + 0.5, cy0 + 0.5, cs - 1, cs - 1, cell * 0.28);
    bctx.lineWidth = 1.25;
    bctx.strokeStyle = t.brassLine;
    bctx.stroke();

    // Central compass medallion body
    const medR = cell * 0.46;
    bctx.beginPath();
    bctx.arc(midX, midY + 1.5, medR, 0, Math.PI * 2);
    bctx.fillStyle = t.shadow;
    bctx.fill();

    bctx.beginPath();
    bctx.arc(midX, midY, medR, 0, Math.PI * 2);
    bctx.fillStyle = t.centerBg;
    bctx.fill();
    bctx.lineWidth = 1.85;
    bctx.strokeStyle = t.medallion;
    bctx.stroke();

    bctx.beginPath();
    bctx.arc(midX, midY, medR * 0.78, 0, Math.PI * 2);
    bctx.lineWidth = 0.8;
    bctx.strokeStyle = hexToRgba(t.medallion, 0.48);
    bctx.stroke();

    bctx.fillStyle = t.medallion;
    drawCompassStar(bctx, midX, midY, medR * 0.58, medR * 0.16, 4);
    bctx.fill();

    // 4. Four Corner Sanctuaries
    for (let c = 0; c < 4; c++) {
      const quad = YARD_QUADS[c];
      const qx = gridOriginX + quad.col * cell + gap * 0.5;
      const qy = gridOriginY + quad.row * cell + gap * 0.5;
      const qs = cell * 6 - gap;
      const colObj = COLORS[c];
      const isPresent = activeColorSet.size === 0 || activeColorSet.has(c);
      const isTurn = turnColorIdx === c;

      const yg = bctx.createLinearGradient(qx, qy, qx + qs, qy + qs);
      yg.addColorStop(
        0,
        hexToRgba(colObj.css, isPresent ? (themeName === 'obsidian' ? (isTurn ? 0.30 : 0.21) : isTurn ? 0.22 : 0.15) : 0.04)
      );
      yg.addColorStop(
        1,
        hexToRgba(colObj.rim, isPresent ? (themeName === 'obsidian' ? (isTurn ? 0.18 : 0.11) : isTurn ? 0.13 : 0.08) : 0.02)
      );

      drawRoundedRect(bctx, qx, qy, qs, qs, cell * 0.5);
      bctx.fillStyle = yg;
      bctx.fill();

      if (isTurn) {
        bctx.save();
        bctx.shadowColor = hexToRgba(colObj.css, 0.42);
        bctx.shadowBlur = cell * 0.55;
        bctx.lineWidth = 2.1;
        bctx.strokeStyle = colObj.css;
        bctx.stroke();
        bctx.restore();
      } else {
        bctx.lineWidth = 1;
        bctx.strokeStyle = hexToRgba(colObj.css, isPresent ? 0.36 : 0.12);
        bctx.stroke();
      }

      // Inner framed courtyard
      const padIn = cell * 0.66;
      drawRoundedRect(bctx, qx + padIn, qy + padIn, qs - padIn * 2, qs - padIn * 2, cell * 0.38);
      bctx.fillStyle = t.yardInner;
      bctx.fill();
      bctx.lineWidth = 1;
      bctx.strokeStyle = isTurn ? hexToRgba(colObj.css, 0.65) : t.tileLine;
      bctx.stroke();

      // Subtle corner pin accents inside courtyard
      const yMidX = qx + qs / 2;
      const yMidY = qy + qs / 2;
      bctx.save();
      bctx.fillStyle = hexToRgba(colObj.css, isPresent ? (isTurn ? 0.32 : 0.2) : 0.07);
      drawCompassStar(bctx, yMidX, yMidY, cell * 0.34, cell * 0.14, 4);
      bctx.fill();
      bctx.restore();

      // 4 machined recessed sockets
      for (let pi = 0; pi < 4; pi++) {
        const [dc, dr] = YARD_COORDS[c][pi];
        const pos = gridToPx(dc, dr);
        const dockR = cell * 0.43;
        bctx.beginPath();
        bctx.arc(pos.x, pos.y, dockR, 0, Math.PI * 2);
        bctx.fillStyle = t.dockTop;
        bctx.fill();

        bctx.save();
        bctx.beginPath();
        bctx.arc(pos.x, pos.y, dockR, 0, Math.PI * 2);
        bctx.clip();
        bctx.beginPath();
        bctx.arc(pos.x, pos.y + dockR * 0.18, dockR * 0.96, 0, Math.PI * 2);
        bctx.lineWidth = 2.2;
        bctx.strokeStyle = t.dockShadow;
        bctx.stroke();
        bctx.restore();

        bctx.beginPath();
        bctx.arc(pos.x, pos.y, dockR, 0, Math.PI * 2);
        bctx.lineWidth = 1.1;
        bctx.strokeStyle = isPresent ? hexToRgba(colObj.css, isTurn ? 0.64 : 0.36) : t.dockRim;
        bctx.stroke();
      }
    }
  }

  function draw() {
    if (disposed || !ctx) return;
    const t = THEMES[themeName] || THEMES.obsidian;
    const { gridOriginX, gridOriginY, cell } = metrics;
    const now = performance.now();

    const activeColorSet = new Set((state?.players || []).map((p) => p.colorIdx));
    const turnColorIdx = state && state.phase !== 'over' ? (state.players[state.turnSeat]?.colorIdx ?? -1) : -1;
    const activeColorsKey = (state?.players || []).map((p) => p.colorIdx).join(',');
    const goalsKey = (state?.players || [])
      .map((p) => p.pawns.filter((s) => s === GOAL_STEP).length)
      .join(',');
    const nextCacheKey = `${themeName}:${width}x${height}:${dpr}:${turnColorIdx}:${activeColorsKey}:${goalsKey}`;
    if (nextCacheKey !== boardCacheKey) {
      boardCacheKey = nextCacheKey;
      renderBoardCache(t, activeColorSet, turnColorIdx);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(boardCache, 0, 0, width, height);

    // Dynamic roll-ready halo around center compass medallion
    if (canInteract && state?.phase === 'roll') {
      const midX = gridOriginX + 7.5 * cell;
      const midY = gridOriginY + 7.5 * cell;
      const medR = cell * 0.46;
      const rp = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(now * 0.0055);
      ctx.beginPath();
      ctx.arc(midX, midY, medR + cell * (0.14 + rp * 0.18), 0, Math.PI * 2);
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = hexToRgba(t.medallion, 0.28 + rp * 0.5);
      ctx.stroke();
    }

    // 4b. Impact Ripples & Capture/Goal Sparks
    if (ripples.length > 0) {
      ripples = ripples.filter((rp) => now - rp.startMs < rp.durMs);
      for (const rp of ripples) {
        const p = (now - rp.startMs) / rp.durMs;
        const pos = gridToPx(rp.col, rp.row);
        const radius = cell * (0.38 + p * 1.2);
        ctx.save();
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(1, (1 - p) * 3.4);
        ctx.strokeStyle = hexToRgba(rp.colorCss, (1 - p) * 0.78);
        ctx.stroke();
        ctx.restore();
      }
    }

    if (sparks.length > 0) {
      sparks = sparks.filter((sp) => now - sp.startMs < sp.durMs);
      for (const sp of sparks) {
        const p = (now - sp.startMs) / sp.durMs;
        const ease = 1 - Math.pow(1 - p, 2);
        const pos = gridToPx(sp.col, sp.row);
        const sx = pos.x + Math.cos(sp.ang) * cell * sp.dist * ease;
        const sy = pos.y + Math.sin(sp.ang) * cell * sp.dist * ease;
        ctx.save();
        ctx.globalAlpha = 1 - p;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(1.4, cell * 0.08 * (1 - p * 0.5)), 0, Math.PI * 2);
        ctx.fillStyle = sp.colorCss;
        ctx.fill();
        ctx.restore();
      }
    }

    // 4c. Destination Ghost Preview + Capture Crosshair for Hovered / Single Legal Move
    const previewMove = (() => {
      if (!canInteract || state?.phase !== 'move' || legalMoves.length === 0) return null;
      const curColor = state.players[state.turnSeat]?.colorIdx;
      if (hoveredPawnKey) {
        const found = legalMoves.find((m) => `${curColor}:${m.pawnIdx}` === hoveredPawnKey);
        if (found) return { ...found, colorIdx: curColor };
      }
      if (legalMoves.length === 1) {
        return { ...legalMoves[0], colorIdx: curColor };
      }
      return null;
    })();

    if (previewMove) {
      const [dc, dr] = stepToGrid(previewMove.colorIdx, previewMove.toStep, previewMove.pawnIdx);
      const destPx = gridToPx(dc, dr);
      const isCapture = hasCaptureAt(previewMove.colorIdx, previewMove.toStep);
      const isGoal = previewMove.toStep === GOAL_STEP;
      const colCss = isCapture ? t.captureRing : isGoal ? t.medallion : COLORS[previewMove.colorIdx]?.css || t.medallion;
      const pulsePreview = reducedMotion ? 0.75 : 0.55 + 0.45 * Math.sin(now * 0.008);

      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(destPx.x, destPx.y, cell * (isCapture ? 0.44 : 0.38), 0, Math.PI * 2);
      ctx.lineWidth = isCapture ? 2.4 : 2;
      ctx.strokeStyle = isCapture ? colCss : hexToRgba(colCss, 0.48 + 0.42 * pulsePreview);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(destPx.x, destPx.y, cell * 0.14, 0, Math.PI * 2);
      ctx.fillStyle = isCapture ? colCss : hexToRgba(colCss, 0.58 + 0.34 * pulsePreview);
      ctx.fill();
      ctx.restore();
    }

    // 5. Lathed Enamel Pawns
    hitTargets = [];
    if (state?.players) {
      const legalSet = new Set(legalMoves.map((m) => `${state.players[state.turnSeat]?.colorIdx}:${m.pawnIdx}`));

      let animPos = null;
      if (activeAnim) {
        const elapsed = now - activeAnim.startMs;
        const segments = Math.max(1, activeAnim.points.length - 1);
        const totalDur = segments * activeAnim.stepMs;
        if (elapsed >= totalDur) {
          if (activeAnim.capturedOrGoal) {
            spawnRipple(activeAnim.finishCol, activeAnim.finishRow, activeAnim.finishColor, true);
          }
          activeAnim = null;
        } else {
          const exact = elapsed / activeAnim.stepMs;
          const segIdx = Math.min(segments - 1, Math.floor(exact));
          const frac = exact - segIdx;
          if (segIdx !== activeAnim.lastTickedStep) {
            activeAnim.lastTickedStep = segIdx;
            if (segIdx > 0) activeAnim.onHopStep?.(segIdx);
          }
          const [c0, r0] = activeAnim.points[segIdx];
          const [c1, r1] = activeAnim.points[segIdx + 1];
          const ease = 0.5 - Math.cos(Math.PI * frac) / 2;
          const col = c0 + (c1 - c0) * ease;
          const row = r0 + (r1 - r0) * ease;
          const arc = Math.sin(Math.PI * frac);
          animPos = {
            key: `${activeAnim.colorIdx}:${activeAnim.pawnIdx}`,
            col,
            row,
            lift: arc * cell * 0.38,
            scale: 1 + arc * 0.17,
          };
        }
      }

      const cellGroups = new Map();
      const animatedItems = [];

      for (const player of state.players) {
        for (let pi = 0; pi < 4; pi++) {
          const step = player.pawns[pi];
          const key = `${player.colorIdx}:${pi}`;
          if (animPos && animPos.key === key) {
            animatedItems.push({ player, pawnIdx: pi, step, key, anim: animPos });
            continue;
          }
          const [gc, gr] = stepToGrid(player.colorIdx, step, pi);
          const groupId = step < 0 ? `y:${key}` : `${gc.toFixed(2)},${gr.toFixed(2)}`;
          if (!cellGroups.has(groupId)) cellGroups.set(groupId, []);
          cellGroups.get(groupId).push({ player, pawnIdx: pi, step, key, gc, gr });
        }
      }

      const drawOrder = [];
      for (const group of cellGroups.values()) {
        const count = group.length;
        const offsets = STACK_OFFSETS[Math.min(count, 4)] || STACK_OFFSETS[4];
        const stackScale = count > 1 ? 0.76 : 1;
        group.forEach((item, idx) => {
          const off = offsets[idx % offsets.length];
          const px = gridToPx(item.gc + off[0], item.gr + off[1]);
          const isLegal = canInteract && legalSet.has(item.key);
          drawOrder.push({
            ...item,
            x: px.x,
            y: px.y,
            scale: stackScale,
            lift: 0,
            isLegal,
          });
        });
      }

      for (const item of animatedItems) {
        const px = gridToPx(item.anim.col, item.anim.row);
        drawOrder.push({
          ...item,
          x: px.x,
          y: px.y,
          scale: item.anim.scale,
          lift: item.anim.lift,
          isLegal: false,
        });
      }

      drawOrder.sort((a, b) => Number(a.isLegal || a.lift > 0) - Number(b.isLegal || b.lift > 0));

      const pulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(now * 0.006);
      const isMovePhase = state.phase === 'move';
      const activeSeatColor = state.players[state.turnSeat]?.colorIdx;

      for (const item of drawOrder) {
        const colObj = COLORS[item.player.colorIdx];
        const baseR = cell * 0.35 * item.scale;
        const hovered = item.isLegal && hoveredPawnKey === item.key;
        const lift = item.lift + (item.isLegal ? cell * (hovered ? 0.11 : 0.06) : 0);
        const r = baseR * (item.isLegal ? (hovered ? 1.15 : 1.07) : 1);
        const py = item.y - lift;

        const dimNonLegal =
          canInteract &&
          isMovePhase &&
          item.player.colorIdx === activeSeatColor &&
          !item.isLegal &&
          item.step !== GOAL_STEP;

        ctx.save();
        if (dimNonLegal) ctx.globalAlpha = 0.52;

        // Soft studio cast shadow
        ctx.beginPath();
        ctx.ellipse(
          item.x + lift * 0.12,
          item.y + r * 0.22 + lift * 0.34,
          r * (0.98 + lift * 0.015),
          r * 0.84,
          0,
          0,
          Math.PI * 2
        );
        ctx.fillStyle = t.shadow;
        ctx.fill();

        // Segmented legal-move reticle
        if (item.isLegal) {
          const ringR = r + 3.4 + pulse * 2.2;
          ctx.save();
          ctx.translate(item.x, py);
          if (!reducedMotion) ctx.rotate(now * 0.0014);
          ctx.setLineDash([ringR * 0.52, ringR * 0.28]);
          ctx.beginPath();
          ctx.arc(0, 0, ringR, 0, Math.PI * 2);
          ctx.lineWidth = hovered ? 2.4 : 1.9;
          ctx.strokeStyle = t.focusRing;
          ctx.stroke();
          ctx.restore();
        }

        // Chamfered outer rim base
        ctx.beginPath();
        ctx.arc(item.x, py, r, 0, Math.PI * 2);
        ctx.fillStyle = colObj.rim;
        ctx.fill();

        // Enamel sculpted dome
        const grad = ctx.createRadialGradient(
          item.x - r * 0.32,
          py - r * 0.32,
          r * 0.08,
          item.x,
          py,
          r * 0.92
        );
        grad.addColorStop(0, colObj.hi);
        grad.addColorStop(0.46, colObj.css);
        grad.addColorStop(1, colObj.rim);
        ctx.beginPath();
        ctx.arc(item.x, py, r * 0.88, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();

        // Specular top-left arc highlight
        ctx.beginPath();
        ctx.arc(item.x, py, r * 0.78, Math.PI * 1.05, Math.PI * 1.65);
        ctx.lineWidth = Math.max(1.1, r * 0.085);
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
        ctx.stroke();

        // Precision machined collar
        ctx.beginPath();
        ctx.arc(item.x, py, r * 0.54, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(1, r * 0.09);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.44)';
        ctx.stroke();

        // Center cabochon jewel (solid warm brass once at goal)
        ctx.beginPath();
        ctx.arc(item.x, py, r * 0.24, 0, Math.PI * 2);
        ctx.fillStyle = item.step === GOAL_STEP ? t.medallion : 'rgba(255, 255, 255, 0.92)';
        ctx.fill();

        ctx.restore();

        if (item.isLegal) {
          hitTargets.push({
            colorIdx: item.player.colorIdx,
            pawnIdx: item.pawnIdx,
            cx: item.x,
            cy: py,
            r: Math.max(r * 1.48, cell * 0.6),
            key: item.key,
          });
        }
      }
    }

    // Subtle engraved corner plaque for local player in Duo view
    if (viewerSeatIdx !== null && state?.players?.[viewerSeatIdx]) {
      const vc = state.players[viewerSeatIdx].colorIdx;
      const quad = YARD_QUADS[vc];
      const pw = cell * 1.72;
      const ph = cell * 0.46;
      const px = gridOriginX + (quad.col + 3) * cell - pw / 2;
      const py = gridOriginY + (quad.row + (vc >= 2 ? 5.66 : 0.34)) * cell - ph / 2;
      ctx.save();
      drawRoundedRect(ctx, px, py, pw, ph, ph / 2);
      ctx.fillStyle = t.plaqueBg;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = hexToRgba(COLORS[vc].css, 0.75);
      ctx.stroke();

      ctx.font = `700 ${Math.max(8.5, Math.round(cell * 0.28))}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = t.plaqueText;
      ctx.fillText('VOUS', px + pw / 2, py + ph / 2 + 0.5);
      ctx.restore();
    }

    ctx.restore();
  }

  function pointerToLocal(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  function findHitPawn(pt) {
    let best = null;
    let bestDist = Infinity;
    for (const h of hitTargets) {
      const d = Math.hypot(pt.x - h.cx, pt.y - h.cy);
      if (d <= h.r && d < bestDist) {
        best = h;
        bestDist = d;
      }
    }
    return best;
  }

  function isCenterHit(pt) {
    const cx = metrics.gridOriginX + 7.5 * metrics.cell;
    const cy = metrics.gridOriginY + 7.5 * metrics.cell;
    return Math.hypot(pt.x - cx, pt.y - cy) <= metrics.cell * 1.45;
  }

  function handlePointerMove(e) {
    const pt = pointerToLocal(e);
    const hit = findHitPawn(pt);
    const nextKey = hit ? hit.key : null;
    if (nextKey !== hoveredPawnKey) {
      hoveredPawnKey = nextKey;
      draw();
    }
    const clickableCenter = canInteract && state?.phase === 'roll' && isCenterHit(pt);
    canvas.style.cursor = hit || clickableCenter ? 'pointer' : 'default';
  }

  function handlePointerDown(e) {
    if (e.isPrimary === false) return;
    if (e.button && e.button !== 0) return;
    const pt = pointerToLocal(e);
    const hit = findHitPawn(pt);
    if (hit) {
      onPawnClick?.(hit.colorIdx, hit.pawnIdx);
      return;
    }
    if (canInteract && state?.phase === 'roll' && isCenterHit(pt)) {
      onCenterClick?.();
    }
  }

  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerleave', () => {
    if (hoveredPawnKey !== null) {
      hoveredPawnKey = null;
      draw();
    }
    canvas.style.cursor = 'default';
  });
  canvas.addEventListener('pointerdown', handlePointerDown);

  resize();

  return {
    syncState,
    setStudioTheme,
    resize,
    dispose() {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (idleTimerId) {
        clearTimeout(idleTimerId);
        idleTimerId = 0;
      }
      ro?.disconnect();
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerdown', handlePointerDown);
      container.innerHTML = '';
    },
  };
}
