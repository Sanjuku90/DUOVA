import { POCKETS, ballGroup } from './physics.js';
import {
  AI_LEVELS,
  applyShot,
  chooseAICuePlacement,
  chooseAIShot,
  createPoolGame,
  getGroupRemainingCount,
  getShooterTarget,
  isLegalTargetBall,
  needsPocketCall,
  placeCueBall,
  setCalledPocket,
} from './rules.js';
import { BALL_COLORS, FELT_THEMES, createPoolBoard2D } from './board2d.js';
import {
  isMuted,
  playBallHit,
  playCueStrike,
  playCushionHit,
  playFoul,
  playPocketDrop,
  playWin,
  setMuted,
} from './audio.js';

export function renderBallRackHtml(balls, group) {
  if (!group) {
    return '<span class="pool-rack-open">Table ouverte</span>';
  }
  const ids = group === 'solids' ? [1, 2, 3, 4, 5, 6, 7] : [9, 10, 11, 12, 13, 14, 15];
  const byId = new Map((balls || []).map((b) => [b.id, b]));
  const items = ids.map((id) => {
    const b = byId.get(id);
    const potted = b?.potted;
    const sp = BALL_COLORS[id];
    const cls = `pool-mini-ball${sp.stripe ? ' stripe' : ''}${potted ? ' potted' : ''}`;
    return `<span class="${cls}" style="--bcol:${sp.base};--bhi:${sp.hi}" title="${id}">${id}</span>`;
  });
  const eight = byId.get(8);
  const allCleared = ids.every((id) => byId.get(id)?.potted);
  if (allCleared && !eight?.potted) {
    items.push('<span class="pool-mini-ball eight" style="--bcol:#16171d;--bhi:#52525b" title="8">8</span>');
  }
  return `<span class="pool-rack" aria-label="${group === 'solids' ? 'Pleines' : 'Rayées'}">${items.join('')}</span>`;
}

export const DUOVA_POOL = {
  POCKETS,
  BALL_COLORS,
  FELT_THEMES,
  AI_LEVELS,
  ballGroup,
  createPoolGame,
  placeCueBall,
  setCalledPocket,
  applyShot,
  getGroupRemainingCount,
  getShooterTarget,
  isLegalTargetBall,
  needsPocketCall,
  chooseAIShot,
  chooseAICuePlacement,
  createPoolBoard2D,
  renderBallRackHtml,
  playCueStrike,
  playBallHit,
  playCushionHit,
  playPocketDrop,
  playFoul,
  playWin,
  isMuted,
  setMuted,
};

if (typeof window !== 'undefined') {
  window.DUOVA_POOL = DUOVA_POOL;
  window.dispatchEvent(new CustomEvent('duova-pool-ready'));
}
