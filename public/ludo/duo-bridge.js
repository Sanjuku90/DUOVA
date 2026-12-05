import {
  COLORS,
  GOAL_STEP,
  applyMove,
  createGame,
  getLegalMoves,
  rollDice,
} from './engine.js';
import { createLudoBoard2D, renderDie3d, renderDieSvg } from './board2d.js';
import {
  isMuted,
  playCapture,
  playDiceRoll,
  playGoal,
  playHop,
  playWin,
  setMuted,
} from './audio.js';

export const DUOVA_LUDO = {
  COLORS,
  GOAL_STEP,
  createGame,
  rollDice,
  applyMove,
  getLegalMoves,
  createLudoBoard2D,
  renderDie3d,
  renderDieSvg,
  playDiceRoll,
  playHop,
  playCapture,
  playGoal,
  playWin,
  isMuted,
  setMuted,
};

if (typeof window !== 'undefined') {
  window.DUOVA_LUDO = DUOVA_LUDO;
  window.dispatchEvent(new CustomEvent('duova-ludo-ready'));
}
