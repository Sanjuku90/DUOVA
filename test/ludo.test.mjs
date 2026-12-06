import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GOAL_STEP,
  TRACK_COORDS,
  applyMove,
  chooseAIMove,
  computeMovePath,
  createGame,
  getLegalMoves,
  rollDice,
} from '../public/ludo/engine.js';

test('le plateau possède bien 52 cases sur le circuit principal', () => {
  assert.equal(TRACK_COORDS.length, 52);
});

test('un 6 permet de sortir un pion et offre un tour bonus', () => {
  const g = createGame({ mode: 'ai2' });
  const r = rollDice(g, 6);
  assert.equal(r.ok, true);
  assert.equal(r.legalMoves.length, 4);

  const m = applyMove(g, 0);
  assert.equal(m.ok, true);
  assert.equal(g.players[0].pawns[0], 0);
  assert.equal(m.bonusTurn, true);
  assert.equal(g.turnSeat, 0);
  assert.equal(g.phase, 'roll');
});

test('capture sur case non protégée renvoie le pion adverse à la base et donne un bonus', () => {
  const g = createGame({ mode: 'local2' });
  // Red pawn at step 4 (global index 4, unsafe). Yellow start is 26, so step 30 -> (26+30)%52 = 4!
  g.players[0].pawns[0] = 4;
  g.players[1].pawns[0] = 27; // Yellow is seat 1 (colorIdx 2)
  g.turnSeat = 1;
  rollDice(g, 3);
  const res = applyMove(g, 0);
  assert.equal(res.ok, true);
  assert.equal(res.captures.length, 1);
  assert.equal(g.players[0].pawns[0], -1);
  assert.equal(res.bonusTurn, true);
  assert.equal(g.turnSeat, 1);
});

test('l’arrivée exacte au centre termine le jeu quand les 4 pions arrivent', () => {
  const g = createGame({ mode: 'ai2' });
  g.players[0].pawns = [GOAL_STEP, GOAL_STEP, GOAL_STEP, GOAL_STEP - 2];
  rollDice(g, 5); // dépasse -> aucun coup possible
  assert.equal(getLegalMoves(g).length, 0);
  assert.equal(g.turnSeat, 1);

  g.turnSeat = 0;
  g.phase = 'roll';
  rollDice(g, 2);
  const res = applyMove(g, 3);
  assert.equal(res.ok, true);
  assert.equal(res.reachedGoal, true);
  assert.equal(res.gameOver, true);
  assert.equal(g.phase, 'over');
});

test('chooseAIMove sélectionne un coup légal valide', () => {
  const g = createGame({ mode: 'ai2' });
  g.turnSeat = 1;
  rollDice(g, 6);
  const idx = chooseAIMove(g);
  assert.ok(idx !== null && idx >= 0 && idx < 4);
});

test('mode duo associe les identifiants pid et suit seq / lastRoll / lastMove', () => {
  const g = createGame({
    mode: 'duo',
    playerNames: ['Alice', 'Bob'],
    playerIds: ['pid-a', 'pid-b'],
  });
  assert.equal(g.players.length, 2);
  assert.equal(g.players[0].colorIdx, 0);
  assert.equal(g.players[0].pid, 'pid-a');
  assert.equal(g.players[1].colorIdx, 2);
  assert.equal(g.players[1].pid, 'pid-b');
  assert.equal(g.seq, 0);

  // Tirage sans coup légal : dice est effacé après advanceTurn mais lastRoll garde la face tirée
  const r1 = rollDice(g, 3);
  assert.equal(r1.noMoves, true);
  assert.equal(g.seq, 1);
  assert.equal(g.dice, null);
  assert.deepEqual(g.lastRoll, { seq: 1, seatIdx: 0, value: 3 });
  assert.equal(g.turnSeat, 1);

  // Tirage d'un 6 pour Bob puis déplacement d'un pion
  const r2 = rollDice(g, 6);
  assert.equal(r2.ok, true);
  assert.equal(g.seq, 2);
  assert.deepEqual(g.lastRoll, { seq: 2, seatIdx: 1, value: 6 });

  const m = applyMove(g, 0);
  assert.equal(m.ok, true);
  assert.equal(g.seq, 3);
  assert.deepEqual(g.lastMove, {
    seq: 3,
    seatIdx: 1,
    colorIdx: 2,
    pawnIdx: 0,
    fromStep: -1,
    toStep: 0,
    dice: 6,
    capturesCount: 0,
    reachedGoal: false,
    gameOver: false,
  });
});

test('computeMovePath calcule chaque case intermédiaire pour l’animation 2D', () => {
  const exitPath = computeMovePath(0, 0, -1, 0);
  assert.equal(exitPath.length, 2);
  assert.deepEqual(exitPath[1], TRACK_COORDS[0]);

  const hopPath = computeMovePath(0, 0, 2, 5);
  assert.equal(hopPath.length, 4);
  assert.deepEqual(hopPath[0], TRACK_COORDS[2]);
  assert.deepEqual(hopPath[3], TRACK_COORDS[5]);
});

test('mode group gère 3 à 4 joueurs en ligne avec leurs couleurs et rotation des tours', () => {
  const g3 = createGame({
    mode: 'group',
    playerNames: ['Alice', 'Bob', 'Chloé'],
    playerIds: ['p1', 'p2', 'p3'],
  });
  assert.equal(g3.players.length, 3);
  assert.deepEqual(g3.players.map((p) => p.colorIdx), [0, 1, 2]);
  assert.deepEqual(g3.players.map((p) => p.pid), ['p1', 'p2', 'p3']);

  rollDice(g3, 2); // pas de coup légal -> passe au siège 1
  assert.equal(g3.turnSeat, 1);
  rollDice(g3, 3); // passe au siège 2
  assert.equal(g3.turnSeat, 2);
  rollDice(g3, 4); // revient au siège 0
  assert.equal(g3.turnSeat, 0);

  const g4 = createGame({
    mode: 'group',
    playerNames: ['A', 'B', 'C', 'D', 'E'],
    playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
  });
  assert.equal(g4.players.length, 4);
  assert.deepEqual(g4.players.map((p) => p.colorIdx), [0, 1, 2, 3]);
});

