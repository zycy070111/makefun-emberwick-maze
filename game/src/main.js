// main.js — boot, the frame loop, and the wiring between input, rules and
// the toolbar. The game itself lives elsewhere: game.js (rules and state),
// maze.js (generation), render.js (drawing), audio.js (synthesised sound),
// input.js (keys and mouse), shots.js (deterministic screenshot staging).
// This module owns only the shell concerns:
//   - choosing the boot state (title screen, a seeded run, or a staged shot);
//   - translating toolbar buttons and one-shot keys into game calls, keeping
//     button labels and aria-pressed in step with the mode they reflect;
//   - the help overlay: opening it pauses a live run and closing it resumes
//     exactly that run, with focus handed back to the canvas;
//   - pausing when the tab is hidden, so oil never drains off-screen;
//   - the requestAnimationFrame loop, with dt clamped so a hiccup or a
//     backgrounded tab can never teleport the keeper or burn a minute of oil.

import { TILE, VIEW_W, LEVELS } from './levels.js';
import {
  MODES, createGame, startLevel, updateGame, setClickTarget, toast, tryFlare,
} from './game.js';
import { render, mapRect, levelPipRects } from './render.js';
import { createInput } from './input.js';
import { stageShot } from './shots.js';
import { initAudio, setMuted, isMuted, sfx } from './audio.js';

// --- DOM handles (ids are the contract with index.html) ----------------------

const el = (id) => document.getElementById(id);
const canvas = el('game');
const ctx = canvas.getContext('2d');
const overlay = el('overlay');
const overlayTitle = el('overlay-title');
const overlayBody = el('overlay-body');
const pauseButton = el('btn-pause');
const soundButton = el('btn-sound');
const helpButton = el('btn-help');

// --- boot ---------------------------------------------------------------------

const game = createGame();
const params = new URLSearchParams(location.search);
const shotName = params.get('shot');
const seedParam = Number(params.get('seed'));
const hasSeed = Number.isFinite(seedParam) && seedParam !== 0;

// A staged screenshot (?shot=cover|gate|title|clear) freezes the clock at the
// same instant tools/record-shots.mjs renders, so the browser view and the
// recorded screenshots are the identical frame. Unknown shot names fall
// through to a normal title boot rather than a blank page.
const staged = Boolean(shotName) && stageShot(game, shotName);
if (staged) {
  game.now = 12.34;
  render(ctx, game);
} else {
  startLevel(game, 0, hasSeed ? seedParam : undefined);
  game.mode = MODES.TITLE;
}

// --- toolbar state --------------------------------------------------------------

function syncPauseButton() {
  const paused = game.mode === MODES.PAUSED;
  pauseButton.textContent = paused ? '▶ Resume' : '❚❚ Pause';
  pauseButton.setAttribute('aria-pressed', String(paused));
}

function syncSoundButton() {
  const muted = isMuted();
  soundButton.textContent = muted ? '♪ Sound off' : '♪ Sound on';
  soundButton.setAttribute('aria-pressed', String(muted));
}

function syncToolbar() {
  syncPauseButton();
  syncSoundButton();
}

// --- actions ----------------------------------------------------------------------

const helpOpen = () => !overlay.hidden;
// True only when opening help is what paused the run, so closing help never
// un-pauses a pause the player asked for themselves.
let pausedForHelp = false;

function confirm() {
  initAudio();
  if (helpOpen()) {
    closeHelp();
    return;
  }
  if (game.mode === MODES.TITLE) {
    startLevel(game, game.levelIndex);
    sfx.click();
  } else if (game.mode === MODES.CLEAR) {
    startLevel(game, game.levelIndex + 1);
    sfx.click();
  } else if (game.mode === MODES.DONE) {
    game.totalScore = 0;
    startLevel(game, 0);
    sfx.click();
  } else if (game.mode === MODES.PAUSED) {
    game.mode = MODES.PLAYING;
  }
  syncPauseButton();
}

function togglePause() {
  // Escape reaches here too (input.js maps it to pause): with help open it
  // should dismiss help first, not toggle the run underneath it.
  if (helpOpen()) {
    closeHelp();
    return;
  }
  if (game.mode === MODES.PLAYING) game.mode = MODES.PAUSED;
  else if (game.mode === MODES.PAUSED) game.mode = MODES.PLAYING;
  syncPauseButton();
}

function restart() {
  initAudio();
  if (helpOpen()) closeHelp();
  startLevel(game, game.levelIndex);
  syncPauseButton();
  canvas.focus();
}

function toggleMute() {
  initAudio();
  const muted = setMuted(!isMuted());
  syncSoundButton();
  if (!muted) sfx.click();
}

function chooseLevel(index) {
  initAudio();
  if (!Number.isInteger(index) || index < 0 || index >= LEVELS.length) return;
  if (index >= game.unlocked) {
    toast(game, `🔒 ${LEVELS[index].name} is sealed — clear the descent before it.`);
    // From the title screen, show the toast in-world instead of hiding it.
    if (game.mode === MODES.TITLE) game.mode = MODES.PLAYING;
    sfx.locked();
    syncPauseButton();
    return;
  }
  if (helpOpen()) closeHelp();
  startLevel(game, index);
  sfx.click();
  syncPauseButton();
}

function flare() {
  initAudio();
  if (helpOpen()) return;
  // tryFlare owns the rules (oil cost, cooldown, wisp repel) and the toast;
  // the shell only forwards the key press.
  tryFlare(game);
}

// --- canvas clicks ------------------------------------------------------------------

const inside = (cx, cy, rect) =>
  cx >= rect.x && cx <= rect.x + rect.w && cy >= rect.y && cy <= rect.y + rect.h;

/** Camera offset render.js uses, so a click maps to the cell under it. */
function clampCam(value, max) {
  return Math.max(Math.min(0, max), Math.min(Math.max(0, max), value));
}

function mazeCellAt(cx, cy) {
  const camX = clampCam(game.player.x * TILE - VIEW_W / 2, game.maze.cols * TILE - VIEW_W);
  const camY = clampCam(game.player.y * TILE - canvas.height / 2, game.maze.rows * TILE - canvas.height);
  return {
    x: Math.floor((cx + camX) / TILE),
    y: Math.floor((cy + camY) / TILE),
  };
}

function canvasClick(cx, cy) {
  if (helpOpen()) return;
  const onCard = game.mode === MODES.TITLE || game.mode === MODES.CLEAR || game.mode === MODES.DONE;
  if (onCard && cx < VIEW_W) {
    confirm();
    return;
  }
  // Descent pips in the side panel switch levels (or explain the seal).
  for (const pip of levelPipRects()) {
    if (inside(cx, cy, pip)) {
      chooseLevel(pip.index);
      return;
    }
  }
  // Minimap click: walk there if that floor is charted, else just ping it —
  // the ping marks the spot on the map without pretending a route exists.
  const map = mapRect(game);
  if (inside(cx, cy, map)) {
    const cell = {
      x: Math.floor((cx - map.x) / map.cell),
      y: Math.floor((cy - map.y) / map.cell),
    };
    if (game.mode === MODES.PLAYING && setClickTarget(game, cell)) return;
    game.ping = { x: cell.x, y: cell.y, until: game.now + 1.4 };
    sfx.ping();
    return;
  }
  // Maze click: walk to the clicked corridor.
  if (cx < VIEW_W && game.mode === MODES.PLAYING) {
    setClickTarget(game, mazeCellAt(cx, cy));
  }
}

// --- help overlay ---------------------------------------------------------------------

const HELP_HTML = [
  '<p>You are the <b>lantern-keeper</b> of five sunken mazes. In each descent,',
  'gather every <b>🗝 ember key</b> hidden in the dead ends, then reach the',
  '<b>☀ Sun Gate</b> — its golden beacon is marked on your map from the start.</p>',
  '<p>Your <b>🗺 map fills in</b> as you explore, and your ember trail shows where',
  'you have been. Click any charted corridor (or the map) to walk there;',
  'clicking uncharted map only pings it.</p>',
  '<p>Press <b>F</b> to <b>✨ flare the lantern</b>: it burns 12% oil in one bright',
  'pulse, charts a wide circle of map at once, and drives back — stunned — any',
  '<b>👻 gloom-wisp</b> caught close. The oil gauge is notched at the flare cost,',
  'so you can see at a glance whether a flare is affordable.</p>',
  '<p><b>◆ Spark shards</b> hide in dead ends: +150 score and a sip of oil each,',
  'for keepers who chart everything. The run is <b>⏱ timed</b> and',
  '<b>👣 every step is counted</b> against par, so shards are a gamble.</p>',
  '<p>Lantern oil always drains (slower while you stand and read the map) —',
  '<b>Shift</b> hurries but burns it faster. Grab oil flasks in side passages,',
  'and dodge the wisps: a touch steals oil, adds 5 seconds, and throws you',
  'back along your trail. They quicken once the gate opens, and a violet',
  'vignette warns as one closes in.</p>',
  '<p>Finish under par for ★★★; finish untouched for a bonus. Each clear card',
  'grades your keeping — shards, flares, wisp hits, oil left.</p>',
  '<p class="help-keys"><b>Keys:</b> WASD / arrows move · Shift hurry · F flare ·',
  'P or Esc pause · R restart · M mute · H help · 1–5 jump between',
  'unlocked descents. Opening this help pauses the run.</p>',
].join(' ');

function openHelp() {
  initAudio();
  sfx.click();
  overlayTitle.textContent = 'How to play Emberwick';
  overlayBody.innerHTML = HELP_HTML;
  overlay.hidden = false;
  helpButton.setAttribute('aria-expanded', 'true');
  pausedForHelp = game.mode === MODES.PLAYING;
  if (pausedForHelp) game.mode = MODES.PAUSED;
  syncPauseButton();
  el('overlay-close').focus();
}

function closeHelp() {
  overlay.hidden = true;
  helpButton.setAttribute('aria-expanded', 'false');
  if (pausedForHelp && game.mode === MODES.PAUSED) game.mode = MODES.PLAYING;
  pausedForHelp = false;
  syncPauseButton();
  canvas.focus();
}

// --- wiring -----------------------------------------------------------------------------

const input = createInput(canvas, {
  onFirstGesture: () => initAudio(),
  onConfirm: confirm,
  onFlare: flare,
  onPause: togglePause,
  onRestart: restart,
  onMute: toggleMute,
  onLevel: chooseLevel,
  onCanvasClick: canvasClick,
  onHelp: openHelp,
});

el('btn-new').addEventListener('click', restart);
pauseButton.addEventListener('click', () => {
  initAudio();
  togglePause();
  canvas.focus();
});
soundButton.addEventListener('click', () => {
  toggleMute();
  canvas.focus();
});
helpButton.addEventListener('click', openHelp);
el('overlay-close').addEventListener('click', closeHelp);
// Clicking the dimmed backdrop (not the card) dismisses help, like Escape.
overlay.addEventListener('click', (event) => {
  if (event.target === overlay) closeHelp();
});

// A hidden tab must not drain oil or let wisps hunt: pause a live run when
// the page goes away. The player resumes deliberately, so nothing moves
// before they are looking at it again.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !staged && game.mode === MODES.PLAYING) {
    game.mode = MODES.PAUSED;
    syncPauseButton();
  }
});

// --- frame loop ----------------------------------------------------------------------------

let lastMs = performance.now();
let failed = false;

function frame(nowMs) {
  if (failed) return;
  // Clamp dt: after a stall the game advances at most one long frame, never
  // a leap. Negative dt (clock skew on the first frame) counts as zero.
  const dt = Math.max(0, Math.min(0.05, (nowMs - lastMs) / 1000));
  lastMs = nowMs;
  try {
    if (!staged) updateGame(game, dt, input);
    // Staged shots keep game.now frozen at 12.34: the frame is reproducible.
    render(ctx, game);
  } catch (err) {
    // Surface a boot/render failure in the overlay instead of freezing on a
    // silent canvas; the loop stops so the message stays readable.
    failed = true;
    overlayTitle.textContent = 'The lantern went out';
    // The message is shown for diagnosis, escaped: error text is data,
    // never markup, even in a page that only ever runs its own code.
    const detail = String(err && err.message ? err.message : err)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
    overlayBody.innerHTML =
      '<p>Something failed while drawing the maze. Reloading the page ' +
      'starts a fresh descent; your unlocked descents are kept.</p>' +
      `<p class="help-keys">${detail}</p>`;
    overlay.hidden = false;
    return;
  }
  requestAnimationFrame(frame);
}

syncToolbar();
requestAnimationFrame(frame);
if (!staged) canvas.focus();
