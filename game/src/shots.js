// shots.js — deterministic staged states for screenshots (?shot=cover etc).
//
// Each shot starts a real level with a fixed seed, then walks the keeper
// along real corridors — BFS key detours, the solution path, the run to the
// gate — so the explored map, ember trail, timer and step count in frame are
// exactly what play would produce, not a mock-up. Only the headline numbers
// (time, oil, steps, score) are then set to the values the shot is composed
// around, and the toast is pinned open.
//
// The staging names are a contract: shots.json maps them to screenshot
// files, tools/record-shots.mjs renders them headlessly, and main.js stages
// the same states in the browser with the clock frozen at 12.34. Renaming
// or re-seeding a shot here means regenerating screenshots/ to match.
//
// Robustness: every walk asserts its path exists. If a level or maze change
// ever makes a staged route impossible, staging throws with the shot and
// the leg named — a loud failure while regenerating screenshots, instead of
// a silently wrong cover image.

import {
  MODES, startLevel, revealAround, toast, computeScore, exploredPercent,
} from './game.js';
import { bfsPath } from './maze.js';

/** Shot names shots.json / record-shots.mjs / ?shot= may ask for. */
export const SHOT_NAMES = ['cover', 'gate', 'title', 'clear'];

export const isShotName = (name) => SHOT_NAMES.includes(name);

// --- walking helpers -----------------------------------------------------------

/**
 * Move the keeper along `cells` as play would: each cell joins the trail,
 * charts the map around it, and counts as a step; the keeper ends centred
 * on the last cell. An empty walk is a no-op (a leg already arrived).
 */
function walkAlong(game, cells) {
  for (const cell of cells) {
    game.trail.push({ x: cell.x, y: cell.y });
    revealAround(game, cell.x, cell.y, 2);
    game.steps += 1;
  }
  const last = cells[cells.length - 1];
  if (last) {
    game.player.x = last.x + 0.5;
    game.player.y = last.y + 0.5;
    game.player.cellX = last.x;
    game.player.cellY = last.y;
  }
}

/** BFS route that must exist for the shot to mean anything. */
function route(game, from, to, leg) {
  const path = bfsPath(game.maze.grid, from, to);
  if (!path || path.length === 0) {
    throw new Error(`shots.js: no route for ${leg} — maze or level changed under the staging`);
  }
  return path;
}

const keeperCell = (game) => ({ x: game.player.cellX, y: game.player.cellY });

/** Walk from wherever the keeper stands to `target`, not counting the start. */
function walkTo(game, target, leg) {
  return route(game, keeperCell(game), target, leg).slice(1);
}

/**
 * Wander toward each key partway and back, charting side corridors the way a
 * player scouting for seals would. `fraction` is how deep each detour goes.
 */
function exploreDetours(game, fraction) {
  const depth = Math.min(1, Math.max(0, fraction));
  for (const key of game.maze.keys) {
    const path = route(game, game.maze.start, key, 'key detour');
    walkAlong(game, path.slice(1, Math.max(2, Math.floor(path.length * depth))));
    walkAlong(game, [...path].reverse().slice(1, Math.floor(path.length * depth)));
  }
}

/** Mark the first `count` spark shards gathered; returns how many there were. */
function takeShards(game, count) {
  const taken = game.maze.shards.slice(0, count);
  for (const shard of taken) shard.taken = true;
  game.shardsGot = count;
  return taken.length;
}

/** Pin a toast open for the shot (999s: it must survive the frozen clock). */
function pinToast(game, text) {
  toast(game, text, 999);
}

// --- the four staged states -------------------------------------------------------

function stageTitle(game) {
  startLevel(game, 0, 424242);
  exploreDetours(game, 0.4);
  walkAlong(game, game.maze.solution.slice(1, 12));
  // A charted maze behind the title card, but a run that has not begun.
  game.time = 0;
  game.steps = 0;
  game.oil = 100;
  game.mode = MODES.TITLE;
}

function stageCover(game) {
  // Mid-descent in the Clockwork Vault: one key in hand, a wisp in view, the
  // map half-charted, the gate beacon marked, the run timed and counted —
  // plus two shards gathered, a third charted nearby, and the tail of a
  // lantern flare still expanding, so the newer systems read in frame.
  startLevel(game, 2, 20261212);
  exploreDetours(game, 0.32);

  const firstKey = game.maze.keys[0];
  if (!firstKey) throw new Error('shots.js: cover level has no ember key to stage');
  walkAlong(game, walkTo(game, firstKey, 'cover: first key'));
  firstKey.taken = true;
  game.keysGot = 1;

  const onward = route(game, firstKey, game.maze.exit, 'cover: onward to the gate');
  walkAlong(game, onward.slice(1, Math.floor(onward.length * 0.42)));

  takeShards(game, 2);
  const nearbyShard = game.maze.shards[2];
  if (nearbyShard) revealAround(game, nearbyShard.x, nearbyShard.y, 1);
  game.rings = [{ x: game.player.x, y: game.player.y, age: 0.22, life: 0.65 }];
  game.flaresUsed = 1;
  game.nearestWisp = 3.1;

  // Park a wisp a few cells ahead on the route so the danger reads in shot.
  const ahead = onward[Math.max(0, Math.floor(onward.length * 0.42) - 5)];
  if (game.maze.wisps[0] && ahead) {
    game.maze.wisps[0].x = ahead.x;
    game.maze.wisps[0].y = ahead.y;
  }

  game.time = 83.4;
  game.oil = 67;
  game.steps = 118;
  game.unlocked = 3;
  game.best = {
    0: { time: 64.2, steps: 58, stars: 3 },
    1: { time: 127.8, steps: 96, stars: 3 },
  };
  game.score = computeScore(game);
  pinToast(game, '🗝 Ember key 1 of 2 — one more seal on the Sun Gate.');
  game.mode = MODES.PLAYING;
}

function stageGate(game) {
  // Both keys gathered, gate open, keeper a few steps from the beacon, map
  // nearly full: the way out, marked and worth finding.
  startLevel(game, 1, 777001);
  exploreDetours(game, 0.7);

  for (const key of game.maze.keys) {
    walkAlong(game, walkTo(game, key, 'gate: gathering keys'));
    key.taken = true;
  }
  game.keysGot = game.level.keys;

  const toGate = route(game, keeperCell(game), game.maze.exit, 'gate: run to the beacon');
  walkAlong(game, toGate.slice(1, Math.max(1, toGate.length - 4)));
  revealAround(game, game.maze.exit.x, game.maze.exit.y, 3);

  takeShards(game, 3);
  game.flaresUsed = 1;
  game.time = 127.8;
  game.oil = 44;
  game.steps = 121;
  game.unlocked = 2;
  game.best = { 0: { time: 64.2, steps: 58, stars: 3 } };
  game.score = computeScore(game);
  pinToast(game, '☀ The Sun Gate is open! Follow the golden beacon.');
  game.mode = MODES.PLAYING;
}

function stageClear(game) {
  // A finished descent: every key taken, the keeper walked out through the
  // gate, and a three-star untouched clear card over the charted maze.
  startLevel(game, 3, 909090);
  exploreDetours(game, 0.65);

  for (const key of game.maze.keys) key.taken = true;
  game.keysGot = game.level.keys;
  walkAlong(game, walkTo(game, game.maze.exit, 'clear: walking out'));

  takeShards(game, 5);
  game.flaresUsed = 2;
  game.wispHits = 0;
  game.time = 168.2;
  game.oil = 38;
  game.steps = game.maze.par - 9;
  // Clear bonus + untouched bonus, as the rules award them on exit.
  game.score = computeScore(game) + 750 + 200;
  game.totalScore = game.score + 2410;
  game.clearStats = {
    time: game.time,
    steps: game.steps,
    par: game.maze.par,
    stars: 3,
    score: game.score,
    explored: exploredPercent(game),
    oilLeft: 38,
    shardsGot: game.shardsGot,
    shardsTotal: game.maze.shards.length,
    flaresUsed: game.flaresUsed,
    wispHits: 0,
    untouched: true,
    grade: 'Untouched Keeper',
  };
  game.unlocked = 5;
  game.best = {
    0: { time: 64.2, steps: 58, stars: 3 },
    1: { time: 127.8, steps: 96, stars: 3 },
    2: { time: 151.5, steps: 121, stars: 2 },
  };
  game.mode = MODES.CLEAR;
}

const STAGERS = {
  title: stageTitle,
  cover: stageCover,
  gate: stageGate,
  clear: stageClear,
};

/**
 * Stage `name` on `game`; returns true if the name is a known shot.
 * Unknown names leave the game untouched and return false, so main.js can
 * fall back to a normal boot instead of showing a half-staged maze.
 */
export function stageShot(game, name) {
  const stage = STAGERS[name];
  if (!stage) return false;
  stage(game);
  return true;
}
