import {
  AI_LEVELS,
  applyShot,
  chooseAICuePlacement,
  chooseAIShot,
  createPoolGame,
  getGroupRemainingCount,
  needsPocketCall,
  placeCueBall,
  setCalledPocket,
} from './rules.js';
import { POCKETS, clamp, q4 } from './physics.js';
import { createPoolBoard2D } from './board2d.js';
import { renderBallRackHtml } from './duo-bridge.js';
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
import { initLiquidGlass } from '../liquid-glass.js';

function escHtml(val) {
  return String(val ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

const MODES = [
  { id: 'ai_club', mode: 'ai', aiLevel: 'club', title: 'Vs IA — Club', desc: 'Adversaire tactique équilibré' },
  { id: 'ai_master', mode: 'ai', aiLevel: 'master', title: 'Vs IA — Maître', desc: 'Visée chirurgicale et placement précis' },
  { id: 'ai_casual', mode: 'ai', aiLevel: 'casual', title: 'Vs IA — Détente', desc: 'Partie accessible pour s’entraîner' },
  { id: 'local', mode: 'local', aiLevel: 'club', title: 'Duo local (2 joueurs)', desc: 'Pass & Play sur le même écran' },
  { id: 'practice', mode: 'practice', aiLevel: 'club', title: 'Entraînement libre', desc: 'Solo · Travailler les effets et trajectoires' },
];

const els = {
  stage: document.getElementById('table-stage'),
  playersBar: document.getElementById('players-bar'),
  modeSummary: document.getElementById('mode-summary'),
  bottomDock: document.getElementById('bottom-dock'),
  spinPad: document.getElementById('spin-pad'),
  spinDot: document.getElementById('spin-dot'),
  spinLabel: document.getElementById('spin-label'),
  spinReset: document.getElementById('spin-reset'),
  statusTurn: document.getElementById('status-turn'),
  statusSub: document.getElementById('status-sub'),
  nudgeLeft: document.getElementById('nudge-left'),
  nudgeRight: document.getElementById('nudge-right'),
  aimWheel: document.getElementById('aim-wheel'),
  aimGrip: document.querySelector('#aim-wheel .vaim-grip'),
  powerTrack: document.getElementById('power-track'),
  powerFill: document.getElementById('power-fill'),
  powerThumb: document.getElementById('power-cue-thumb'),
  powerText: document.getElementById('power-text'),
  muteBtn: document.getElementById('mute-btn'),
  rulesBtn: document.getElementById('rules-btn'),
  setupBtn: document.getElementById('setup-btn'),
  modal: document.getElementById('mode-modal'),
  modeList: document.getElementById('mode-list'),
  closeModal: document.getElementById('close-modal'),
  startModeBtn: document.getElementById('start-mode-btn'),
  prefsDetails: document.getElementById('prefs-details'),
  prefsSummaryVal: document.getElementById('prefs-summary-val'),
  rulesModal: document.getElementById('rules-modal'),
  closeRules: document.getElementById('close-rules'),
  winModal: document.getElementById('win-modal'),
  winTitle: document.getElementById('win-title'),
  winSub: document.getElementById('win-sub'),
  winStats: document.getElementById('win-stats'),
  winModeBtn: document.getElementById('win-mode-btn'),
  replayBtn: document.getElementById('replay-btn'),
};

const savedName = (() => {
  try { return (localStorage.getItem('aov_name') || '').trim(); } catch { return ''; }
})();
const IS_ANDROID_APK = Boolean(window.DuovaNative);
const IS_IOS = /iphone|ipad|ipod/i.test(navigator.userAgent || '');
const ALLOW_CLASSIC = IS_IOS && !IS_ANDROID_APK;
const savedDesign = (() => {
  if (!ALLOW_CLASSIC) return 'glass';
  try { return localStorage.getItem('aov_design') === 'classic' ? 'classic' : 'glass'; } catch { return 'glass'; }
})();
document.documentElement.dataset.design = savedDesign;

let currentModeId = 'ai_club';
let draftModeId = currentModeId;
let preferredAiId = 'ai_club';
let currentTheme = (() => {
  try {
    const t = localStorage.getItem('aov_theme');
    if (t === 'light') return 'alabaster';
    if (t === 'dark') return 'obsidian';
    if (window.matchMedia?.('(prefers-color-scheme: light)')?.matches) return 'alabaster';
  } catch {}
  return 'obsidian';
})();
document.documentElement.setAttribute('data-studio', currentTheme);
document.querySelectorAll('[data-theme]').forEach((b) => b.classList.toggle('on', b.dataset.theme === currentTheme));
let currentFelt = 'tournament';
let game = createPoolGame({ mode: 'ai', aiLevel: 'club', playerNames: [savedName || 'Vous', 'IA (Club)'] });
let busy = false;
let aiTimer = 0;
let spinX = 0;
let spinY = 0;
let currentPower = 0;
let spaceChargeId = 0;
let lastTurnKey = '';

function syncThemeColor() {
  const tc = savedDesign === 'classic'
    ? (currentTheme === 'alabaster' ? '#f7f6f3' : '#101012')
    : (currentTheme === 'alabaster' ? '#f3f1ec' : '#08090c');
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', tc));
}
syncThemeColor();

initLiquidGlass({
  isActive: () => document.documentElement.dataset.design !== 'classic',
  isDark: () => currentTheme !== 'alabaster',
  rules: [
    { selector: '.modal-card', profile: 'pop' },
    { selector: '.hud-btn', profile: 'pill' },
    { selector: '.top-bar, .bottom-dock, .pcard, .seg-group', profile: 'bar' },
  ],
});

const boardApi = createPoolBoard2D(els.stage, {
  onCallPocket: (pocketId) => {
    if (busy || game.phase === 'over') return;
    if (setCalledPocket(game, pocketId)) {
      const pk = POCKETS[pocketId];
      boardApi.showCallout(`Poche annoncée : ${pk?.label || ''}`);
      renderHud();
    }
  },
  onPlaceCue: (x, y) => {
    placeCueBall(game, x, y);
    renderHud();
  },
  onSound: (kind, intensity) => {
    if (kind === 'cue') playCueStrike(intensity);
    else if (kind === 'ball') playBallHit(intensity);
    else if (kind === 'rail') playCushionHit(intensity);
    else if (kind === 'pocket') playPocketDrop();
  },
});
boardApi.setStudioTheme?.(currentTheme);

function formatSpinLabel(x, y) {
  const parts = [];
  if (y > 0.22) parts.push('Coulé');
  else if (y < -0.22) parts.push('Rétro');
  if (x < -0.22) parts.push('Gauche');
  else if (x > 0.22) parts.push('Droite');
  return parts.length ? parts.join(' · ') : 'Centre';
}

function updateSpinUi() {
  const pctX = 50 + spinX * 36;
  const pctY = 50 - spinY * 36;
  els.spinDot.style.left = `${pctX}%`;
  els.spinDot.style.top = `${pctY}%`;
  els.spinLabel.textContent = formatSpinLabel(spinX, spinY);
  els.spinReset.classList.toggle('active', Math.hypot(spinX, spinY) > 0.08);
  boardApi.setSpin(spinX, spinY);
}

function updatePowerUi(val) {
  currentPower = clamp(val, 0, 1);
  const pct = Math.round(currentPower * 100);
  els.powerFill.style.height = `${pct}%`;
  const slotH = els.powerTrack.clientHeight || 220;
  const maxMove = Math.max(40, Math.round(slotH * 0.56));
  els.powerThumb.style.transform = `translateY(${Math.round(currentPower * maxMove)}px)`;
  els.powerTrack.setAttribute('aria-valuenow', String(pct));
  els.powerText.classList.toggle('active', pct >= 6);
  if (pct === 0) {
    els.powerText.textContent = 'Tirer ↓';
  } else if (pct < 6) {
    els.powerText.textContent = 'Annuler';
  } else {
    els.powerText.textContent = `${pct}%`;
  }
  boardApi.setPullPower(currentPower);
}

let lastPlayersHtml = '';
function renderPlayers() {
  const list = game.mode === 'practice' ? [game.players[0]] : game.players;
  els.playersBar.style.gridTemplateColumns = list.length === 1 ? 'minmax(0,1fr)' : 'repeat(2, minmax(0,1fr))';
  const html = list
    .map((p) => {
      const active = game.phase !== 'over' && game.turnSeat === p.seatIdx;
      const rem = p.group ? getGroupRemainingCount(game.balls, p.group) : 7;
      let stateText = 'En attente';
      if (game.phase === 'over' && game.winnerSeat === p.seatIdx) stateText = 'Vainqueur';
      else if (active) {
        if (p.isAI) stateText = 'Réfléchit…';
        else if (game.phase === 'place') stateText = 'Bille en main';
        else if (needsPocketCall(game, p.seatIdx) && game.calledPocket === null) stateText = 'Annoncer poche';
        else stateText = 'À vous';
      } else if (p.isAI) {
        stateText = `IA · ${AI_LEVELS[game.aiLevel]?.label || 'Club'}`;
      }

      const grpText = p.group
        ? `${p.group === 'solids' ? 'Pleines 1–7' : 'Rayées 9–15'} · ${rem} rest.`
        : 'Table ouverte';
      const grpCls = p.group === 'solids' ? 'solid' : p.group === 'stripes' ? 'stripe' : 'open';

      return `<div class="pcard${active ? ' on' : ''}">
        <div class="pcard-meta">
          <div class="pcard-top">
            ${active ? '<span class="pcard-live-dot" aria-hidden="true"></span>' : ''}
            <span class="pcard-name">${escHtml(p.name)}</span>
            <span class="pcard-state">${escHtml(stateText)}</span>
          </div>
          <span class="pcard-grp"><span class="grp-swatch ${grpCls}" aria-hidden="true"></span>${escHtml(grpText)}</span>
        </div>
        ${renderBallRackHtml(game.balls, p.group)}
      </div>`;
    })
    .join('');

  if (lastPlayersHtml !== html) {
    lastPlayersHtml = html;
    els.playersBar.innerHTML = html;
  }
}

function renderHud(extraSync = {}) {
  renderPlayers();
  const modeMeta = MODES.find((m) => m.id === currentModeId);
  if (els.modeSummary && modeMeta) els.modeSummary.textContent = modeMeta.title;

  const cur = game.players[game.turnSeat];
  const canPlay = !busy && game.phase !== 'over' && cur && !cur.isAI;
  const mustCall = canPlay && needsPocketCall(game, game.turnSeat) && game.calledPocket === null;

  els.bottomDock.classList.toggle('my-turn', canPlay);
  els.powerTrack.classList.toggle('my-turn', canPlay && !mustCall);
  els.powerTrack.classList.toggle('disabled', !canPlay || mustCall);
  els.aimWheel?.classList.toggle('disabled', !canPlay);
  els.nudgeLeft.disabled = !canPlay;
  els.nudgeRight.disabled = !canPlay;

  if (game.phase === 'over') {
    const champ = game.players[game.winnerSeat];
    els.statusTurn.textContent = `${champ.name} remporte la partie`;
    els.statusSub.textContent = game.winReason;
    els.winTitle.textContent = `${champ.name} gagne`;
    els.winSub.textContent = game.winReason;
    els.winStats.innerHTML = game.players
      .slice(0, game.mode === 'practice' ? 1 : 2)
      .map(
        (pl) => `<div class="wstat"><small>${escHtml(pl.name)}</small><b>${pl.stats.pots} billes · série max ${pl.stats.maxStreak} · ${pl.stats.fouls} faute${pl.stats.fouls > 1 ? 's' : ''}</b></div>`
      )
      .join('');
    els.winModal.classList.add('open');
  } else if (cur.isAI) {
    els.statusTurn.textContent = `Tour de ${cur.name}`;
    els.statusSub.textContent = game.lastEvent;
  } else if (mustCall) {
    els.statusTurn.textContent = `${cur.name} · Annoncer une poche`;
    els.statusSub.textContent = 'Touchez une des 6 poches dorées pour la bille 8';
  } else if (game.phase === 'place') {
    els.statusTurn.textContent = `${cur.name} · Bille en main`;
    els.statusSub.textContent = game.ballInHandBehindHead
      ? 'Déplacez la blanche derrière la ligne puis tirez'
      : 'Placez la bille blanche où vous voulez sur le tapis';
  } else {
    els.statusTurn.textContent = `${cur.name} · Tour ${game.turnCount}`;
    els.statusSub.textContent = game.lastEvent;
  }

  const turnKey = `${game.seq}:${game.turnSeat}`;
  const isNewTurn = !busy && turnKey !== lastTurnKey;
  lastTurnKey = turnKey;
  if (isNewTurn && canPlay) {
    if (mustCall) boardApi.showCallout('Touchez une poche pour la 8');
    else if (game.phase === 'place') boardApi.showCallout('Bille en main · Placez la blanche');
  }

  boardApi.syncState(game, {
    canInteract: canPlay,
    spinX,
    spinY,
    autoAim: isNewTurn,
    ...extraSync,
  });
}

function executeShot(params) {
  if (busy || game.phase === 'over') return;
  if (needsPocketCall(game, game.turnSeat) && !Number.isInteger(params.calledPocket ?? game.calledPocket)) {
    boardApi.showCallout('Annoncez d’abord une poche sur la table');
    return;
  }

  const res = applyShot(game, params);
  if (!res.ok) return;

  busy = true;
  updatePowerUi(0);

  renderHud({
    animateShot: game.lastShot,
    onShotSettled: () => {
      busy = false;
      if (res.foulReason) {
        playFoul();
        boardApi.showCallout(`Faute : ${res.foulReason}`);
      } else if (res.groupClaimed) {
        boardApi.showCallout(res.groupClaimed === 'solids' ? 'Pleines (1–7) attribuées' : 'Rayées (9–15) attribuées');
      }
      if (res.gameOver) {
        playWin();
        window.DUOVA_TELEMETRY?.track('pool_standalone_win', { mode: currentModeId, turns: game.turnCount }, 'game', 'info');
      }
      spinX = 0;
      spinY = 0;
      updateSpinUi();
      renderHud();
      scheduleAI();
    },
  });
}

function scheduleAI() {
  clearTimeout(aiTimer);
  if (game.phase === 'over') return;
  const cur = game.players[game.turnSeat];
  if (!cur || !cur.isAI) return;

  aiTimer = window.setTimeout(() => {
    if (game.phase === 'place' && game.ballInHand) {
      const spot = chooseAICuePlacement(game);
      placeCueBall(game, spot.x, spot.y);
      renderHud();
    }
    const shot = chooseAIShot(game);
    if (!shot) return;
    boardApi.setAimAngle(shot.angle);
    if (Number.isInteger(shot.calledPocket)) {
      setCalledPocket(game, shot.calledPocket);
    }
    aiTimer = window.setTimeout(() => {
      executeShot(shot);
    }, 520);
  }, 620);
}

// Spin Pad Interaction
let spinDragging = false;
function applySpinFromEvent(e) {
  const r = els.spinPad.getBoundingClientRect();
  const nx = clamp(((e.clientX - r.left) / (r.width || 1) - 0.5) * 2.4, -1, 1);
  const ny = clamp((0.5 - (e.clientY - r.top) / (r.height || 1)) * 2.4, -1, 1);
  const mag = Math.hypot(nx, ny);
  spinX = q4(mag > 1 ? nx / mag : nx);
  spinY = q4(mag > 1 ? ny / mag : ny);
  updateSpinUi();
}
els.spinPad.addEventListener('pointerdown', (e) => {
  spinDragging = true;
  els.spinPad.setPointerCapture(e.pointerId);
  applySpinFromEvent(e);
});
els.spinPad.addEventListener('pointermove', (e) => {
  if (spinDragging) applySpinFromEvent(e);
});
els.spinPad.addEventListener('pointerup', () => { spinDragging = false; });
els.spinPad.addEventListener('pointercancel', () => { spinDragging = false; });
els.spinPad.addEventListener('dblclick', () => {
  spinX = 0; spinY = 0; updateSpinUi();
});
els.spinReset.addEventListener('click', () => {
  spinX = 0; spinY = 0; updateSpinUi();
});

// Vertical Cue Power Pull Interaction (drag downward to pull cue & charge shot)
let powerDragging = false;
let powerStartY = 0;
function powerFromEvent(e) {
  const r = els.powerTrack.getBoundingClientRect();
  const travel = Math.max(96, r.height * 0.62);
  return clamp((e.clientY - powerStartY) / travel, 0, 1);
}
els.powerTrack.addEventListener('pointerdown', (e) => {
  const cur = game.players[game.turnSeat];
  if (busy || game.phase === 'over' || !cur || cur.isAI) return;
  if (needsPocketCall(game, game.turnSeat) && game.calledPocket === null) {
    boardApi.showCallout('Touchez une poche pour l’annoncer');
    return;
  }
  powerDragging = true;
  powerStartY = e.clientY;
  els.powerTrack.setPointerCapture(e.pointerId);
  updatePowerUi(0);
});
els.powerTrack.addEventListener('pointermove', (e) => {
  if (!powerDragging) return;
  updatePowerUi(powerFromEvent(e));
});
function releasePowerDrag() {
  if (!powerDragging) return;
  powerDragging = false;
  const p = currentPower;
  if (p >= 0.06) {
    executeShot({
      angle: boardApi.getAimAngle(),
      power: p,
      spinX,
      spinY,
      calledPocket: game.calledPocket,
    });
  } else {
    updatePowerUi(0);
  }
}
els.powerTrack.addEventListener('pointerup', releasePowerDrag);
els.powerTrack.addEventListener('pointercancel', () => {
  powerDragging = false;
  updatePowerUi(0);
});

// Fine Aim Nudge Buttons (click + press-and-hold) & Right Precision Aim Wheel
function wireHoldNudge(btn, stepRad) {
  let holdDelay = 0;
  let holdTick = 0;
  const stopHold = () => {
    clearTimeout(holdDelay);
    clearInterval(holdTick);
  };
  btn.addEventListener('pointerdown', (e) => {
    if (btn.disabled || busy || game.phase === 'over') return;
    e.preventDefault();
    boardApi.nudgeAim(stepRad);
    stopHold();
    holdDelay = window.setTimeout(() => {
      holdTick = window.setInterval(() => {
        if (!busy && game.phase !== 'over') boardApi.nudgeAim(stepRad);
        else stopHold();
      }, 45);
    }, 240);
  });
  btn.addEventListener('pointerup', stopHold);
  btn.addEventListener('pointercancel', stopHold);
  btn.addEventListener('pointerleave', stopHold);
}
wireHoldNudge(els.nudgeLeft, -0.007);
wireHoldNudge(els.nudgeRight, 0.007);

if (els.aimWheel) {
  let wheelDragging = false;
  let wheelLastY = 0;
  let wheelOffset = 0;
  els.aimWheel.addEventListener('pointerdown', (e) => {
    const cur = game.players[game.turnSeat];
    if (busy || game.phase === 'over' || !cur || cur.isAI) return;
    wheelDragging = true;
    wheelLastY = e.clientY;
    els.aimWheel.setPointerCapture(e.pointerId);
  });
  els.aimWheel.addEventListener('pointermove', (e) => {
    if (!wheelDragging) return;
    const dy = e.clientY - wheelLastY;
    wheelLastY = e.clientY;
    wheelOffset = (wheelOffset + dy) % 10;
    if (els.aimGrip) els.aimGrip.style.backgroundPosition = `0 ${wheelOffset}px`;
    boardApi.nudgeAim(dy * 0.0032);
  });
  const endWheel = () => { wheelDragging = false; };
  els.aimWheel.addEventListener('pointerup', endWheel);
  els.aimWheel.addEventListener('pointercancel', endWheel);
}

const AI_DIFF_OPTS = [
  { id: 'ai_casual', label: 'Détente' },
  { id: 'ai_club', label: 'Club' },
  { id: 'ai_master', label: 'Maître' },
];

const FELT_LABELS = { tournament: 'Tournoi', emerald: 'Émeraude', burgundy: 'Bordeaux' };
const THEME_LABELS = { obsidian: 'Obsidienne', alabaster: 'Albâtre' };

function syncPrefsSummary() {
  if (!els.prefsSummaryVal) return;
  els.prefsSummaryVal.textContent = `${FELT_LABELS[currentFelt] || 'Tournoi'} · ${THEME_LABELS[currentTheme] || 'Obsidienne'}`;
}

function renderModeOptions() {
  const isAi = draftModeId.startsWith('ai_');
  const activeAi = AI_DIFF_OPTS.find((d) => d.id === (isAi ? draftModeId : preferredAiId)) || AI_DIFF_OPTS[1];

  const aiCard = `<div class="mode-card${isAi ? ' on' : ''}">
    <button class="mode-opt" type="button" data-group="ai" aria-pressed="${isAi ? 'true' : 'false'}">
      <b>Contre l’IA</b>
      <span class="mode-meta">${escHtml(activeAi.label)}</span>
    </button>
    ${isAi ? `<div class="ai-diff-row">
      <div class="ai-diff-seg" role="group" aria-label="Niveau de l’IA">
        ${AI_DIFF_OPTS.map((d) => `<button class="ai-diff-btn${draftModeId === d.id ? ' on' : ''}" type="button" data-ai-mode="${escHtml(d.id)}" aria-pressed="${draftModeId === d.id ? 'true' : 'false'}">${escHtml(d.label)}</button>`).join('')}
      </div>
    </div>` : ''}
  </div>`;

  const localOn = draftModeId === 'local';
  const localCard = `<div class="mode-card${localOn ? ' on' : ''}">
    <button class="mode-opt" type="button" data-mode="local" aria-pressed="${localOn ? 'true' : 'false'}">
      <b>Duo local</b>
      <span class="mode-meta">2 joueurs</span>
    </button>
  </div>`;

  const practiceOn = draftModeId === 'practice';
  const practiceCard = `<div class="mode-card${practiceOn ? ' on' : ''}">
    <button class="mode-opt" type="button" data-mode="practice" aria-pressed="${practiceOn ? 'true' : 'false'}">
      <b>Entraînement</b>
      <span class="mode-meta">Solo</span>
    </button>
  </div>`;

  els.modeList.innerHTML = aiCard + localCard + practiceCard;
}

function openModeModal() {
  draftModeId = currentModeId;
  if (currentModeId.startsWith('ai_')) preferredAiId = currentModeId;
  if (els.prefsDetails) els.prefsDetails.open = false;
  syncPrefsSummary();
  renderModeOptions();
  els.modal.classList.add('open');
}

function startNewGame(modeId) {
  const cfg = MODES.find((m) => m.id === modeId) || MODES[0];
  currentModeId = cfg.id;
  draftModeId = cfg.id;
  if (cfg.id.startsWith('ai_')) preferredAiId = cfg.id;
  clearTimeout(aiTimer);
  busy = false;
  spinX = 0;
  spinY = 0;
  updateSpinUi();
  updatePowerUi(0);
  els.winModal.classList.remove('open');
  els.modal.classList.remove('open');

  const p1 = savedName || (cfg.mode === 'local' ? 'Joueur 1' : 'Vous');
  const p2 = cfg.mode === 'ai'
    ? `IA (${AI_LEVELS[cfg.aiLevel]?.label || 'Club'})`
    : cfg.mode === 'local'
      ? 'Joueur 2'
      : 'Solo';
  game = createPoolGame({ mode: cfg.mode, aiLevel: cfg.aiLevel, playerNames: [p1, p2] });
  lastTurnKey = '';
  window.DUOVA_TELEMETRY?.track('pool_standalone_start', { mode: modeId }, 'game', 'info');
  renderModeOptions();
  renderHud();
  scheduleAI();
}

els.muteBtn.addEventListener('click', () => {
  setMuted(!isMuted());
  const muted = isMuted();
  els.muteBtn.innerHTML = muted
    ? '<svg class="mute-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg><span class="mute-lbl">Son : Off</span>'
    : '<svg class="mute-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg><span class="mute-lbl">Son : On</span>';
  els.muteBtn.setAttribute('aria-label', muted ? 'Activer le son' : 'Couper le son');
});
els.rulesBtn.addEventListener('click', () => els.rulesModal.classList.add('open'));
els.closeRules.addEventListener('click', () => els.rulesModal.classList.remove('open'));
els.rulesModal.addEventListener('click', (e) => {
  if (e.target === els.rulesModal) els.rulesModal.classList.remove('open');
});
els.setupBtn.addEventListener('click', openModeModal);
els.closeModal.addEventListener('click', () => els.modal.classList.remove('open'));
els.modal.addEventListener('click', (e) => {
  if (e.target === els.modal) els.modal.classList.remove('open');
});
els.modeList.addEventListener('click', (e) => {
  const aiBtn = e.target.closest('[data-ai-mode]');
  if (aiBtn) {
    preferredAiId = aiBtn.dataset.aiMode;
    draftModeId = preferredAiId;
    renderModeOptions();
    return;
  }
  const groupBtn = e.target.closest('[data-group="ai"]');
  if (groupBtn) {
    draftModeId = preferredAiId;
    renderModeOptions();
    return;
  }
  const modeBtn = e.target.closest('[data-mode]');
  if (modeBtn) {
    draftModeId = modeBtn.dataset.mode;
    renderModeOptions();
  }
});
els.startModeBtn?.addEventListener('click', () => startNewGame(draftModeId));
els.replayBtn.addEventListener('click', () => startNewGame(currentModeId));
els.winModeBtn.addEventListener('click', () => {
  els.winModal.classList.remove('open');
  openModeModal();
});

document.querySelectorAll('[data-theme]').forEach((btn) => {
  btn.addEventListener('click', () => {
    currentTheme = btn.dataset.theme;
    document.documentElement.setAttribute('data-studio', currentTheme);
    syncThemeColor();
    syncPrefsSummary();
    document.querySelectorAll('[data-theme]').forEach((b) => b.classList.toggle('on', b.dataset.theme === currentTheme));
    boardApi.setStudioTheme(currentTheme);
  });
});

document.querySelectorAll('[data-felt]').forEach((btn) => {
  btn.addEventListener('click', () => {
    currentFelt = btn.dataset.felt;
    syncPrefsSummary();
    document.querySelectorAll('[data-felt]').forEach((b) => b.classList.toggle('on', b.dataset.felt === currentFelt));
    boardApi.setFeltTheme(currentFelt);
  });
});

// Keyboard shortcuts: Left/Right fine aim, Space hold-and-release power shot
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    els.modal.classList.remove('open');
    els.rulesModal.classList.remove('open');
    return;
  }
  const cur = game.players[game.turnSeat];
  if (busy || game.phase === 'over' || !cur || cur.isAI) return;
  if (els.modal.classList.contains('open') || els.rulesModal.classList.contains('open') || els.winModal.classList.contains('open')) return;

  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    boardApi.nudgeAim(e.shiftKey ? -0.004 : -0.02);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    boardApi.nudgeAim(e.shiftKey ? 0.004 : 0.02);
  } else if (e.code === 'Space' && !e.repeat) {
    e.preventDefault();
    if (needsPocketCall(game, game.turnSeat) && game.calledPocket === null) {
      boardApi.showCallout('Annoncez d’abord une poche sur la table');
      return;
    }
    let dir = 1;
    let p = 0.08;
    updatePowerUi(p);
    clearInterval(spaceChargeId);
    spaceChargeId = window.setInterval(() => {
      p += dir * 0.026;
      if (p >= 1) { p = 1; dir = -1; }
      else if (p <= 0.08) { p = 0.08; dir = 1; }
      updatePowerUi(p);
    }, 16);
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && spaceChargeId) {
    e.preventDefault();
    clearInterval(spaceChargeId);
    spaceChargeId = 0;
    const p = currentPower;
    if (p >= 0.06) {
      executeShot({
        angle: boardApi.getAimAngle(),
        power: p,
        spinX,
        spinY,
        calledPocket: game.calledPocket,
      });
    } else {
      updatePowerUi(0);
    }
  }
});

window.addEventListener('beforeunload', () => {
  clearTimeout(aiTimer);
  clearInterval(spaceChargeId);
  boardApi.dispose();
});

syncPrefsSummary();
renderModeOptions();
updateSpinUi();
updatePowerUi(0);
renderHud();
