import {
  COLORS,
  GOAL_STEP,
  applyMove,
  chooseAIMove,
  createGame,
  getLegalMoves,
  rollDice,
} from './engine.js';
import {
  isMuted,
  playCapture,
  playDiceRoll,
  playGoal,
  playHop,
  playWin,
  setMuted,
} from './audio.js';
import { createLudoBoard2D, renderDie3d } from './board2d.js';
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
  { id: 'ai2', title: 'Duel contre l’IA', desc: '1v1 face-à-face · Rouge contre Or' },
  { id: 'ai4', title: '4 joueurs avec IA', desc: 'Vous contre 3 adversaires automatiques' },
  { id: 'local2', title: 'Duo local (2 joueurs)', desc: 'Sur le même écran · Chacun son tour' },
  { id: 'local4', title: '4 joueurs local', desc: 'Pass & Play à quatre joueurs' },
];

const els = {
  boardStage: document.getElementById('board-stage'),
  playersBar: document.getElementById('players-bar'),
  modeSummary: document.getElementById('mode-summary'),
  bottomDock: document.getElementById('bottom-dock'),
  dieFace: document.getElementById('die-face'),
  rollBtn: document.getElementById('roll-btn'),
  statusTurn: document.getElementById('status-turn'),
  statusSub: document.getElementById('status-sub'),
  muteBtn: document.getElementById('mute-btn'),
  setupBtn: document.getElementById('setup-btn'),
  modal: document.getElementById('mode-modal'),
  modeList: document.getElementById('mode-list'),
  closeModal: document.getElementById('close-modal'),
  winModal: document.getElementById('win-modal'),
  winTitle: document.getElementById('win-title'),
  winSub: document.getElementById('win-sub'),
  winModeBtn: document.getElementById('win-mode-btn'),
  replayBtn: document.getElementById('replay-btn'),
};

const savedName = (() => {
  try {
    return (localStorage.getItem('aov_name') || '').trim();
  } catch {
    return '';
  }
})();

const IS_ANDROID_APK = Boolean(window.DuovaNative);
const IS_IOS = /iphone|ipad|ipod/i.test(navigator.userAgent || '');
const ALLOW_CLASSIC = IS_IOS && !IS_ANDROID_APK;
const savedDesign = (() => {
  if (!ALLOW_CLASSIC) return 'glass';
  try {
    return localStorage.getItem('aov_design') === 'classic' ? 'classic' : 'glass';
  } catch {
    return 'glass';
  }
})();
document.documentElement.dataset.design = savedDesign;

let game = createGame({ mode: 'ai2', playerNames: [savedName || 'Vous'] });
let busy = false;
let rollingVisual = false;
let rollingSpin = false;
let rollingFace = null;
let aiTimer = 0;
let rollTimer = 0;
let currentMode = 'ai2';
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

const boardApi = createLudoBoard2D(els.boardStage, {
  onCenterClick: () => handleRoll(),
  onPawnClick: (colorIdx, pawnIdx) => handlePawnPick(colorIdx, pawnIdx),
});
boardApi.setStudioTheme?.(currentTheme);

let lastPlayersHtml = '';
function renderPlayers() {
  const isFour = game.players.length > 2;
  els.playersBar.classList.toggle('four-p', isFour);

  const html = game.players
    .map((p) => {
      const done = p.pawns.filter((s) => s === GOAL_STEP).length;
      const out = p.pawns.filter((s) => s >= 0 && s < GOAL_STEP).length;
      const active = game.phase !== 'over' && game.turnSeat === p.seatIdx;
      const c = COLORS[p.colorIdx];
      let stateText = 'En attente';
      if (game.phase === 'over' && game.winners[0] === p.seatIdx) {
        stateText = 'Vainqueur';
      } else if (active) {
        stateText = p.isAI ? 'Joue…' : game.phase === 'move' ? 'Choisir pion' : 'À vous';
      } else if (p.isAI) {
        stateText = 'Automate';
      }

      let pips = '';
      for (let i = 0; i < 4; i++) {
        const cls = i < done ? ' done' : i < done + out ? ' out' : '';
        pips += `<span class="pcard-pip${cls}"></span>`;
      }

      return `<div class="pcard${active ? ' on' : ''}" style="--pcol:${c.css}">
        <div class="pcard-left">
          <span class="swatch" style="background:radial-gradient(circle at 32% 30%, ${c.hi}, ${c.css} 62%, ${c.rim})"></span>
          <div class="pcard-meta">
            <span class="pcard-name">${escHtml(p.name)}</span>
            <span class="pcard-state">${escHtml(stateText)}</span>
          </div>
        </div>
        <div class="pcard-right">
          <span class="pcard-pips" aria-hidden="true">${pips}</span>
          <span class="pcard-score">${done}/4</span>
        </div>
      </div>`;
    })
    .join('');

  if (lastPlayersHtml !== html) {
    lastPlayersHtml = html;
    els.playersBar.innerHTML = html;
  }
}

function renderHud(syncOpts = {}) {
  renderPlayers();
  const modeMeta = MODES.find((m) => m.id === currentMode);
  if (els.modeSummary && modeMeta) {
    els.modeSummary.textContent = modeMeta.title;
  }

  const cur = game.players[game.turnSeat];
  const canRollNow = !busy && game.phase === 'roll' && cur && !cur.isAI;
  const canPickNow = !busy && game.phase === 'move' && cur && !cur.isAI;
  const legal = game.phase === 'move' ? getLegalMoves(game) : [];

  const shownDie = rollingVisual ? rollingFace : game.dice;
  const dieFaceNum = rollingSpin ? 0 : shownDie >= 1 && shownDie <= 6 ? shownDie : 0;
  let cube = els.dieFace.querySelector('.die-cube');
  if (!cube) {
    els.dieFace.innerHTML = renderDie3d(shownDie, { highlight: !rollingSpin && shownDie === 6, spinning: rollingSpin });
    cube = els.dieFace.querySelector('.die-cube');
  } else {
    cube.classList.toggle('spinning', rollingSpin);
    cube.classList.toggle('is-six', !rollingSpin && shownDie === 6);
    cube.dataset.face = String(dieFaceNum);
  }
  els.dieFace.classList.toggle('rolling', rollingVisual);
  els.dieFace.classList.toggle('ready', canRollNow && !rollingVisual);
  els.dieFace.classList.toggle('is-six', !rollingVisual && shownDie === 6);
  els.dieFace.disabled = !canRollNow;
  els.rollBtn.disabled = !canRollNow;
  els.bottomDock.classList.toggle('my-turn', canRollNow || canPickNow);

  const turnLabel = game.turnCount > 0 ? `Tour ${game.turnCount} · ` : '';

  if (game.phase === 'over') {
    const champ = game.players[game.winners[0]];
    els.statusTurn.textContent = `${champ.name} gagne la partie`;
    els.statusSub.textContent = `Terminée en ${game.turnCount} tours · Touchez « Partie » pour rejouer`;
    els.winTitle.textContent = `${champ.name} remporte le plateau`;
    els.winSub.textContent = `Partie terminée en ${game.turnCount} tours.`;
    els.winModal.classList.add('open');
  } else if (cur.isAI) {
    els.statusTurn.textContent = `Tour de ${cur.name}`;
    els.statusSub.textContent = `${turnLabel}${game.lastEvent}`;
  } else if (game.phase === 'roll') {
    els.statusTurn.textContent = `${cur.name} · Lancer le dé`;
    els.statusSub.textContent = `${turnLabel}${game.lastEvent}`;
  } else {
    els.statusTurn.textContent = `${cur.name} · Choisir un pion`;
    els.statusSub.textContent =
      legal.length === 1
        ? `${turnLabel}Touchez le pion en surbrillance`
        : `${turnLabel}${legal.length} pions disponibles`;
  }

  boardApi.syncState(game, legal, { canInteract: canPickNow || canRollNow, ...syncOpts });
}

function scheduleAI() {
  clearTimeout(aiTimer);
  if (game.phase === 'over') return;
  const cur = game.players[game.turnSeat];
  if (!cur || !cur.isAI) return;

  aiTimer = window.setTimeout(() => {
    if (game.phase === 'roll') {
      executeRoll();
    } else if (game.phase === 'move') {
      const idx = chooseAIMove(game);
      if (idx !== null) executeMove(idx);
    }
  }, 520);
}

function handleRoll() {
  if (busy || game.phase !== 'roll') return;
  const cur = game.players[game.turnSeat];
  if (!cur || cur.isAI) return;
  executeRoll();
}

function executeRoll() {
  busy = true;
  const res = rollDice(game);
  if (!res.ok) {
    busy = false;
    return;
  }
  playDiceRoll();
  rollingVisual = true;
  rollingSpin = true;
  rollingFace = res.value;
  renderHud();

  clearTimeout(rollTimer);
  rollTimer = window.setTimeout(() => {
    rollingSpin = false;
    renderHud();
    rollTimer = window.setTimeout(() => {
      rollingVisual = false;
      busy = false;
      renderHud();
      if (game.phase === 'roll') {
        scheduleAI();
      } else if (game.phase === 'move' && game.players[game.turnSeat]?.isAI) {
        scheduleAI();
      }
    }, 320);
  }, 400);
}

function handlePawnPick(colorIdx, pawnIdx) {
  if (busy || game.phase !== 'move') return;
  const cur = game.players[game.turnSeat];
  if (!cur || cur.isAI || cur.colorIdx !== colorIdx) return;
  executeMove(pawnIdx);
}

function executeMove(pawnIdx) {
  const cur = game.players[game.turnSeat];
  const colorIdx = cur.colorIdx;
  const res = applyMove(game, pawnIdx);
  if (!res.ok) return;

  busy = true;
  if (res.move.enter) playHop(0);

  const stepCount = res.move.fromStep < 0 ? 1 : Math.max(1, res.move.toStep - res.move.fromStep);
  const animMs = Math.min(stepCount * 124 + 130, 920);

  renderHud({
    animateMove: {
      colorIdx,
      pawnIdx,
      fromStep: res.move.fromStep,
      toStep: res.move.toStep,
      capturesCount: res.captures.length,
      reachedGoal: res.reachedGoal,
    },
    onHopStep: (i) => playHop(i),
  });

  window.setTimeout(() => {
    if (res.captures.length > 0) playCapture();
    if (res.reachedGoal) playGoal();
    if (res.gameOver) {
      playWin();
      window.DUOVA_TELEMETRY?.track('ludo_standalone_win', { mode: currentMode, turns: game.turnCount }, 'game', 'info');
    }
    busy = false;
    renderHud();
    scheduleAI();
  }, animMs);
}

function startNewGame(mode) {
  clearTimeout(aiTimer);
  clearTimeout(rollTimer);
  busy = false;
  rollingVisual = false;
  rollingSpin = false;
  rollingFace = null;
  currentMode = mode;
  els.winModal.classList.remove('open');
  els.modal.classList.remove('open');
  const firstLabel = mode.startsWith('ai') ? savedName || 'Vous' : savedName || 'Joueur 1';
  game = createGame({ mode, playerNames: [firstLabel] });
  window.DUOVA_TELEMETRY?.track('ludo_standalone_start', { mode }, 'game', 'info');
  renderModeOptions();
  renderHud();
  scheduleAI();
}

function renderModeOptions() {
  els.modeList.innerHTML = MODES.map(
    (m) => `<button class="mode-opt${currentMode === m.id ? ' on' : ''}" data-mode="${escHtml(m.id)}">
      <span><b>${escHtml(m.title)}</b><small>${escHtml(m.desc)}</small></span>
      <span class="mode-opt-tag">${currentMode === m.id ? 'Actif' : 'Choisir'}</span>
    </button>`
  ).join('');
}

els.rollBtn.addEventListener('click', handleRoll);
els.dieFace.addEventListener('click', handleRoll);

els.muteBtn.addEventListener('click', () => {
  setMuted(!isMuted());
  els.muteBtn.textContent = isMuted() ? 'Son : Off' : 'Son : On';
  els.muteBtn.setAttribute('aria-label', isMuted() ? 'Activer le son' : 'Couper le son');
});

els.setupBtn.addEventListener('click', () => {
  renderModeOptions();
  els.modal.classList.add('open');
});

els.closeModal.addEventListener('click', () => els.modal.classList.remove('open'));
els.modal.addEventListener('click', (e) => {
  if (e.target === els.modal) els.modal.classList.remove('open');
});

els.modeList.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-mode]');
  if (btn) startNewGame(btn.dataset.mode);
});

els.replayBtn.addEventListener('click', () => startNewGame(currentMode));
els.winModeBtn?.addEventListener('click', () => {
  els.winModal.classList.remove('open');
  renderModeOptions();
  els.modal.classList.add('open');
});

document.querySelectorAll('[data-theme]').forEach((btn) => {
  btn.addEventListener('click', () => {
    currentTheme = btn.dataset.theme;
    document.documentElement.setAttribute('data-studio', currentTheme);
    syncThemeColor();
    document.querySelectorAll('[data-theme]').forEach((b) => b.classList.toggle('on', b.dataset.theme === currentTheme));
    boardApi.setStudioTheme(currentTheme);
  });
});

if (savedDesign !== 'classic') {
  const setLgPos = (el, e) => {
    const r = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(100, ((e.clientX - r.left) / (r.width || 1)) * 100));
    const y = Math.max(0, Math.min(100, ((e.clientY - r.top) / (r.height || 1)) * 100));
    el.style.setProperty('--gx', `${x.toFixed(1)}%`);
    el.style.setProperty('--gy', `${y.toFixed(1)}%`);
  };
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const el = e.target.closest?.('.hud-btn, .roll-btn');
    if (el && !el.disabled) setLgPos(el, e);
  }, { passive: true });
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest?.('.hud-btn, .roll-btn');
    if (!el || el.disabled) return;
    setLgPos(el, e);
    el.classList.add('lg-lit');
    clearTimeout(el._lt);
    el._lt = window.setTimeout(() => el.classList.remove('lg-lit'), 380);
  }, { passive: true });
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && els.modal.classList.contains('open')) {
    els.modal.classList.remove('open');
    return;
  }
  if (e.code === 'Space' && !els.modal.classList.contains('open') && !els.winModal.classList.contains('open')) {
    e.preventDefault();
    handleRoll();
  }
});

window.addEventListener('beforeunload', () => {
  clearTimeout(aiTimer);
  clearInterval(rollTimer);
  boardApi.dispose();
});

renderModeOptions();
renderHud();
