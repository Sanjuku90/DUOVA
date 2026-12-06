// Pure Ludo rules engine & 15x15 coordinate geometry

export const GOAL_STEP = 56;

export const COLORS = [
  { id: 'red', name: 'Rouge', hex: 0xdc4c4c, css: '#dc4c4c', rim: '#962b2b', hi: '#f59898', startIdx: 0 },
  { id: 'green', name: 'Vert', hex: 0x2da46e, css: '#2da46e', rim: '#1a6b46', hi: '#7ed9af', startIdx: 13 },
  { id: 'yellow', name: 'Or', hex: 0xdfa634, css: '#dfa634', rim: '#996d16', hi: '#f7d586', startIdx: 26 },
  { id: 'blue', name: 'Bleu', hex: 0x4582e6, css: '#4582e6', rim: '#24529e', hi: '#96bcf7', startIdx: 39 },
];

// 52 outer track squares [col, row] on a 15x15 grid (0..14), clockwise from Red start (1,6)
export const TRACK_COORDS = [
  [1, 6], [2, 6], [3, 6], [4, 6], [5, 6],
  [6, 5], [6, 4], [6, 3], [6, 2], [6, 1], [6, 0],
  [7, 0], [8, 0],
  [8, 1], [8, 2], [8, 3], [8, 4], [8, 5],
  [9, 6], [10, 6], [11, 6], [12, 6], [13, 6], [14, 6],
  [14, 7], [14, 8],
  [13, 8], [12, 8], [11, 8], [10, 8], [9, 8],
  [8, 9], [8, 10], [8, 11], [8, 12], [8, 13], [8, 14],
  [7, 14], [6, 14],
  [6, 13], [6, 12], [6, 11], [6, 10], [6, 9],
  [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  [0, 7], [0, 6],
];

// Home column tiles (steps 51..55) + center goal slot (step 56) per color index
export const HOME_COORDS = [
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7], [6.18, 7]],
  [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6.18]],
  [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7], [7.82, 7]],
  [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9], [7, 7.82]],
];

// Yard resting slots (step = -1) per color index, 4 pawns each
export const YARD_COORDS = [
  [[1.8, 1.8], [3.2, 1.8], [1.8, 3.2], [3.2, 3.2]],
  [[10.8, 1.8], [12.2, 1.8], [10.8, 3.2], [12.2, 3.2]],
  [[10.8, 10.8], [12.2, 10.8], [10.8, 12.2], [12.2, 12.2]],
  [[1.8, 10.8], [3.2, 10.8], [1.8, 12.2], [3.2, 12.2]],
];

export const START_TRACK_INDICES = new Set([0, 13, 26, 39]);
export const STAR_TRACK_INDICES = new Set([8, 21, 34, 47]);
export const SAFE_TRACK_INDICES = new Set([...START_TRACK_INDICES, ...STAR_TRACK_INDICES]);

export function secureDiceRoll() {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (c?.getRandomValues) {
    const arr = new Uint32Array(1);
    const limit = 0x100000000 - (0x100000000 % 6);
    while (true) {
      c.getRandomValues(arr);
      if (arr[0] < limit) return (arr[0] % 6) + 1;
    }
  }
  return 1 + Math.floor(Math.random() * 6);
}

export function globalTrackIndex(colorIdx, step) {
  if (step < 0 || step > 50) return null;
  return (COLORS[colorIdx].startIdx + step) % 52;
}

export function stepToGrid(colorIdx, step, pawnIdx) {
  if (step < 0) return YARD_COORDS[colorIdx][pawnIdx];
  if (step <= 50) return TRACK_COORDS[globalTrackIndex(colorIdx, step)];
  return HOME_COORDS[colorIdx][Math.min(step - 51, 5)];
}

export function computeMovePath(colorIdx, pawnIdx, fromStep, toStep) {
  const pts = [stepToGrid(colorIdx, fromStep, pawnIdx)];
  if (fromStep < 0) {
    pts.push(stepToGrid(colorIdx, toStep, pawnIdx));
    return pts;
  }
  for (let s = fromStep + 1; s <= toStep; s++) {
    pts.push(stepToGrid(colorIdx, s, pawnIdx));
  }
  return pts;
}

export function createGame({ mode = 'ai2', playerNames = [], playerIds = [] } = {}) {
  // Modes:
  // 'duo'    (Online 2P inside DUOVA room: Rouge vs Or)
  // 'group'  (Online 2..4P inside DUOVA group room)
  // 'ai2'    (Red human vs Gold AI)
  // 'ai4'    (Red human vs 3 AI)
  // 'local2' (Red vs Gold on same screen)
  // 'local4' (all 4 humans on same screen)
  let seats;
  if (mode === 'group') {
    const count = Math.min(4, Math.max(2, Math.max(playerNames.length, playerIds.length)));
    const colorOrder = count === 2 ? [0, 2] : count === 3 ? [0, 1, 2] : [0, 1, 2, 3];
    seats = colorOrder.map((colorIdx, idx) => ({
      colorIdx,
      label: playerNames[idx] || COLORS[colorIdx].name,
      pid: playerIds[idx] || null,
      isAI: false,
    }));
  } else {
    seats =
      mode === 'duo'
        ? [
            { colorIdx: 0, label: playerNames[0] || 'Joueur 1', pid: playerIds[0] || null, isAI: false },
            { colorIdx: 2, label: playerNames[1] || 'Partenaire', pid: playerIds[1] || null, isAI: false },
          ]
        : mode === 'ai2'
        ? [
            { colorIdx: 0, label: playerNames[0] || 'Vous', pid: playerIds[0] || null, isAI: false },
            { colorIdx: 2, label: playerNames[1] || 'Studio IA', pid: null, isAI: true },
          ]
        : mode === 'local2'
        ? [
            { colorIdx: 0, label: playerNames[0] || 'Joueur 1', pid: null, isAI: false },
            { colorIdx: 2, label: playerNames[1] || 'Joueur 2', pid: null, isAI: false },
          ]
        : mode === 'local4'
        ? [
            { colorIdx: 0, label: playerNames[0] || 'Rouge', pid: null, isAI: false },
            { colorIdx: 1, label: playerNames[1] || 'Vert', pid: null, isAI: false },
            { colorIdx: 2, label: playerNames[2] || 'Or', pid: null, isAI: false },
            { colorIdx: 3, label: playerNames[3] || 'Bleu', pid: null, isAI: false },
          ]
        : [
            { colorIdx: 0, label: playerNames[0] || 'Vous', pid: playerIds[0] || null, isAI: false },
            { colorIdx: 1, label: 'Bot Vert', pid: null, isAI: true },
            { colorIdx: 2, label: 'Bot Or', pid: null, isAI: true },
            { colorIdx: 3, label: 'Bot Bleu', pid: null, isAI: true },
          ];
  }

  const players = seats.map((s, seatIdx) => ({
    seatIdx,
    colorIdx: s.colorIdx,
    colorId: COLORS[s.colorIdx].id,
    name: s.label,
    pid: s.pid || undefined,
    isAI: s.isAI,
    pawns: [-1, -1, -1, -1],
    finished: false,
  }));

  return {
    id: Math.random().toString(36).slice(2, 9),
    mode,
    players,
    turnSeat: 0,
    phase: 'roll', // 'roll' | 'move' | 'over'
    dice: null,
    consecutiveSixes: 0,
    winners: [],
    lastEvent: `${players[0].name} commence la partie.`,
    turnCount: 0,
    seq: 0,
    lastRoll: null,
    lastMove: null,
  };
}

export function getLegalMoves(state, diceVal = state.dice) {
  if (!diceVal || state.phase === 'over') return [];
  const player = state.players[state.turnSeat];
  if (!player || player.finished) return [];
  const moves = [];
  for (let pawnIdx = 0; pawnIdx < 4; pawnIdx++) {
    const fromStep = player.pawns[pawnIdx];
    if (fromStep === GOAL_STEP) continue;
    if (fromStep === -1) {
      if (diceVal === 6) {
        moves.push({ pawnIdx, fromStep, toStep: 0, enter: true });
      }
    } else if (fromStep + diceVal <= GOAL_STEP) {
      moves.push({ pawnIdx, fromStep, toStep: fromStep + diceVal, enter: false });
    }
  }
  return moves;
}

export function rollDice(state, forcedValue = null) {
  if (state.phase !== 'roll') return { ok: false, reason: 'not_roll_phase' };
  const val = forcedValue !== null ? forcedValue : secureDiceRoll();
  const player = state.players[state.turnSeat];
  const nextSixes = val === 6 ? state.consecutiveSixes + 1 : 0;

  state.seq = (state.seq || 0) + 1;
  state.dice = val;
  state.consecutiveSixes = nextSixes;
  state.lastRoll = { seq: state.seq, seatIdx: player.seatIdx, value: val };

  if (nextSixes >= 3) {
    state.consecutiveSixes = 0;
    state.lastEvent = `${player.name} a fait trois 6 de suite : tour passé.`;
    advanceTurn(state);
    return { ok: true, value: val, tripleSix: true, legalMoves: [] };
  }

  const legalMoves = getLegalMoves(state, val);
  if (legalMoves.length === 0) {
    state.lastEvent = `${player.name} fait ${val} — aucun coup possible.`;
    advanceTurn(state);
    return { ok: true, value: val, noMoves: true, legalMoves: [] };
  }

  state.phase = 'move';
  state.lastEvent = `${player.name} a tiré ${val}.`;
  return { ok: true, value: val, legalMoves };
}

export function applyMove(state, pawnIdx) {
  if (state.phase !== 'move') return { ok: false, reason: 'not_move_phase' };
  const legal = getLegalMoves(state);
  const move = legal.find((m) => m.pawnIdx === pawnIdx);
  if (!move) return { ok: false, reason: 'illegal_move' };

  const player = state.players[state.turnSeat];
  const usedDice = state.dice;
  const fromStep = move.fromStep;
  const toStep = move.toStep;
  player.pawns[pawnIdx] = toStep;

  const captures = [];
  const targetTrack = globalTrackIndex(player.colorIdx, toStep);
  if (targetTrack !== null && !SAFE_TRACK_INDICES.has(targetTrack)) {
    for (const opp of state.players) {
      if (opp.seatIdx === player.seatIdx) continue;
      for (let opi = 0; opi < 4; opi++) {
        const oppTrack = globalTrackIndex(opp.colorIdx, opp.pawns[opi]);
        if (oppTrack === targetTrack) {
          opp.pawns[opi] = -1;
          captures.push({ seatIdx: opp.seatIdx, colorIdx: opp.colorIdx, pawnIdx: opi, name: opp.name });
        }
      }
    }
  }

  const reachedGoal = toStep === GOAL_STEP;
  if (reachedGoal && player.pawns.every((s) => s === GOAL_STEP)) {
    player.finished = true;
    state.winners.push(player.seatIdx);
  }

  state.seq = (state.seq || 0) + 1;
  const activePlayers = state.players.filter((p) => !p.finished);
  if (activePlayers.length <= 1) {
    if (activePlayers.length === 1) {
      state.winners.push(activePlayers[0].seatIdx);
      activePlayers[0].finished = true;
    }
    state.phase = 'over';
    const champ = state.players[state.winners[0]];
    state.lastEvent = `${champ.name} remporte la partie !`;
    state.lastMove = {
      seq: state.seq,
      seatIdx: player.seatIdx,
      colorIdx: player.colorIdx,
      pawnIdx,
      fromStep,
      toStep,
      dice: usedDice,
      capturesCount: captures.length,
      reachedGoal,
      gameOver: true,
    };
    return { ok: true, move, captures, reachedGoal, bonusTurn: false, gameOver: true };
  }

  const bonusTurn = !player.finished && (usedDice === 6 || captures.length > 0 || reachedGoal);
  if (captures.length > 0) {
    state.lastEvent = `${player.name} capture un pion de ${captures[0].name} — tour bonus !`;
  } else if (reachedGoal) {
    state.lastEvent = `${player.name} place un pion au centre — tour bonus !`;
  } else if (usedDice === 6) {
    state.lastEvent = `${player.name} rejoue grâce au 6.`;
  } else {
    state.lastEvent = `${player.name} avance un pion.`;
  }

  state.lastMove = {
    seq: state.seq,
    seatIdx: player.seatIdx,
    colorIdx: player.colorIdx,
    pawnIdx,
    fromStep,
    toStep,
    dice: usedDice,
    capturesCount: captures.length,
    reachedGoal,
    gameOver: false,
  };

  if (bonusTurn) {
    state.phase = 'roll';
    state.dice = null;
  } else {
    state.consecutiveSixes = 0;
    advanceTurn(state);
  }

  return { ok: true, move, captures, reachedGoal, bonusTurn, gameOver: false };
}

function advanceTurn(state) {
  const n = state.players.length;
  for (let i = 1; i <= n; i++) {
    const next = (state.turnSeat + i) % n;
    if (!state.players[next].finished) {
      state.turnSeat = next;
      state.phase = 'roll';
      state.dice = null;
      state.turnCount += 1;
      return;
    }
  }
  state.phase = 'over';
}

export function chooseAIMove(state) {
  const legal = getLegalMoves(state);
  if (legal.length === 0) return null;
  if (legal.length === 1) return legal[0].pawnIdx;

  const player = state.players[state.turnSeat];
  let bestIdx = legal[0].pawnIdx;
  let bestScore = -Infinity;

  for (const m of legal) {
    let score = 0;
    const toTrack = globalTrackIndex(player.colorIdx, m.toStep);
    const fromTrack = globalTrackIndex(player.colorIdx, m.fromStep);

    if (m.toStep === GOAL_STEP) score += 140;
    if (m.enter) score += 65;
    if (m.fromStep <= 50 && m.toStep > 50) score += 85;

    if (toTrack !== null && !SAFE_TRACK_INDICES.has(toTrack)) {
      for (const opp of state.players) {
        if (opp.seatIdx === player.seatIdx) continue;
        for (const s of opp.pawns) {
          const ot = globalTrackIndex(opp.colorIdx, s);
          if (ot === toTrack) score += 120;
          if (ot !== null) {
            const dist = (toTrack - ot + 52) % 52;
            if (dist >= 1 && dist <= 6) score -= 22;
          }
        }
      }
    }

    if (toTrack !== null && SAFE_TRACK_INDICES.has(toTrack)) score += 45;

    if (fromTrack !== null && !SAFE_TRACK_INDICES.has(fromTrack)) {
      for (const opp of state.players) {
        if (opp.seatIdx === player.seatIdx) continue;
        for (const s of opp.pawns) {
          const ot = globalTrackIndex(opp.colorIdx, s);
          if (ot !== null) {
            const dist = (fromTrack - ot + 52) % 52;
            if (dist >= 1 && dist <= 6) score += 32;
          }
        }
      }
    }

    score += m.toStep * 0.4;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = m.pawnIdx;
    }
  }
  return bestIdx;
}
