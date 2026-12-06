// Deterministic 2D 8-Ball Pool Physics Engine (WPA Table Geometry, Spin/English, Jaw Knuckles)

export const TABLE_W = 2000;
export const TABLE_H = 1000;
export const BALL_R = 23;
export const HEAD_X = 500;
export const FOOT_X = 1500;
export const CENTER_Y = 500;

export const MIN_SHOT_SPEED = 135;
export const MAX_SHOT_SPEED = 2480;

export const SUB_DT = 1 / 180;
export const SUBSTEPS_PER_FRAME = 3;
export const MAX_SIM_FRAMES = 60 * 14;

const RESTITUTION_BALL = 0.955;
const RESTITUTION_RAIL = 0.805;
const RESTITUTION_JAW = 0.72;
const ROLL_DECEL = 162; // Rolling cloth deceleration (world units / s^2)
const LINEAR_DAMP = 0.16; // Mild aerodynamic/nap drag
const SLIDE_GRIP = 960; // Cloth spin-to-velocity grip acceleration
const STOP_SPEED = 7.5;
const CIT_FACTOR = 0.042; // Collision-induced throw on oblique ball-ball hits

const CORNER_CUT = 70;
const SIDE_CUT = 58;

export const POCKETS = [
  { id: 0, x: -10, y: -10, r: 53, kind: 'corner', label: 'Haut gauche', short: 'HG' },
  { id: 1, x: 1000, y: -22, r: 52, kind: 'side', label: 'Milieu haut', short: 'MH' },
  { id: 2, x: 2010, y: -10, r: 53, kind: 'corner', label: 'Haut droite', short: 'HD' },
  { id: 3, x: -10, y: 1010, r: 53, kind: 'corner', label: 'Bas gauche', short: 'BG' },
  { id: 4, x: 1000, y: 1022, r: 52, kind: 'side', label: 'Milieu bas', short: 'MB' },
  { id: 5, x: 2010, y: 1010, r: 53, kind: 'corner', label: 'Bas droite', short: 'BD' },
];

export const WALL_SEGMENTS = [
  // 6 Main Cushions (isMainRail = true counts toward legal cushion contact)
  { x1: CORNER_CUT, y1: 0, x2: 1000 - SIDE_CUT, y2: 0, nx: 0, ny: 1, main: true },
  { x1: 1000 + SIDE_CUT, y1: 0, x2: TABLE_W - CORNER_CUT, y2: 0, nx: 0, ny: 1, main: true },
  { x1: CORNER_CUT, y1: TABLE_H, x2: 1000 - SIDE_CUT, y2: TABLE_H, nx: 0, ny: -1, main: true },
  { x1: 1000 + SIDE_CUT, y1: TABLE_H, x2: TABLE_W - CORNER_CUT, y2: TABLE_H, nx: 0, ny: -1, main: true },
  { x1: 0, y1: CORNER_CUT, x2: 0, y2: TABLE_H - CORNER_CUT, nx: 1, ny: 0, main: true },
  { x1: TABLE_W, y1: CORNER_CUT, x2: TABLE_W, y2: TABLE_H - CORNER_CUT, nx: -1, ny: 0, main: true },

  // Corner Pocket Flared Jaw Walls
  { x1: CORNER_CUT, y1: 0, x2: 12, y2: -54, main: false },
  { x1: 0, y1: CORNER_CUT, x2: -54, y2: 12, main: false },

  { x1: TABLE_W - CORNER_CUT, y1: 0, x2: TABLE_W - 12, y2: -54, main: false },
  { x1: TABLE_W, y1: CORNER_CUT, x2: TABLE_W + 54, y2: 12, main: false },

  { x1: CORNER_CUT, y1: TABLE_H, x2: 12, y2: TABLE_H + 54, main: false },
  { x1: 0, y1: TABLE_H - CORNER_CUT, x2: -54, y2: TABLE_H - 12, main: false },

  { x1: TABLE_W - CORNER_CUT, y1: TABLE_H, x2: TABLE_W - 12, y2: TABLE_H + 54, main: false },
  { x1: TABLE_W, y1: TABLE_H - CORNER_CUT, x2: TABLE_W + 54, y2: TABLE_H - 12, main: false },

  // Side Pocket Flared Jaw Walls
  { x1: 1000 - SIDE_CUT, y1: 0, x2: 956, y2: -62, main: false },
  { x1: 1000 + SIDE_CUT, y1: 0, x2: 1044, y2: -62, main: false },
  { x1: 1000 - SIDE_CUT, y1: TABLE_H, x2: 956, y2: TABLE_H + 62, main: false },
  { x1: 1000 + SIDE_CUT, y1: TABLE_H, x2: 1044, y2: TABLE_H + 62, main: false },
];

export function q4(v) {
  return Math.round(Number(v || 0) * 10000) / 10000;
}

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export function ballGroup(id) {
  if (id === 0) return 'cue';
  if (id === 8) return 'eight';
  if (id >= 1 && id <= 7) return 'solids';
  if (id >= 9 && id <= 15) return 'stripes';
  return 'unknown';
}

export function createInitialRack(rng = Math.random) {
  const solids = [1, 2, 3, 4, 5, 6, 7];
  const stripes = [9, 10, 11, 12, 13, 14, 15];

  const shuffle = (arr) => {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };

  const sPool = shuffle(solids);
  const stPool = shuffle(stripes);

  // Corner rules in official 8-ball: index 10 (back-left) and 14 (back-right) are opposite groups
  const cornerSolid = sPool.pop();
  const cornerStripe = stPool.pop();
  const swapCorners = rng() < 0.5;
  const remaining = shuffle([...sPool, ...stPool]);

  const rackIds = new Array(15).fill(0);
  rackIds[4] = 8; // 8-ball in center of triangle (row 2, col 1 -> index 4)
  rackIds[10] = swapCorners ? cornerStripe : cornerSolid;
  rackIds[14] = swapCorners ? cornerSolid : cornerStripe;
  rackIds[0] = remaining.pop(); // Apex ball on foot spot

  for (let i = 0; i < 15; i++) {
    if (rackIds[i] === 0) {
      rackIds[i] = remaining.pop();
    }
  }

  const balls = [
    {
      id: 0,
      x: HEAD_X - 95,
      y: CENTER_Y,
      potted: false,
      pocketId: null,
    },
  ];

  // Tight triangular packing with tiny 0.35 jitter gap so break explodes realistically without initial overlap
  const rowDx = BALL_R * Math.sqrt(3) + 0.55;
  const colDy = BALL_R * 2 + 0.65;
  let k = 0;
  for (let row = 0; row < 5; row++) {
    const x = FOOT_X + row * rowDx;
    const yStart = CENTER_Y - (row * colDy) / 2;
    for (let col = 0; col <= row; col++) {
      const y = yStart + col * colDy;
      const id = rackIds[k++];
      balls.push({
        id,
        x: q4(x),
        y: q4(y),
        potted: false,
        pocketId: null,
      });
    }
  }

  balls.sort((a, b) => a.id - b.id);
  return balls;
}

export function cloneBalls(balls) {
  return (balls || []).map((b) => ({
    id: b.id,
    x: q4(b.x),
    y: q4(b.y),
    potted: Boolean(b.potted),
    pocketId: Number.isInteger(b.pocketId) ? b.pocketId : null,
  }));
}

export function isValidCuePlacement(balls, x, y, { behindHead = false } = {}) {
  const minX = BALL_R + 3;
  const maxX = behindHead ? HEAD_X : TABLE_W - BALL_R - 3;
  const minY = BALL_R + 3;
  const maxY = TABLE_H - BALL_R - 3;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (x < minX || x > maxX || y < minY || y > maxY) return false;

  const minDistSq = (BALL_R * 2 + 1.5) ** 2;
  for (const b of balls) {
    if (b.id === 0 || b.potted) continue;
    const dx = b.x - x;
    const dy = b.y - y;
    if (dx * dx + dy * dy < minDistSq) return false;
  }
  return true;
}

export function findFreeCueSpot(balls, preferX = HEAD_X - 95, preferY = CENTER_Y, { behindHead = false } = {}) {
  const clampX = (x) => clamp(x, BALL_R + 6, behindHead ? HEAD_X - 2 : TABLE_W - BALL_R - 6);
  const clampY = (y) => clamp(y, BALL_R + 6, TABLE_H - BALL_R - 6);

  const px = clampX(preferX);
  const py = clampY(preferY);
  if (isValidCuePlacement(balls, px, py, { behindHead })) {
    return { x: q4(px), y: q4(py) };
  }

  // Spiral search for nearest valid placement
  for (let r = 14; r <= 700; r += 16) {
    const steps = Math.max(10, Math.round((2 * Math.PI * r) / 28));
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const cx = clampX(px + Math.cos(a) * r);
      const cy = clampY(py + Math.sin(a) * r);
      if (isValidCuePlacement(balls, cx, cy, { behindHead })) {
        return { x: q4(cx), y: q4(cy) };
      }
    }
  }
  return { x: q4(HEAD_X - 95), y: q4(CENTER_Y) };
}

export function findFreeFootSpot(balls) {
  const candidates = [
    [FOOT_X, CENTER_Y],
    [FOOT_X + BALL_R * 2 + 2, CENTER_Y],
    [FOOT_X + BALL_R * 4 + 4, CENTER_Y],
    [FOOT_X - BALL_R * 2 - 2, CENTER_Y],
  ];
  for (const [cx, cy] of candidates) {
    if (isValidCuePlacement(balls, cx, cy, { behindHead: false })) {
      return { x: q4(cx), y: q4(cy) };
    }
  }
  return findFreeCueSpot(balls, FOOT_X, CENTER_Y, { behindHead: false });
}

export function createSimulation(balls) {
  return {
    balls: balls.map((b) => ({
      id: b.id,
      x: q4(b.x),
      y: q4(b.y),
      vx: 0,
      vy: 0,
      sx: 0,
      sy: 0,
      sideSpin: 0,
      potted: Boolean(b.potted),
      pocketId: Number.isInteger(b.pocketId) ? b.pocketId : null,
    })),
    firstHitId: null,
    pottedOrder: [],
    railHitAfterContact: false,
    breakRailTouchedIds: new Set(),
    moving: false,
    frameCount: 0,
  };
}

export function launchShotOnSim(sim, params) {
  const cue = sim.balls.find((b) => b.id === 0);
  if (!cue || cue.potted) return;

  const angle = q4(params.angle);
  const power = clamp(q4(params.power), 0.03, 1);
  const spinX = clamp(q4(params.spinX || 0), -1, 1);
  const spinY = clamp(q4(params.spinY || 0), -1, 1);

  // Normalize spin vector within unit circle
  const spinMag = Math.hypot(spinX, spinY);
  const sX = spinMag > 1 ? spinX / spinMag : spinX;
  const sY = spinMag > 1 ? spinY / spinMag : spinY;

  const speed = MIN_SHOT_SPEED + (MAX_SHOT_SPEED - MIN_SHOT_SPEED) * Math.pow(power, 1.18);
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);

  cue.vx = dx * speed;
  cue.vy = dy * speed;

  // Longitudinal slip vector relative to ball's linear velocity:
  // sY > 0 => topspin (drives forward after collision)
  // sY < 0 => backspin (draws backward after collision)
  // sY = 0 => mild stun slide
  const slipFactor = sY * 0.98 - 0.16;
  cue.sx = dx * speed * slipFactor;
  cue.sy = dy * speed * slipFactor;
  cue.sideSpin = sX * speed * 0.56;

  sim.firstHitId = null;
  sim.pottedOrder = [];
  sim.railHitAfterContact = false;
  sim.breakRailTouchedIds = new Set();
  sim.moving = true;
  sim.frameCount = 0;
}

function closestPointOnSegment(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-8) return { x: x1, y: y1 };
  const t = clamp(((px - x1) * vx + (py - y1) * vy) / lenSq, 0, 1);
  return { x: x1 + vx * t, y: y1 + vy * t };
}

export function stepSimulationSubstep(sim, dt = SUB_DT, events = null) {
  const balls = sim.balls;

  // 1. Integrate positions & cloth spin-grip friction
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (b.potted) continue;

    // Side English subtle curve (swerve) while cue ball carries both slip and side spin
    if (b.id === 0 && Math.abs(b.sideSpin) > 18) {
      const speed = Math.hypot(b.vx, b.vy);
      if (speed > 20 && speed < 1100) {
        const perpX = -b.vy / speed;
        const perpY = b.vx / speed;
        const swerve = b.sideSpin * 0.032 * dt;
        b.vx += perpX * swerve;
        b.vy += perpY * swerve;
      }
    }

    b.x += b.vx * dt;
    b.y += b.vy * dt;

    // Spin slip grip: converts cue spin (sx, sy) into linear velocity
    const slipMag = Math.hypot(b.sx, b.sy);
    if (slipMag > 1) {
      const grip = Math.min(slipMag, SLIDE_GRIP * dt);
      const gx = b.sx / slipMag;
      const gy = b.sy / slipMag;
      b.vx += gx * grip * 0.56;
      b.vy += gy * grip * 0.56;
      b.sx -= gx * grip;
      b.sy -= gy * grip;
    } else {
      b.sx = 0;
      b.sy = 0;
    }

    b.sideSpin *= Math.max(0, 1 - 0.55 * dt);

    // Rolling cloth friction
    const speed = Math.hypot(b.vx, b.vy);
    if (speed > 0) {
      const drop = ROLL_DECEL * dt + speed * LINEAR_DAMP * dt;
      if (speed <= drop && slipMag < 18) {
        b.vx = 0;
        b.vy = 0;
      } else {
        const nextSpeed = Math.max(0, speed - drop);
        const ratio = nextSpeed / speed;
        b.vx *= ratio;
        b.vy *= ratio;
      }
    }

    // Pocket funnel & capture check
    for (let p = 0; p < POCKETS.length; p++) {
      const pk = POCKETS[p];
      const dx = pk.x - b.x;
      const dy = pk.y - b.y;
      const dist = Math.hypot(dx, dy);
      if (dist < pk.r) {
        b.potted = true;
        b.pocketId = pk.id;
        b.vx = 0;
        b.vy = 0;
        b.sx = 0;
        b.sy = 0;
        b.sideSpin = 0;
        b.x = pk.x;
        b.y = pk.y;
        sim.pottedOrder.push({ id: b.id, pocketId: pk.id });
        if (events?.onPocket) events.onPocket(b.id, pk);
        break;
      } else if (dist < pk.r + 14 && dist > 1e-4) {
        // Subtle pocket slate bevel pull near lip
        const pull = 340 * dt;
        b.vx += (dx / dist) * pull;
        b.vy += (dy / dist) * pull;
      }
    }
  }

  // 2. Ball-to-Wall & Jaw Knuckle Collisions
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (b.potted) continue;

    for (let w = 0; w < WALL_SEGMENTS.length; w++) {
      const seg = WALL_SEGMENTS[w];
      const cp = closestPointOnSegment(b.x, b.y, seg.x1, seg.y1, seg.x2, seg.y2);
      const dx = b.x - cp.x;
      const dy = b.y - cp.y;
      const distSq = dx * dx + dy * dy;
      if (distSq >= BALL_R * BALL_R || distSq < 1e-10) continue;

      const dist = Math.sqrt(distSq);
      const nx = dx / dist;
      const ny = dy / dist;

      // Separate overlap
      const pen = BALL_R - dist;
      b.x += nx * pen;
      b.y += ny * pen;

      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        const rest = seg.main ? RESTITUTION_RAIL : RESTITUTION_JAW;
        const jn = -(1 + rest) * vn;
        b.vx += nx * jn;
        b.vy += ny * jn;

        // Side English cushion rebound kick (tangent (+ny, -nx) aligns with +spinX across all 4 rails)
        if (seg.main && Math.abs(b.sideSpin) > 8) {
          const tx = ny;
          const ty = -nx;
          const kick = clamp(b.sideSpin * 0.34, -440, 440);
          b.vx += tx * kick;
          b.vy += ty * kick;
          b.sideSpin *= 0.52;
        }

        // Damper slip along impact normal
        const sn = b.sx * nx + b.sy * ny;
        if (sn < 0) {
          b.sx -= nx * sn * 1.4;
          b.sy -= ny * sn * 1.4;
        }

        if (seg.main) {
          if (sim.firstHitId !== null) sim.railHitAfterContact = true;
          if (b.id !== 0) sim.breakRailTouchedIds.add(b.id);
        }

        if (events?.onRail && Math.abs(vn) > 35) {
          events.onRail(Math.min(1, Math.abs(vn) / 1400));
        }
      }
    }

    // Hard safety boundary clamp outside pocket wells
    if (b.x < -46) { b.x = -46; if (b.vx < 0) b.vx = -b.vx * 0.6; }
    if (b.x > TABLE_W + 46) { b.x = TABLE_W + 46; if (b.vx > 0) b.vx = -b.vx * 0.6; }
    if (b.y < -46) { b.y = -46; if (b.vy < 0) b.vy = -b.vy * 0.6; }
    if (b.y > TABLE_H + 46) { b.y = TABLE_H + 46; if (b.vy > 0) b.vy = -b.vy * 0.6; }
  }

  // 3. Ball-to-Ball Elastic Collisions (2 iterations for tight cluster stability)
  const minDist = BALL_R * 2;
  const minDistSq = minDist * minDist;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < balls.length; i++) {
      const a = balls[i];
      if (a.potted) continue;
      for (let j = i + 1; j < balls.length; j++) {
        const b = balls[j];
        if (b.potted) continue;

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distSq = dx * dx + dy * dy;
        if (distSq >= minDistSq || distSq < 1e-10) continue;

        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const ny = dy / dist;

        // Positional separation
        const overlap = (minDist - dist) * 0.502;
        a.x -= nx * overlap;
        a.y -= ny * overlap;
        b.x += nx * overlap;
        b.y += ny * overlap;

        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const velAlongNormal = rvx * nx + rvy * ny;
        if (velAlongNormal < 0) {
          // Track first ball hit by cue ball
          if (a.id === 0 && sim.firstHitId === null) sim.firstHitId = b.id;
          else if (b.id === 0 && sim.firstHitId === null) sim.firstHitId = a.id;

          const imp = (-(1 + RESTITUTION_BALL) * velAlongNormal) / 2;
          a.vx -= nx * imp;
          a.vy -= ny * imp;
          b.vx += nx * imp;
          b.vy += ny * imp;

          // Subtle Collision-Induced Throw (CIT) along tangent
          const tx = -ny;
          const ty = nx;
          const relTan = rvx * tx + rvy * ty;
          const throwImp = clamp(relTan * CIT_FACTOR, -Math.abs(imp) * 0.14, Math.abs(imp) * 0.14);
          a.vx += tx * throwImp;
          a.vy += ty * throwImp;
          b.vx -= tx * throwImp;
          b.vy -= ty * throwImp;

          if (events?.onBallHit && Math.abs(velAlongNormal) > 22) {
            events.onBallHit(Math.min(1, Math.abs(velAlongNormal) / 1700), a, b);
          }
        }
      }
    }
  }
}

export function stepSimulationFrame(sim, events = null) {
  for (let s = 0; s < SUBSTEPS_PER_FRAME; s++) {
    stepSimulationSubstep(sim, SUB_DT, events);
  }
  sim.frameCount += 1;

  let anyActive = false;
  for (let i = 0; i < sim.balls.length; i++) {
    const b = sim.balls[i];
    if (b.potted) continue;
    const speed = Math.hypot(b.vx, b.vy);
    const slip = Math.hypot(b.sx, b.sy);
    if (speed > STOP_SPEED || slip > 16) {
      anyActive = true;
    } else {
      b.vx = 0;
      b.vy = 0;
      b.sx = 0;
      b.sy = 0;
      b.sideSpin = 0;
    }
  }
  sim.moving = anyActive && sim.frameCount < MAX_SIM_FRAMES;
  if (!sim.moving) {
    for (const b of sim.balls) {
      b.vx = 0;
      b.vy = 0;
      b.sx = 0;
      b.sy = 0;
      b.sideSpin = 0;
      b.x = q4(b.x);
      b.y = q4(b.y);
    }
  }
  return sim.moving;
}

export function simulateShotToRest(balls, params) {
  const sim = createSimulation(balls);
  launchShotOnSim(sim, params);
  while (sim.moving && sim.frameCount < MAX_SIM_FRAMES) {
    stepSimulationFrame(sim, null);
  }
  return {
    balls: cloneBalls(sim.balls),
    firstHitId: sim.firstHitId,
    pottedOrder: sim.pottedOrder.slice(),
    railHitAfterContact: sim.railHitAfterContact,
    breakRailCount: sim.breakRailTouchedIds.size,
    frames: sim.frameCount,
  };
}

// Predictive Raycast & Bank Preview for Pro Aiming
function rayCircleHit(ox, oy, dx, dy, cx, cy, r) {
  const fx = ox - cx;
  const fy = oy - cy;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  const disc = b * b - 4 * c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t1 = (-b - sq) * 0.5;
  if (t1 > 0.5) return t1;
  return null;
}

function rayRailHit(ox, oy, dx, dy) {
  let bestT = Infinity;
  let nx = 0;
  let ny = 0;

  if (dx < -1e-6) {
    const t = (BALL_R - ox) / dx;
    if (t > 0.5 && t < bestT) { bestT = t; nx = 1; ny = 0; }
  } else if (dx > 1e-6) {
    const t = (TABLE_W - BALL_R - ox) / dx;
    if (t > 0.5 && t < bestT) { bestT = t; nx = -1; ny = 0; }
  }
  if (dy < -1e-6) {
    const t = (BALL_R - oy) / dy;
    if (t > 0.5 && t < bestT) { bestT = t; nx = 0; ny = 1; }
  } else if (dy > 1e-6) {
    const t = (TABLE_H - BALL_R - oy) / dy;
    if (t > 0.5 && t < bestT) { bestT = t; nx = 0; ny = -1; }
  }

  return Number.isFinite(bestT) ? { t: bestT, nx, ny } : null;
}

export function computeAimPreview(balls, angle, spinY = 0) {
  const cue = balls.find((b) => b.id === 0);
  if (!cue || cue.potted) return null;

  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const hitR = BALL_R * 2;

  let bestBall = null;
  let bestBallT = Infinity;

  for (const b of balls) {
    if (b.id === 0 || b.potted) continue;
    const t = rayCircleHit(cue.x, cue.y, dx, dy, b.x, b.y, hitR);
    if (t !== null && t < bestBallT) {
      bestBallT = t;
      bestBall = b;
    }
  }

  const rail = rayRailHit(cue.x, cue.y, dx, dy);

  if (bestBall && (!rail || bestBallT <= rail.t + 2)) {
    const gx = cue.x + dx * bestBallT;
    const gy = cue.y + dy * bestBallT;
    const nLen = Math.hypot(bestBall.x - gx, bestBall.y - gy) || 1;
    const nx = (bestBall.x - gx) / nLen;
    const ny = (bestBall.y - gy) / nLen;

    // Cut alignment factor (dot product of shot direction and impact normal)
    const cutCos = clamp(dx * nx + dy * ny, 0, 1);

    // Cue tangent line (90 deg perpendicular to impact normal, pointing in direction of cue velocity)
    let tx = -ny;
    let ty = nx;
    if (dx * tx + dy * ty < 0) {
      tx = -tx;
      ty = -ty;
    }

    // Blend follow/draw hint into cue post-impact line
    const tanMag = Math.sqrt(Math.max(0, 1 - cutCos * cutCos));
    let cuePostX = tx * tanMag + dx * (spinY * 0.42 * cutCos);
    let cuePostY = ty * tanMag + dy * (spinY * 0.42 * cutCos);
    const cpLen = Math.hypot(cuePostX, cuePostY);
    if (cpLen > 0.05) {
      cuePostX /= cpLen;
      cuePostY /= cpLen;
    }

    // Object ball path length preview
    const objRail = rayRailHit(bestBall.x, bestBall.y, nx, ny);
    let objSecondHitT = Infinity;
    for (const ob of balls) {
      if (ob.id === 0 || ob.id === bestBall.id || ob.potted) continue;
      const t2 = rayCircleHit(bestBall.x, bestBall.y, nx, ny, ob.x, ob.y, hitR);
      if (t2 !== null && t2 < objSecondHitT) objSecondHitT = t2;
    }
    const objDist = Math.min(340, objRail ? objRail.t : 340, objSecondHitT);

    return {
      kind: 'ball',
      cueX: cue.x,
      cueY: cue.y,
      ghostX: gx,
      ghostY: gy,
      hitBallId: bestBall.id,
      hitX: bestBall.x,
      hitY: bestBall.y,
      nx,
      ny,
      cutCos,
      objEndX: bestBall.x + nx * objDist,
      objEndY: bestBall.y + ny * objDist,
      cuePostX,
      cuePostY,
      cuePostLen: cpLen > 0.05 ? clamp(52 + (1 - cutCos) * 95 + Math.abs(spinY) * 48, 36, 170) : 0,
    };
  }

  if (rail) {
    const gx = cue.x + dx * rail.t;
    const gy = cue.y + dy * rail.t;
    const dot = dx * rail.nx + dy * rail.ny;
    const rx = dx - 2 * dot * rail.nx;
    const ry = dy - 2 * dot * rail.ny;

    // Check if cue ball hits a pocket directly!
    let nearPocket = null;
    for (const pk of POCKETS) {
      if (Math.hypot(gx - pk.x, gy - pk.y) < pk.r + 22) {
        nearPocket = pk;
        break;
      }
    }

    return {
      kind: 'rail',
      cueX: cue.x,
      cueY: cue.y,
      ghostX: gx,
      ghostY: gy,
      hitBallId: null,
      nearPocket,
      bankEndX: gx + rx * 210,
      bankEndY: gy + ry * 210,
    };
  }

  return null;
}
