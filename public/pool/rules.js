import {
  BALL_R,
  CENTER_Y,
  HEAD_X,
  POCKETS,
  TABLE_H,
  TABLE_W,
  ballGroup,
  clamp,
  cloneBalls,
  createInitialRack,
  findFreeCueSpot,
  findFreeFootSpot,
  isValidCuePlacement,
  q4,
  simulateShotToRest,
} from './physics.js';

export const AI_LEVELS = {
  casual: { label: 'Détente', jitterDeg: 2.8, powerJitter: 0.08, safetyBias: 0.2 },
  club: { label: 'Club', jitterDeg: 1.15, powerJitter: 0.04, safetyBias: 0.5 },
  master: { label: 'Maître', jitterDeg: 0.35, powerJitter: 0.02, safetyBias: 0.85 },
};

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

export function createPoolGame({
  mode = 'ai',
  aiLevel = 'club',
  playerNames = ['Vous', 'Adversaire'],
  playerIds = [null, null],
} = {}) {
  const isAi = mode === 'ai';
  const safeNames = [
    String(playerNames[0] || 'Joueur 1').trim().slice(0, 24) || 'Joueur 1',
    String(playerNames[1] || (isAi ? `IA (${AI_LEVELS[aiLevel]?.label || 'Club'})` : 'Joueur 2')).trim().slice(0, 24) || 'Joueur 2',
  ];

  const players = [
    {
      seatIdx: 0,
      pid: playerIds[0] || null,
      name: safeNames[0],
      isAI: false,
      group: null, // 'solids' | 'stripes' | null
      stats: { shots: 0, pots: 0, fouls: 0, streak: 0, maxStreak: 0 },
    },
    {
      seatIdx: 1,
      pid: playerIds[1] || null,
      name: safeNames[1],
      isAI: isAi,
      group: null,
      stats: { shots: 0, pots: 0, fouls: 0, streak: 0, maxStreak: 0 },
    },
  ];

  return {
    id: uid(),
    mode, // 'ai' | 'local' | 'practice' | 'duo'
    aiLevel: AI_LEVELS[aiLevel] ? aiLevel : 'club',
    seq: 0,
    turnCount: 1,
    turnSeat: 0,
    phase: 'place', // 'place' | 'aim' | 'over'
    isBreak: true,
    tableOpen: true,
    ballInHand: true,
    ballInHandBehindHead: true,
    calledPocket: null,
    winnerSeat: null,
    winReason: '',
    lastEvent: 'Placez la bille blanche et cassez le triangle',
    lastShot: null,
    players,
    balls: createInitialRack(),
  };
}

export function getGroupRemainingCount(balls, group) {
  if (!group || group === 'eight') return 0;
  let n = 0;
  for (const b of balls) {
    if (!b.potted && ballGroup(b.id) === group) n += 1;
  }
  return n;
}

export function getShooterTarget(state, seatIdx = state.turnSeat) {
  const pl = state.players[seatIdx];
  if (!pl) return 'any';
  if (state.tableOpen || !pl.group) {
    const anyNonEight = state.balls.some((b) => !b.potted && b.id !== 0 && b.id !== 8);
    return anyNonEight ? 'any' : 'eight';
  }
  return getGroupRemainingCount(state.balls, pl.group) > 0 ? pl.group : 'eight';
}

export function isLegalTargetBall(state, ballId, seatIdx = state.turnSeat) {
  if (ballId === 0) return false;
  const target = getShooterTarget(state, seatIdx);
  if (target === 'any') return ballId !== 8;
  return ballGroup(ballId) === target;
}

export function needsPocketCall(state, seatIdx = state.turnSeat) {
  if (!state || state.phase === 'over' || state.isBreak) return false;
  return getShooterTarget(state, seatIdx) === 'eight';
}

export function placeCueBall(state, x, y) {
  if (!state || state.phase === 'over' || !state.ballInHand) return false;
  if (!isValidCuePlacement(state.balls, x, y, { behindHead: state.ballInHandBehindHead })) {
    return false;
  }
  const cue = state.balls.find((b) => b.id === 0);
  if (!cue) return false;
  cue.x = q4(x);
  cue.y = q4(y);
  cue.potted = false;
  cue.pocketId = null;
  state.phase = 'aim';
  state.seq += 1;
  return true;
}

export function setCalledPocket(state, pocketId) {
  if (!state || state.phase === 'over') return false;
  if (!Number.isInteger(pocketId) || pocketId < 0 || pocketId >= POCKETS.length) return false;
  state.calledPocket = pocketId;
  return true;
}

export function applyShot(state, params) {
  if (!state || state.phase === 'over') return { ok: false, error: 'Partie terminée' };

  const activeSeat = state.turnSeat;
  const otherSeat = activeSeat === 0 ? 1 : 0;
  const activePl = state.players[activeSeat];
  const otherPl = state.players[otherSeat];

  const shotParams = {
    angle: q4(params.angle),
    power: clamp(q4(params.power), 0.03, 1),
    spinX: clamp(q4(params.spinX || 0), -1, 1),
    spinY: clamp(q4(params.spinY || 0), -1, 1),
  };

  // Enforce cue placement if shot while still in 'place' phase (e.g. direct break)
  const cueBefore = state.balls.find((b) => b.id === 0);
  if (!cueBefore || cueBefore.potted) return { ok: false, error: 'Bille blanche manquante' };

  const wasBreak = state.isBreak;
  const targetBefore = getShooterTarget(state, activeSeat);
  const calledPocket = Number.isInteger(params.calledPocket)
    ? params.calledPocket
    : state.calledPocket;

  const beforeBalls = cloneBalls(state.balls);
  const sim = simulateShotToRest(beforeBalls, shotParams);
  const nextBalls = sim.balls;

  const pottedIds = sim.pottedOrder.map((x) => x.id);
  const scratch = pottedIds.includes(0);
  const eightEntry = sim.pottedOrder.find((x) => x.id === 8) || null;
  const eightPotted = Boolean(eightEntry);
  const objectPotted = pottedIds.filter((id) => id !== 0 && id !== 8);

  activePl.stats.shots += 1;

  let foulReason = null;
  if (wasBreak) {
    if (scratch) {
      foulReason = 'Bille blanche empochée sur la casse';
    } else if (sim.firstHitId === null) {
      foulReason = 'Aucune bille touchée sur la casse';
    } else if (objectPotted.length === 0 && !eightPotted && sim.breakRailCount < 4) {
      foulReason = 'Casse irrégulière (moins de 4 billes à la bande)';
    }
  } else {
    if (scratch) {
      foulReason = 'Bille blanche empochée';
    } else if (sim.firstHitId === null) {
      foulReason = 'Aucune bille touchée';
    } else if (
      (targetBefore === 'any' && sim.firstHitId === 8) ||
      (targetBefore !== 'any' && ballGroup(sim.firstHitId) !== targetBefore)
    ) {
      foulReason = 'Mauvaise bille touchée en premier';
    } else if (pottedIds.length === 0 && !sim.railHitAfterContact) {
      foulReason = 'Aucune bande touchée après impact';
    }
  }

  let gameOver = false;
  let winnerSeat = null;
  let winReason = '';
  let continueTurn = false;
  let groupClaimed = null;
  let reSpotEight = false;

  if (eightPotted) {
    if (wasBreak) {
      if (scratch) {
        // Scratch on 8-ball break: re-spot 8-ball and pass turn behind head string
        reSpotEight = true;
      } else {
        gameOver = true;
        winnerSeat = activeSeat;
        winReason = 'Casse en or : bille 8 empochée sur la casse';
      }
    } else if (targetBefore === 'eight') {
      const wrongPocket =
        Number.isInteger(calledPocket) && eightEntry.pocketId !== calledPocket;
      if (foulReason) {
        gameOver = true;
        winnerSeat = otherSeat;
        winReason = `${foulReason} sur la bille 8`;
      } else if (wrongPocket) {
        gameOver = true;
        winnerSeat = otherSeat;
        winReason = 'Bille 8 empochée dans la mauvaise poche';
      } else {
        gameOver = true;
        winnerSeat = activeSeat;
        winReason = 'Bille 8 empochée dans la poche annoncée';
      }
    } else {
      gameOver = true;
      winnerSeat = otherSeat;
      winReason = 'Bille 8 empochée avant la fin de série';
    }
  }

  if (reSpotEight) {
    const eightBall = nextBalls.find((b) => b.id === 8);
    if (eightBall) {
      const spot = findFreeFootSpot(nextBalls);
      eightBall.x = spot.x;
      eightBall.y = spot.y;
      eightBall.potted = false;
      eightBall.pocketId = null;
    }
  }

  if (!gameOver) {
    if (state.tableOpen && !wasBreak && !foulReason && objectPotted.length > 0) {
      groupClaimed = ballGroup(objectPotted[0]);
      activePl.group = groupClaimed;
      otherPl.group = groupClaimed === 'solids' ? 'stripes' : 'solids';
      state.tableOpen = false;
    }

    if (!foulReason) {
      if (wasBreak) {
        continueTurn = objectPotted.length > 0;
      } else if (targetBefore === 'any') {
        continueTurn = objectPotted.length > 0;
      } else {
        continueTurn = objectPotted.some((id) => ballGroup(id) === activePl.group);
      }
    }
  }

  // Update player pot/foul stats
  if (foulReason) {
    activePl.stats.fouls += 1;
    activePl.stats.streak = 0;
  } else if (objectPotted.length > 0 || (gameOver && winnerSeat === activeSeat)) {
    const validCount = groupClaimed || targetBefore === 'any' || wasBreak
      ? objectPotted.length
      : objectPotted.filter((id) => ballGroup(id) === activePl.group).length;
    const potGain = Math.max(gameOver && winnerSeat === activeSeat ? 1 : 0, validCount);
    activePl.stats.pots += potGain;
    if (potGain > 0) {
      activePl.stats.streak += potGain;
      activePl.stats.maxStreak = Math.max(activePl.stats.maxStreak, activePl.stats.streak);
    }
  } else {
    activePl.stats.streak = 0;
  }

  // Handle cue ball re-placement on scratch or foul
  let nextBallInHand = false;
  let nextBehindHead = false;
  if (!gameOver && (scratch || foulReason)) {
    nextBallInHand = true;
    nextBehindHead = wasBreak;
    const cueAfter = nextBalls.find((b) => b.id === 0);
    if (cueAfter && (cueAfter.potted || scratch)) {
      const spot = findFreeCueSpot(nextBalls, HEAD_X - 95, CENTER_Y, {
        behindHead: nextBehindHead,
      });
      cueAfter.x = spot.x;
      cueAfter.y = spot.y;
      cueAfter.potted = false;
      cueAfter.pocketId = null;
    }
  }

  const nextSeat =
    state.mode === 'practice'
      ? 0
      : gameOver
        ? winnerSeat
        : continueTurn
          ? activeSeat
          : otherSeat;

  state.seq += 1;
  state.balls = nextBalls;
  state.isBreak = false;
  state.calledPocket = null;
  state.turnSeat = nextSeat;
  if (!gameOver && !continueTurn) state.turnCount += 1;

  if (gameOver) {
    state.phase = 'over';
    state.winnerSeat = winnerSeat;
    state.winReason = winReason;
    state.ballInHand = false;
    state.ballInHandBehindHead = false;
    state.lastEvent = `${state.players[winnerSeat].name} gagne · ${winReason}`;
  } else {
    state.winnerSeat = null;
    state.winReason = '';
    state.ballInHand = nextBallInHand;
    state.ballInHandBehindHead = nextBehindHead;
    state.phase = nextBallInHand ? 'place' : 'aim';

    if (foulReason) {
      state.lastEvent = `Faute (${foulReason}) · Bille en main pour ${state.players[nextSeat].name}`;
    } else if (groupClaimed) {
      const grpTxt = groupClaimed === 'solids' ? 'Pleines (1–7)' : 'Rayées (9–15)';
      state.lastEvent = `${activePl.name} prend les ${grpTxt}`;
    } else if (continueTurn) {
      state.lastEvent = `${activePl.name} continue sa série`;
    } else {
      state.lastEvent = `Tour de ${state.players[nextSeat].name}`;
    }
  }

  state.lastShot = {
    seq: state.seq,
    bySeat: activeSeat,
    params: { ...shotParams, calledPocket: Number.isInteger(calledPocket) ? calledPocket : null },
    beforeBalls,
    firstHitId: sim.firstHitId,
    pottedIds,
    foulReason,
    groupClaimed,
    continueTurn,
    gameOver,
    winnerSeat,
    winReason,
  };

  return {
    ok: true,
    foulReason,
    pottedIds,
    groupClaimed,
    continueTurn,
    gameOver,
    winnerSeat,
    winReason,
  };
}

// ============================================================================
// Intelligent 8-Ball Pool AI
// ============================================================================

function hasLineClearance(balls, x1, y1, x2, y2, ignoreIds = []) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return { clear: true, obstacles: 0 };
  const ux = dx / len;
  const uy = dy / len;
  const blockR = BALL_R * 2 - 1.2;
  let obstacles = 0;

  for (const b of balls) {
    if (b.potted || ignoreIds.includes(b.id)) continue;
    const fx = b.x - x1;
    const fy = b.y - y1;
    const proj = fx * ux + fy * uy;
    if (proj <= 2 || proj >= len - 2) continue;
    const px = x1 + ux * proj;
    const py = y1 + uy * proj;
    const dist = Math.hypot(b.x - px, b.y - py);
    if (dist < blockR) obstacles += 1;
  }
  return { clear: obstacles === 0, obstacles };
}

export function chooseAICuePlacement(state) {
  const balls = state.balls;
  const behindHead = state.ballInHandBehindHead;
  const seatIdx = state.turnSeat;
  const targetBalls = balls.filter((b) => !b.potted && isLegalTargetBall(state, b.id, seatIdx));

  let bestScore = -Infinity;
  let bestSpot = findFreeCueSpot(balls, HEAD_X - 95, CENTER_Y, { behindHead });

  for (const tb of targetBalls) {
    for (const pk of POCKETS) {
      const toPkX = pk.x - tb.x;
      const toPkY = pk.y - tb.y;
      const distPk = Math.hypot(toPkX, toPkY) || 1;
      const ux = toPkX / distPk;
      const uy = toPkY / distPk;

      // Ideal straight-in ghost ball spot behind object ball
      const ghostX = tb.x - ux * (BALL_R * 2);
      const ghostY = tb.y - uy * (BALL_R * 2);

      const pathToPocket = hasLineClearance(balls, tb.x, tb.y, pk.x, pk.y, [0, tb.id]);
      if (!pathToPocket.clear) continue;

      for (const distBack of [150, 230, 320]) {
        const cx = ghostX - ux * distBack;
        const cy = ghostY - uy * distBack;
        if (!isValidCuePlacement(balls, cx, cy, { behindHead })) continue;
        const cuePath = hasLineClearance(balls, cx, cy, ghostX, ghostY, [0, tb.id]);
        if (!cuePath.clear) continue;

        const score = 1000 - distPk * 0.45 - Math.abs(distBack - 210) * 0.25;
        if (score > bestScore) {
          bestScore = score;
          bestSpot = { x: q4(cx), y: q4(cy) };
        }
      }
    }
  }

  return bestSpot;
}

export function chooseAIShot(state) {
  const levelCfg = AI_LEVELS[state.aiLevel] || AI_LEVELS.club;
  const cue = state.balls.find((b) => b.id === 0);
  if (!cue || cue.potted) return null;

  if (state.isBreak) {
    const apex = state.balls.find((b) => !b.potted && b.id !== 0);
    const targetY = apex ? apex.y + (Math.random() - 0.5) * 14 : CENTER_Y;
    const targetX = apex ? apex.x : 1500;
    const angle = Math.atan2(targetY - cue.y, targetX - cue.x);
    return {
      angle: q4(angle),
      power: 0.94,
      spinX: 0,
      spinY: -0.15,
      calledPocket: null,
    };
  }

  const seatIdx = state.turnSeat;
  const targets = state.balls.filter((b) => !b.potted && isLegalTargetBall(state, b.id, seatIdx));
  if (!targets.length) {
    return { angle: 0, power: 0.3, spinX: 0, spinY: 0, calledPocket: 0 };
  }

  let bestShot = null;
  let bestScore = -Infinity;

  for (const tb of targets) {
    for (const pk of POCKETS) {
      const dxPk = pk.x - tb.x;
      const dyPk = pk.y - tb.y;
      const distPk = Math.hypot(dxPk, dyPk) || 1;
      const uxPk = dxPk / distPk;
      const uyPk = dyPk / distPk;

      const ghostX = tb.x - uxPk * (BALL_R * 2);
      const ghostY = tb.y - uyPk * (BALL_R * 2);
      if (
        ghostX < BALL_R + 2 ||
        ghostX > TABLE_W - BALL_R - 2 ||
        ghostY < BALL_R + 2 ||
        ghostY > TABLE_H - BALL_R - 2
      ) {
        continue;
      }

      const dxCue = ghostX - cue.x;
      const dyCue = ghostY - cue.y;
      const distCue = Math.hypot(dxCue, dyCue) || 1;
      const uxCue = dxCue / distCue;
      const uyCue = dyCue / distCue;

      const cutCos = uxCue * uxPk + uyCue * uyPk;
      if (cutCos < 0.22) continue; // Impossible thin cut (>77 deg)

      const objClear = hasLineClearance(state.balls, tb.x, tb.y, pk.x, pk.y, [0, tb.id]);
      const cueClear = hasLineClearance(state.balls, cue.x, cue.y, ghostX, ghostY, [0, tb.id]);
      if (!objClear.clear || !cueClear.clear) continue;

      const angle = Math.atan2(dyCue, dxCue);
      const basePower = clamp(0.28 + (distCue + distPk) / 3100 + (1 - cutCos) * 0.22, 0.26, 0.86);

      // Slight follow/draw preference based on cut angle
      const spinY = cutCos > 0.82 ? -0.18 : 0.14;

      let score = cutCos * 120 - distPk * 0.042 - distCue * 0.032;
      if (pk.kind === 'corner') score += 8;

      // Avoid scratching straight down the tangent into a pocket!
      if (score > bestScore) {
        bestScore = score;
        bestShot = {
          angle,
          power: basePower,
          spinX: 0,
          spinY,
          calledPocket: targetPocketForShot(state, seatIdx, pk.id),
        };
      }
    }
  }

  // Fallback: direct hit / safety shot at closest unobstructed legal ball
  if (!bestShot) {
    let bestFallbackScore = -Infinity;
    for (const tb of targets) {
      const dx = tb.x - cue.x;
      const dy = tb.y - cue.y;
      const dist = Math.hypot(dx, dy) || 1;
      const clear = hasLineClearance(state.balls, cue.x, cue.y, tb.x, tb.y, [0, tb.id]);
      const sc = (clear.clear ? 200 : -clear.obstacles * 60) - dist * 0.08;
      if (sc > bestFallbackScore) {
        bestFallbackScore = sc;
        bestShot = {
          angle: Math.atan2(dy, dx),
          power: clamp(0.32 + dist / 3400, 0.28, 0.65),
          spinX: 0,
          spinY: 0,
          calledPocket: targetPocketForShot(state, seatIdx, 0),
        };
      }
    }
  }

  // Apply AI skill dispersion
  const jitterRad = ((Math.random() - 0.5) * 2 * levelCfg.jitterDeg * Math.PI) / 180;
  const pJitter = (Math.random() - 0.5) * 2 * levelCfg.powerJitter;

  return {
    angle: q4(bestShot.angle + jitterRad),
    power: clamp(q4(bestShot.power + pJitter), 0.18, 0.96),
    spinX: q4(bestShot.spinX || 0),
    spinY: q4(bestShot.spinY || 0),
    calledPocket: bestShot.calledPocket,
  };
}

function targetPocketForShot(state, seatIdx, preferredId) {
  return needsPocketCall(state, seatIdx) ? preferredId : null;
}
