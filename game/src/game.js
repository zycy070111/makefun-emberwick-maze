// game.js — Emberwick's rules and state. You are the lantern-keeper: gather
// every ember key, keep the oil alive, dodge the gloom-wisps, and reach the
// Sun Gate. A run is timed to the tenth of a second and every step is counted
// against par, so a wrong turn costs oil, time and score.
//
// This revision adds two intertwined systems on top of that loop:
//
//   * The lantern flare (F): burn a slug of oil in one bright pulse. It
//     charts a wide circle of map at once and drives back — stunned — any
//     gloom-wisp caught close. It is the keeper's one active tool, and it
//     trades the resource you are always short of (oil) for the two things
//     you want most (knowledge and breathing room).
//   * Spark shards: optional pickups in dead ends worth score and a sip of
//     oil. They turn "chart everything" from a completionist habit into a
//     scored decision weighed against par and the clock.
//
// Balance touches that came with them: oil drains slower while you stand
// still to read the map, wisps quicken once the gate opens (the run home
// should feel hunted), and the lantern warns before it dies instead of
// simply going out.

import { LEVELS, FLARE } from './levels.js';
import { generateMaze, isWall, stepWisp, repelWisp, bfsPath } from './maze.js';
import { sfx } from './audio.js';

export const MODES = {
  TITLE: 'title',
  PLAYING: 'playing',
  PAUSED: 'paused',
  CLEAR: 'clear',
  DONE: 'done',
};

export function createGame() {
  return {
    mode: MODES.TITLE,
    levelIndex: 0,
    level: LEVELS[0],
    maze: null,
    seed: 20261212,
    player: {
      x: 1.5, y: 1.5, cellX: 1, cellY: 1,
      facing: 1, bob: 0, moving: false, invuln: 0,
    },
    explored: new Set(),
    trail: [],
    particles: [],
    rings: [],               // expanding flare rings, drawn by render.js
    time: 0,
    steps: 0,
    oil: 100,
    keysGot: 0,
    shardsGot: 0,
    flaresUsed: 0,
    wispHits: 0,
    score: 0,
    totalScore: 0,
    toast: '',
    toastUntil: 0,
    shake: 0,
    flash: 0,
    clickPath: [],
    ping: null,
    lockedCooldown: 0,
    bumpCooldown: 0,
    stepSoundAt: 0,
    flareCooldown: 0,
    oilWarnedAt: 100,        // last low-oil threshold already announced
    nearestWisp: Infinity,   // cells; render.js turns this into a warning
    clearStats: null,
    unlocked: loadUnlocked(),
    best: loadBest(),
    startedAt: 0,
    now: 0,
  };
}

// ---- persistence (best times + unlocked descents, local only) --------------

function loadUnlocked() {
  try {
    return Math.min(LEVELS.length,
      Math.max(1, Number(localStorage.getItem('emberwick-unlocked')) || 1));
  } catch {
    return 1;
  }
}

function loadBest() {
  try {
    return JSON.parse(localStorage.getItem('emberwick-best') || '{}');
  } catch {
    return {};
  }
}

function saveProgress(game) {
  try {
    localStorage.setItem('emberwick-unlocked', String(game.unlocked));
    localStorage.setItem('emberwick-best', JSON.stringify(game.best));
  } catch {
    /* private mode: progress simply does not persist */
  }
}

// ---- level lifecycle ---------------------------------------------------------

export function startLevel(game, levelIndex, seed) {
  game.levelIndex = levelIndex;
  game.level = LEVELS[levelIndex];
  game.seed = seed
    ?? (20261212 + levelIndex * 7919 + Math.floor(Math.random() * 100000));
  game.maze = generateMaze(game.level, game.seed);
  game.player = {
    x: game.maze.start.x + 0.5,
    y: game.maze.start.y + 0.5,
    cellX: game.maze.start.x,
    cellY: game.maze.start.y,
    facing: 1,
    bob: 0,
    moving: false,
    invuln: 0,
  };
  game.explored = new Set();
  game.trail = [{ x: game.maze.start.x, y: game.maze.start.y }];
  game.particles = [];
  game.rings = [];
  game.time = 0;
  game.steps = 0;
  game.oil = 100;
  game.keysGot = 0;
  game.shardsGot = 0;
  game.flaresUsed = 0;
  game.wispHits = 0;
  game.score = 0;
  game.clickPath = [];
  game.ping = null;
  game.shake = 0;
  game.flash = 0;
  game.flareCooldown = 0;
  game.oilWarnedAt = 100;
  game.nearestWisp = Infinity;
  game.clearStats = null;
  game.mode = MODES.PLAYING;
  revealAround(game, game.maze.start.x, game.maze.start.y, 3);
  toast(game,
    `Find ${game.level.keys} ember key${game.level.keys > 1 ? 's' : ''}, `
    + 'then reach the Sun Gate ☀  ·  F flares the lantern');
}

export function toast(game, text, seconds = 3.2) {
  game.toast = text;
  game.toastUntil = game.now + seconds;
}

export function revealAround(game, cx, cy, radius) {
  const { cols, rows } = game.maze;
  let added = 0;
  for (let y = Math.max(0, cy - radius); y <= Math.min(rows - 1, cy + radius); y++) {
    for (let x = Math.max(0, cx - radius); x <= Math.min(cols - 1, cx + radius); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= radius * radius + 1) {
        const key = x + ',' + y;
        if (!game.explored.has(key)) {
          game.explored.add(key);
          added++;
        }
      }
    }
  }
  return added;
}

export function exploredPercent(game) {
  const total = game.maze.cols * game.maze.rows;
  return Math.min(100, Math.round((game.explored.size / total) * 100));
}

export function gateOpen(game) {
  return game.keysGot >= game.level.keys;
}

export function shardsTotal(game) {
  return game.maze.shards ? game.maze.shards.length : 0;
}

// ---- the lantern flare -------------------------------------------------------

// One bright pulse: costs oil, charts a wide circle, stuns nearby wisps.
// Returns true when the flare actually fired, so input/audio can react.
export function tryFlare(game) {
  if (game.mode !== MODES.PLAYING) return false;
  if (game.flareCooldown > 0) return false;
  if (game.oil < FLARE.oilCost) {
    toast(game, `🕯 Not enough oil to flare — it needs ${FLARE.oilCost}%.`);
    sfx.locked();
    return false;
  }
  game.oil = Math.max(0, game.oil - FLARE.oilCost);
  game.flareCooldown = FLARE.cooldown;
  game.flaresUsed += 1;
  game.flash = Math.max(game.flash, 0.9);
  const p = game.player;
  const charted = revealAround(game, p.cellX, p.cellY, FLARE.revealRadius);
  game.rings.push({ x: p.x, y: p.y, age: 0, life: 0.65 });
  burst(game, p.x, p.y - 0.2, '#ffe29a', 34);
  let repelled = 0;
  for (const wisp of game.maze.wisps) {
    const dx = wisp.x + 0.5 - p.x;
    const dy = wisp.y + 0.5 - p.y;
    if (Math.hypot(dx, dy) <= FLARE.repelRadius) {
      repelWisp(wisp, FLARE.stunSeconds);
      burst(game, wisp.x + 0.5, wisp.y + 0.5, '#c9a7ff', 16);
      repelled++;
    }
  }
  sfx.flare();
  if (repelled > 0) {
    toast(game, `✨ Flare! ${repelled} gloom-wisp${repelled > 1 ? 's' : ''} driven back, `
      + `${charted} cells charted.`);
  } else {
    toast(game, `✨ Flare — ${charted} new cells charted on your map.`, 2.2);
  }
  game.score = computeScore(game);
  return true;
}

export function flareReady(game) {
  return game.flareCooldown <= 0 && game.oil >= FLARE.oilCost;
}

// ---- click-to-walk -----------------------------------------------------------

// Pathfind through corridors to the clicked cell. Only cells already on your
// map can be targeted, so the map you fill is the map you use — which is
// exactly what a flare is for.
export function setClickTarget(game, cell) {
  if (game.mode !== MODES.PLAYING) return false;
  if (isWall(game.maze.grid, cell.x, cell.y)) return false;
  if (!game.explored.has(cell.x + ',' + cell.y)) {
    toast(game, 'That corridor is not on your map yet — explore or flare toward it.');
    return false;
  }
  const path = bfsPath(game.maze.grid,
    { x: game.player.cellX, y: game.player.cellY }, cell);
  if (path.length < 2) return false;
  game.clickPath = path.slice(1);
  game.ping = { x: cell.x, y: cell.y, until: game.now + 1.4 };
  sfx.ping();
  return true;
}

// ---- per-frame update --------------------------------------------------------

export function updateGame(game, dt, input) {
  game.now += dt;
  updateParticles(game, dt);
  updateRings(game, dt);
  if (game.mode !== MODES.PLAYING) return;

  game.time += dt;
  const hurry = Boolean(input.hurry) && game.oil > 0;
  const moving = Boolean(input.x || input.y || game.clickPath.length);
  // Standing still to read the map sips oil; hurrying gulps it. The lantern
  // is a clock you can partly control, not a fixed countdown.
  const drainFactor = hurry ? 2.6 : moving ? 1 : 0.45;
  game.oil = Math.max(0, game.oil - dt * game.level.oilDrain * drainFactor);
  warnLowOil(game);

  game.lockedCooldown = Math.max(0, game.lockedCooldown - dt);
  game.bumpCooldown = Math.max(0, game.bumpCooldown - dt);
  game.flareCooldown = Math.max(0, game.flareCooldown - dt);
  game.player.invuln = Math.max(0, game.player.invuln - dt);
  game.shake = Math.max(0, game.shake - dt * 3.2);
  game.flash = Math.max(0, game.flash - dt * 3.2);

  movePlayer(game, dt, input, hurry);
  updateWisps(game, dt);
  checkPickups(game);
  checkExit(game);
  game.score = computeScore(game);
}

function warnLowOil(game) {
  // Announce each threshold once per descent (re-armed by an oil flask), so
  // the warning is information, not nagging.
  for (const threshold of [25, 10]) {
    if (game.oil <= threshold && game.oilWarnedAt > threshold) {
      game.oilWarnedAt = threshold;
      toast(game, threshold === 25
        ? '🕯 Lantern oil at 25% — a flask would not go amiss.'
        : '🕯 Lantern oil at 10% — find oil, or the dark slows you.');
      sfx.warn();
      return;
    }
  }
  if (game.oil > 30) game.oilWarnedAt = 100;
}

function updateWisps(game, dt) {
  // Once the gate opens the wisps quicken: the walk home is the hunted part.
  const pace = gateOpen(game) ? 1.35 : 1;
  let nearest = Infinity;
  for (const wisp of game.maze.wisps) {
    stepWisp(wisp, dt, pace);
    const dx = wisp.x + 0.5 - game.player.x;
    const dy = wisp.y + 0.5 - game.player.y;
    const d = Math.hypot(dx, dy);
    if ((wisp.stun || 0) <= 0) nearest = Math.min(nearest, d);
    if (d * d < 0.42 && game.player.invuln <= 0 && (wisp.stun || 0) <= 0) {
      wispTouch(game);
    }
  }
  game.nearestWisp = nearest;
}

function movePlayer(game, dt, input, hurry) {
  const p = game.player;
  let vx = input.x;
  let vy = input.y;
  if (vx || vy) {
    game.clickPath = [];
  } else if (game.clickPath.length) {
    const target = game.clickPath[0];
    const dx = target.x + 0.5 - p.x;
    const dy = target.y + 0.5 - p.y;
    if (Math.abs(dx) < 0.06 && Math.abs(dy) < 0.06) {
      game.clickPath.shift();
    } else if (Math.abs(dx) > Math.abs(dy)) {
      vx = Math.sign(dx);
    } else {
      vy = Math.sign(dy);
    }
  }
  const len = Math.hypot(vx, vy) || 1;
  const dark = game.oil <= 0;
  const speed = (hurry ? 5.6 : 3.9) * (dark ? 0.62 : 1);
  p.moving = Boolean(vx || vy);
  if (!p.moving) return;
  if (vx) p.facing = Math.sign(vx);
  p.bob += dt * (hurry ? 13 : 9.5);

  // Corner assist: drift toward the corridor centre on the cross axis, so
  // turning a corner (or click-walking) never scrapes to a halt on a wall lip.
  if (vx && !vy) {
    const dy = p.cellY + 0.5 - p.y;
    if (Math.abs(dy) > 0.01 && Math.abs(dy) < 0.5) {
      tryMove(game, 0, Math.max(-dt * 3.2, Math.min(dt * 3.2, dy)));
    }
  } else if (vy && !vx) {
    const dx = p.cellX + 0.5 - p.x;
    if (Math.abs(dx) > 0.01 && Math.abs(dx) < 0.5) {
      tryMove(game, Math.max(-dt * 3.2, Math.min(dt * 3.2, dx)), 0);
    }
  }

  const beforeX = p.x;
  const beforeY = p.y;
  tryMove(game, (vx / len) * speed * dt, 0);
  tryMove(game, 0, (vy / len) * speed * dt);
  const blocked = Math.abs(p.x - beforeX) < 0.0004
    && Math.abs(p.y - beforeY) < 0.0004;
  if (blocked && game.bumpCooldown <= 0) {
    game.bumpCooldown = 0.35;
    game.shake = Math.max(game.shake, 0.35);
    sfx.bump();
  }
  if (game.now - game.stepSoundAt > (hurry ? 0.19 : 0.27)) {
    game.stepSoundAt = game.now;
    sfx.step(hurry);
    spawnEmber(game, p.x, p.y + 0.32, 1);
  }

  const cellX = Math.floor(p.x);
  const cellY = Math.floor(p.y);
  if (cellX !== p.cellX || cellY !== p.cellY) {
    p.cellX = cellX;
    p.cellY = cellY;
    game.steps += 1;
    game.trail.push({ x: cellX, y: cellY });
    if (game.trail.length > 900) game.trail.shift();
    revealAround(game, cellX, cellY, game.oil > 0 ? 2 : 1);
  }
}

function tryMove(game, dx, dy) {
  const p = game.player;
  const r = 0.31;
  const nx = p.x + dx;
  const ny = p.y + dy;
  const corners = [
    [nx - r, ny - r], [nx + r, ny - r], [nx - r, ny + r], [nx + r, ny + r],
    [nx, ny - r], [nx, ny + r], [nx - r, ny], [nx + r, ny],
  ];
  if (corners.some(([cx, cy]) => isWall(game.maze.grid, Math.floor(cx), Math.floor(cy)))) {
    return;
  }
  p.x = nx;
  p.y = ny;
}

// ---- pickups, gate, wisps ----------------------------------------------------

function checkPickups(game) {
  const p = game.player;
  for (const key of game.maze.keys) {
    if (!key.taken && key.x === p.cellX && key.y === p.cellY) {
      key.taken = true;
      game.keysGot += 1;
      game.flash = 0.7;
      burst(game, key.x + 0.5, key.y + 0.5, '#ffd166', 26);
      if (gateOpen(game)) {
        sfx.unlock();
        toast(game, '☀ The Sun Gate is open! The wisps quicken — run the beacon home.', 4);
      } else {
        sfx.key();
        toast(game, `Ember key ${game.keysGot} of ${game.level.keys} — the gate still sleeps.`);
      }
    }
  }
  for (const flask of game.maze.flasks) {
    if (!flask.taken && flask.x === p.cellX && flask.y === p.cellY) {
      flask.taken = true;
      game.oil = Math.min(100, game.oil + 38);
      burst(game, flask.x + 0.5, flask.y + 0.5, '#ffb066', 18);
      sfx.oil();
      toast(game, 'Lantern oil +38 — the dark backs away.');
    }
  }
  for (const shard of game.maze.shards || []) {
    if (!shard.taken && shard.x === p.cellX && shard.y === p.cellY) {
      shard.taken = true;
      game.shardsGot += 1;
      game.oil = Math.min(100, game.oil + 4);
      burst(game, shard.x + 0.5, shard.y + 0.5, '#9fe8ff', 20);
      sfx.shard();
      toast(game,
        `◆ Spark shard ${game.shardsGot} of ${shardsTotal(game)} — +150 score, +4 oil.`,
        2.4);
    }
  }
}

function checkExit(game) {
  const p = game.player;
  if (p.cellX !== game.maze.exit.x || p.cellY !== game.maze.exit.y) return;
  if (!gateOpen(game)) {
    if (game.lockedCooldown <= 0) {
      game.lockedCooldown = 2.4;
      game.shake = Math.max(game.shake, 0.5);
      sfx.locked();
      toast(game,
        `🔒 The Sun Gate is sealed — ${game.level.keys - game.keysGot} ember key(s) still hidden.`);
    }
    return;
  }
  finishLevel(game);
}

function finishLevel(game) {
  const stars = game.steps <= game.maze.par
    ? 3
    : game.steps <= game.maze.par * 1.35 ? 2 : 1;
  // A clean descent — no wisp ever touched you — is worth a named bonus, so
  // dodging (or a well-timed flare) shows up in the ledger, not just in pride.
  const untouched = game.wispHits === 0 && game.maze.wisps.length > 0;
  const bonus = stars * 250 + (untouched ? 200 : 0);
  game.score = computeScore(game) + bonus;
  game.totalScore += game.score;
  game.clearStats = {
    time: game.time,
    steps: game.steps,
    par: game.maze.par,
    stars,
    score: game.score,
    explored: exploredPercent(game),
    oilLeft: Math.round(game.oil),
    shardsGot: game.shardsGot,
    shardsTotal: shardsTotal(game),
    flaresUsed: game.flaresUsed,
    wispHits: game.wispHits,
    untouched,
    grade: gradeFor(game, stars),
  };
  const prev = game.best[game.levelIndex];
  if (!prev || game.time < prev.time) {
    game.best[game.levelIndex] = { time: game.time, steps: game.steps, stars };
  }
  game.unlocked = Math.min(LEVELS.length,
    Math.max(game.unlocked, game.levelIndex + 2));
  saveProgress(game);
  burst(game, game.maze.exit.x + 0.5, game.maze.exit.y + 0.5, '#ffe29a', 70);
  game.rings.push({
    x: game.maze.exit.x + 0.5, y: game.maze.exit.y + 0.5, age: 0, life: 0.9,
  });
  sfx.win();
  game.mode = game.levelIndex >= LEVELS.length - 1 ? MODES.DONE : MODES.CLEAR;
}

function gradeFor(game, stars) {
  // A keeper's epithet for the clear card, from how the run actually went.
  if (stars === 3 && game.wispHits === 0 && game.shardsGot >= shardsTotal(game)) {
    return 'Lantern Saint';
  }
  if (stars === 3 && game.wispHits === 0) return 'Untouched Keeper';
  if (stars === 3) return 'Swift Keeper';
  if (game.shardsGot >= shardsTotal(game) && shardsTotal(game) > 0) {
    return 'Shard Gatherer';
  }
  if (stars === 2) return 'Steady Keeper';
  return 'Keeper, Singed but Standing';
}

function wispTouch(game) {
  const p = game.player;
  p.invuln = 2.2;
  game.wispHits += 1;
  game.oil = Math.max(0, game.oil - 16);
  game.time += 5;
  game.shake = 1;
  game.flash = 0.5;
  // The wisp flings you back along your own trail.
  const back = game.trail[Math.max(0, game.trail.length - 5)] || game.maze.start;
  p.x = back.x + 0.5;
  p.y = back.y + 0.5;
  p.cellX = back.x;
  p.cellY = back.y;
  game.clickPath = [];
  burst(game, p.x, p.y, '#b8a7ff', 24);
  sfx.wisp();
  toast(game, '👻 A gloom-wisp stole 16 oil and 5 seconds — F would have flared it off!');
}

// ---- scoring & objective -------------------------------------------------------

export function computeScore(game) {
  const keyPoints = game.keysGot * 300;
  const shardPoints = game.shardsGot * 150;
  const explorePoints = exploredPercent(game) * 4;
  const stepPenalty = Math.max(0, game.steps - game.maze.par) * 3;
  const timePenalty = Math.floor(game.time) * 2;
  const hitPenalty = game.wispHits * 100;
  return Math.max(0,
    1000 + keyPoints + shardPoints + explorePoints
    - stepPenalty - timePenalty - hitPenalty);
}

export function objectiveTarget(game) {
  if (gateOpen(game)) {
    return { ...game.maze.exit, label: 'SUN GATE', icon: '☀' };
  }
  let best = null;
  let bestD = Infinity;
  for (const key of game.maze.keys) {
    if (key.taken) continue;
    const path = bfsPath(game.maze.grid,
      { x: game.player.cellX, y: game.player.cellY }, key);
    if (path.length && path.length < bestD) {
      bestD = path.length;
      best = key;
    }
  }
  return best
    ? { ...best, label: 'EMBER KEY', icon: '🗝' }
    : { ...game.maze.exit, label: 'SUN GATE', icon: '☀' };
}

export function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`;
}

// ---- particles & rings ---------------------------------------------------------

export function spawnEmber(game, x, y, n = 1) {
  for (let i = 0; i < n; i++) {
    game.particles.push({
      x,
      y,
      vx: (Math.random() - 0.5) * 0.5,
      vy: -0.4 - Math.random() * 0.7,
      life: 0.7 + Math.random() * 0.7,
      age: 0,
      size: 1.5 + Math.random() * 2.4,
      color: '#ffb84d',
    });
  }
}

export function burst(game, x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 0.8 + Math.random() * 2.6;
    game.particles.push({
      x,
      y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp - 0.6,
      life: 0.6 + Math.random() * 0.9,
      age: 0,
      size: 1.6 + Math.random() * 3,
      color,
    });
  }
}

function updateParticles(game, dt) {
  for (const pt of game.particles) {
    pt.age += dt;
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vy -= dt * 0.55; // embers rise
    pt.vx *= 0.985;
  }
  game.particles = game.particles.filter((pt) => pt.age < pt.life);
  if (game.mode === MODES.PLAYING && Math.random() < dt * 7) {
    spawnEmber(game,
      game.player.x + (Math.random() - 0.5) * 0.3,
      game.player.y - 0.25, 1);
  }
}

function updateRings(game, dt) {
  if (!game.rings) game.rings = [];
  for (const ring of game.rings) ring.age += dt;
  game.rings = game.rings.filter((ring) => ring.age < ring.life);
}
