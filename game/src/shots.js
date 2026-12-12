// shots.js — deterministic staged states for screenshots (?shot=cover etc).
// Each shot starts a real level with a fixed seed, then walks the keeper
// along real corridors (the BFS solution and key detours) so the explored
// map, trail, timer and step count are exactly what play would produce.

import { MODES, startLevel, revealAround, toast, computeScore, exploredPercent } from './game.js';
import { bfsPath } from './maze.js';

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

function exploreDetours(game, fraction) {
  // Wander toward each key partway, charting side corridors like a player.
  for (const key of game.maze.keys) {
    const path = bfsPath(game.maze.grid, game.maze.start, key);
    walkAlong(game, path.slice(1, Math.max(2, Math.floor(path.length * fraction))));
    walkAlong(game, [...path].reverse().slice(1, Math.floor(path.length * fraction)));
  }
}

export function stageShot(game, name) {
  if (name === 'title') {
    startLevel(game, 0, 424242);
    exploreDetours(game, 0.4);
    walkAlong(game, game.maze.solution.slice(1, 12));
    game.time = 0; game.steps = 0; game.oil = 100;
    game.mode = MODES.TITLE;
    return true;
  }
  if (name === 'cover') {
    // Mid-descent in the Clockwork Vault: one key in hand, wisp in view,
    // map half-charted, gate beacon marked, run timed and counted.
    startLevel(game, 2, 20261212);
    exploreDetours(game, 0.32);
    const firstKey = game.maze.keys[0];
    walkAlong(game, bfsPath(game.maze.grid, { x: game.player.cellX, y: game.player.cellY }, firstKey).slice(1));
    firstKey.taken = true;
    game.keysGot = 1;
    const onward = bfsPath(game.maze.grid, firstKey, game.maze.exit);
    walkAlong(game, onward.slice(1, Math.floor(onward.length * 0.42)));
    // Two spark shards already gathered, one charted nearby, and the tail of
    // a lantern flare still expanding — the new systems, visible in frame.
    game.maze.shards.slice(0, 2).forEach((s) => { s.taken = true; });
    game.shardsGot = 2;
    if (game.maze.shards[2]) {
      revealAround(game, game.maze.shards[2].x, game.maze.shards[2].y, 1);
    }
    game.rings = [{ x: game.player.x, y: game.player.y, age: 0.22, life: 0.65 }];
    game.flaresUsed = 1;
    game.nearestWisp = 3.1;
    // Park a wisp a few cells ahead so the danger reads in the shot.
    const ahead = onward[Math.max(0, Math.floor(onward.length * 0.42) - 5)];
    if (game.maze.wisps[0] && ahead) { game.maze.wisps[0].x = ahead.x; game.maze.wisps[0].y = ahead.y; }
    game.time = 83.4; game.oil = 67; game.steps = 118; game.unlocked = 3;
    game.best = { 0: { time: 64.2, steps: 58, stars: 3 }, 1: { time: 127.8, steps: 96, stars: 3 } };
    game.score = computeScore(game);
    toast(game, '🗝 Ember key 1 of 2 — one more seal on the Sun Gate.', 999);
    game.mode = MODES.PLAYING;
    return true;
  }
  if (name === 'gate') {
    // Both keys gathered, gate open, keeper steps from the beacon,
    // map nearly full: the way out, marked and worth finding.
    startLevel(game, 1, 777001);
    exploreDetours(game, 0.7);
    for (const key of game.maze.keys) {
      walkAlong(game, bfsPath(game.maze.grid, { x: game.player.cellX, y: game.player.cellY }, key).slice(1));
      key.taken = true;
    }
    game.keysGot = game.level.keys;
    const toGate = bfsPath(game.maze.grid, { x: game.player.cellX, y: game.player.cellY }, game.maze.exit);
    walkAlong(game, toGate.slice(1, Math.max(1, toGate.length - 4)));
    revealAround(game, game.maze.exit.x, game.maze.exit.y, 3);
    game.maze.shards.slice(0, 3).forEach((s) => { s.taken = true; });
    game.shardsGot = 3;
    game.flaresUsed = 1;
    game.time = 127.8; game.oil = 44; game.steps = 121; game.unlocked = 2;
    game.best = { 0: { time: 64.2, steps: 58, stars: 3 } };
    game.score = computeScore(game);
    toast(game, '☀ The Sun Gate is open! Follow the golden beacon.', 999);
    game.mode = MODES.PLAYING;
    return true;
  }
  if (name === 'clear') {
    startLevel(game, 3, 909090);
    exploreDetours(game, 0.65);
    for (const key of game.maze.keys) key.taken = true;
    game.keysGot = game.level.keys;
    walkAlong(game, bfsPath(game.maze.grid, { x: game.player.cellX, y: game.player.cellY }, game.maze.exit).slice(1));
    game.maze.shards.slice(0, 5).forEach((s) => { s.taken = true; });
    game.shardsGot = 5;
    game.flaresUsed = 2;
    game.wispHits = 0;
    game.time = 168.2; game.oil = 38; game.steps = game.maze.par - 9;
    game.score = computeScore(game) + 750 + 200;
    game.totalScore = game.score + 2410;
    game.clearStats = {
      time: game.time, steps: game.steps, par: game.maze.par, stars: 3,
      score: game.score, explored: exploredPercent(game), oilLeft: 38,
      shardsGot: game.shardsGot, shardsTotal: game.maze.shards.length,
      flaresUsed: game.flaresUsed, wispHits: 0, untouched: true,
      grade: 'Untouched Keeper',
    };
    game.unlocked = 5;
    game.best = { 0: { time: 64.2, steps: 58, stars: 3 }, 1: { time: 127.8, steps: 96, stars: 3 }, 2: { time: 151.5, steps: 121, stars: 2 } };
    game.mode = MODES.CLEAR;
    return true;
  }
  return false;
}
