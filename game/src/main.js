// main.js — boot, the frame loop, and wiring between input, rules and the
// toolbar. The game itself lives in game.js (rules), maze.js (generation),
// render.js (drawing) and audio.js (synthesised sound).

import { TILE, VIEW_W, LEVELS } from './levels.js';
import {
  MODES, createGame, startLevel, updateGame, setClickTarget, toast, tryFlare,
} from './game.js';
import { render, mapRect, levelPipRects } from './render.js';
import { createInput } from './input.js';
import { stageShot } from './shots.js';
import { initAudio, setMuted, isMuted, sfx } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const game = createGame();

const params = new URLSearchParams(location.search);
const shot = params.get('shot');
const seedParam = Number(params.get('seed'));
if (shot && stageShot(game, shot)) {
  // Screenshot staging: freeze the clock so the render is reproducible.
  game.now = 12.34;
  render(ctx, game);
} else {
  startLevel(game, 0, Number.isFinite(seedParam) && seedParam ? seedParam : undefined);
  game.mode = MODES.TITLE;
}

function confirm() {
  initAudio();
  if (game.mode === MODES.TITLE) { startLevel(game, game.levelIndex); sfx.click(); }
  else if (game.mode === MODES.CLEAR) { startLevel(game, game.levelIndex + 1); sfx.click(); }
  else if (game.mode === MODES.DONE) { game.totalScore = 0; startLevel(game, 0); sfx.click(); }
  else if (game.mode === MODES.PAUSED) game.mode = MODES.PLAYING;
}

function togglePause() {
  if (game.mode === MODES.PLAYING) game.mode = MODES.PAUSED;
  else if (game.mode === MODES.PAUSED) game.mode = MODES.PLAYING;
  syncPauseButton();
}

function restart() {
  initAudio();
  startLevel(game, game.levelIndex);
  syncPauseButton();
}

function toggleMute() {
  initAudio();
  const muted = setMuted(!isMuted());
  document.getElementById('btn-sound').textContent = muted ? '♪ Sound off' : '♪ Sound on';
  if (!muted) sfx.click();
}

function chooseLevel(index) {
  initAudio();
  if (index >= game.unlocked) {
    toast(game, `🔒 ${LEVELS[index].name} is sealed — clear the descent before it.`);
    if (game.mode === MODES.TITLE) game.mode = MODES.PLAYING;
    sfx.locked();
    return;
  }
  startLevel(game, index);
  sfx.click();
}

function canvasClick(cx, cy) {
  if (game.mode === MODES.TITLE || game.mode === MODES.CLEAR || game.mode === MODES.DONE) {
    if (cx < VIEW_W) { confirm(); return; }
  }
  // Level pips in the panel.
  for (const pip of levelPipRects()) {
    if (cx >= pip.x && cx <= pip.x + pip.w && cy >= pip.y && cy <= pip.y + pip.h) {
      chooseLevel(pip.index);
      return;
    }
  }
  // Minimap click: ping that spot (and walk there if it is charted floor).
  const r = mapRect(game);
  if (cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h) {
    const cell = {
      x: Math.floor((cx - r.x) / r.cell),
      y: Math.floor((cy - r.y) / r.cell),
    };
    if (game.mode === MODES.PLAYING && setClickTarget(game, cell)) return;
    game.ping = { x: cell.x, y: cell.y, until: game.now + 1.4 };
    sfx.ping();
    return;
  }
  // Maze click: walk to the clicked corridor.
  if (cx < VIEW_W && game.mode === MODES.PLAYING) {
    const camX = clampCam(game.player.x * TILE - VIEW_W / 2, game.maze.cols * TILE - VIEW_W);
    const camY = clampCam(game.player.y * TILE - canvas.height / 2, game.maze.rows * TILE - canvas.height);
    const cell = {
      x: Math.floor((cx + camX) / TILE),
      y: Math.floor((cy + camY) / TILE),
    };
    setClickTarget(game, cell);
  }
}

function clampCam(value, max) {
  return Math.max(Math.min(0, max), Math.min(Math.max(0, max), value));
}

function flare() {
  initAudio();
  // tryFlare owns the rules (oil cost, cooldown, wisp repel) and the toast;
  // main.js only forwards the key press.
  tryFlare(game);
}

const input = createInput(canvas, {
  onFirstGesture: () => initAudio(),
  onConfirm: confirm,
  onFlare: flare,
  onPause: togglePause,
  onRestart: restart,
  onMute: toggleMute,
  onLevel: chooseLevel,
  onCanvasClick: canvasClick,
  onHelp: () => document.getElementById('btn-help').click(),
});

function syncPauseButton() {
  document.getElementById('btn-pause').textContent =
    game.mode === MODES.PAUSED ? '▶ Resume' : '❚❚ Pause';
}

document.getElementById('btn-new').addEventListener('click', restart);
document.getElementById('btn-pause').addEventListener('click', () => { initAudio(); togglePause(); });
document.getElementById('btn-sound').addEventListener('click', toggleMute);

const overlay = document.getElementById('overlay');
document.getElementById('btn-help').addEventListener('click', () => {
  initAudio(); sfx.click();
  document.getElementById('overlay-title').textContent = 'How to play Emberwick';
  document.getElementById('overlay-body').innerHTML =
    '<p>You are the <b>lantern-keeper</b> of five sunken mazes. In each descent, ' +
    'gather every <b>🗝 ember key</b> hidden in the dead ends, then reach the ' +
    '<b>☀ Sun Gate</b> — its golden beacon is marked on your map from the start.</p>' +
    '<p>Your <b>🗺 map fills in</b> as you explore, and your ember trail shows where ' +
    'you have been. Click any charted corridor (or the map) to walk there.</p>' +
    '<p>Press <b>F</b> to <b>✨ flare the lantern</b>: it burns 12% oil in one bright ' +
    'pulse, charts a wide circle of map at once, and drives back — stunned — any ' +
    '<b>👻 gloom-wisp</b> caught close. The oil gauge is notched at the flare cost.</p>' +
    '<p><b>◆ Spark shards</b> hide in dead ends: +150 score and a sip of oil each, ' +
    'for keepers who chart everything. The run is <b>⏱ timed</b> and ' +
    '<b>👣 every step is counted</b> against par, so shards are a gamble.</p>' +
    '<p>Lantern oil always drains (slower while you stand and read the map) — ' +
    '<b>Shift</b> hurries but burns it faster. Grab oil flasks in side passages, ' +
    'and dodge the wisps: a touch steals oil, adds 5 seconds, and throws you ' +
    'back along your trail. They quicken once the gate opens.</p>' +
    '<p>Finish under par for ★★★; finish untouched for a bonus. ' +
    'Keys <b>1–5</b> jump between unlocked descents.</p>';
  overlay.hidden = false;
});
document.getElementById('overlay-close').addEventListener('click', () => {
  overlay.hidden = true;
  canvas.focus();
});

let last = performance.now();
function frame(nowMs) {
  const dt = Math.min(0.05, (nowMs - last) / 1000);
  last = nowMs;
  if (!shot) updateGame(game, dt, input);
  else game.now += dt; // staged shots still flicker and pulse, clock frozen
  render(ctx, game);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
canvas.focus();
