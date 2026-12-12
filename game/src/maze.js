// maze.js — generation and pathfinding for Emberwick.
//
// A recursive-backtracker carves the perfect maze over odd-coordinate cells,
// then "braiding" knocks out a few extra walls so there are loops to outwit
// wisps with. Placement is then done against a BFS distance field from the
// start, which is what makes the layout feel designed rather than scattered:
//
//   * the Sun Gate waits at the farthest reachable cell;
//   * ember keys hide in far dead ends, spread apart, off the solution path
//     where the maze allows it, so collecting them forces real detours;
//   * oil flasks sit off-solution at a middling distance, so a detour pays
//     for itself in lantern light;
//   * spark shards (new in this revision) reward the remaining dead ends —
//     optional score, never required, never on top of a key or flask;
//   * gloom-wisps patrol long BFS routes between distant cells, at a speed
//     set by the level, and can be stunned by a lantern flare (game.js).
//
// Everything is seeded: same level + same seed -> same maze, every run, which
// is what makes the staged screenshots and headless self-tests meaningful.

import { makeRng, shuffle } from './random.js';

export const WALL = 1;
export const FLOOR = 0;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function generateMaze(level, seed) {
  const rng = makeRng(seed);
  const { cols, rows } = level;
  const grid = Array.from({ length: rows }, () => new Array(cols).fill(WALL));

  carvePerfectMaze(grid, cols, rows, rng);
  const deadEndsBeforeBraid = collectDeadEnds(grid, cols, rows);
  braidMaze(grid, cols, rows, level.braid, rng, deadEndsBeforeBraid);

  const start = { x: 1, y: 1 };
  const dist = bfsDistances(grid, start);
  const exit = farthestCell(grid, dist);
  const solution = bfsPath(grid, start, exit);
  const onSolution = new Set(solution.map((c) => c.x + ',' + c.y));
  // Dead ends are recomputed after braiding: a braided dead end is a loop
  // now, and hiding a key in a through-corridor would feel arbitrary.
  const deadEnds = collectDeadEnds(grid, cols, rows);

  const taken = new Set([start.x + ',' + start.y, exit.x + ',' + exit.y]);
  const keys = placeKeys(level, rng, grid, dist, deadEnds, exit, taken);
  const flasks = placeFlasks(level, rng, grid, dist, onSolution, exit, taken);
  const shards = placeShards(level, rng, grid, dist, deadEnds, onSolution, taken);
  const wisps = placeWisps(level, rng, grid, dist);

  // Par counts the solution plus a fair allowance per key detour. Shards are
  // deliberately excluded: they are a score gamble against par, not a chore.
  const par = Math.round((solution.length + keys.length * 14) * level.parSlack);

  return {
    grid, cols, rows, start, exit, keys, flasks, shards, wisps,
    solution, par, seed,
    // Exposed for the ledger / self-tests: how much maze there is to chart.
    floorCount: countFloor(grid),
    deadEndCount: deadEnds.length,
  };
}

// ---- carving ---------------------------------------------------------------

function carvePerfectMaze(grid, cols, rows, rng) {
  // Recursive backtracker over odd-coordinate cells. Iterative, so even the
  // largest descent cannot blow the call stack.
  const stack = [[1, 1]];
  grid[1][1] = FLOOR;
  while (stack.length) {
    const [x, y] = stack[stack.length - 1];
    const options = DIRS
      .map(([dx, dy]) => [x + dx * 2, y + dy * 2, dx, dy])
      .filter(([nx, ny]) =>
        nx > 0 && ny > 0 && nx < cols - 1 && ny < rows - 1 && grid[ny][nx] === WALL);
    if (!options.length) {
      stack.pop();
      continue;
    }
    const [nx, ny, dx, dy] = options[Math.floor(rng() * options.length)];
    grid[y + dy][x + dx] = FLOOR;
    grid[ny][nx] = FLOOR;
    stack.push([nx, ny]);
  }
}

function collectDeadEnds(grid, cols, rows) {
  const ends = [];
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) {
      if (grid[y][x] === FLOOR && openNeighbours(grid, x, y).length === 1) {
        ends.push([x, y]);
      }
    }
  }
  return ends;
}

function braidMaze(grid, cols, rows, braid, rng, deadEnds) {
  // Remove some dead-end walls to create loops (escape routes around wisps).
  // A wall is only knocked out when the cell beyond it is already floor, so
  // braiding can never open the outer border or create a sealed pocket.
  const shuffled = shuffle(rng, [...deadEnds]);
  for (const [x, y] of shuffled) {
    if (rng() > braid * 4) continue;
    // The cell may have stopped being a dead end earlier in this pass.
    if (openNeighbours(grid, x, y).length !== 1) continue;
    const walls = DIRS.filter(([dx, dy]) => {
      const nx = x + dx;
      const ny = y + dy;
      return nx > 0 && ny > 0 && nx < cols - 1 && ny < rows - 1
        && grid[ny][nx] === WALL
        && grid[ny + dy] !== undefined
        && grid[ny + dy][nx + dx] === FLOOR;
    });
    if (walls.length) {
      const [dx, dy] = walls[Math.floor(rng() * walls.length)];
      grid[y + dy][x + dx] = FLOOR;
    }
  }
}

// ---- placement -------------------------------------------------------------

function placeKeys(level, rng, grid, dist, deadEnds, exit, taken) {
  // Far dead ends first, spread apart. Two passes: strict spacing first, then
  // a relaxed pass, so a small or heavily braided maze still gets its keys
  // instead of silently shipping a descent with fewer seals than advertised.
  const spots = deadEnds
    .filter(([x, y]) => !taken.has(x + ',' + y) && dist[y][x] > 6)
    .sort((a, b) => dist[b[1]][b[0]] - dist[a[1]][a[0]]);
  const keys = [];
  for (const minGap of [7, 4, 0]) {
    for (const [x, y] of spots) {
      if (keys.length >= level.keys) break;
      if (taken.has(x + ',' + y)) continue;
      if (keys.some((k) => Math.abs(k.x - x) + Math.abs(k.y - y) < minGap)) continue;
      keys.push({ x, y, taken: false });
      taken.add(x + ',' + y);
    }
    if (keys.length >= level.keys) break;
  }
  // Last resort: any distant floor that is not already spoken for.
  let guard = 0;
  while (keys.length < level.keys && guard++ < 60) {
    const c = randomFloor(rng, grid, (x, y) =>
      dist[y][x] > 8 && !taken.has(x + ',' + y));
    if (!c) break;
    keys.push({ ...c, taken: false });
    taken.add(c.x + ',' + c.y);
  }
  void exit;
  return keys;
}

function placeFlasks(level, rng, grid, dist, onSolution, exit, taken) {
  // Off-solution floors at a middling distance, spread out, so the keeper
  // finds oil by exploring side passages rather than by following the beacon.
  // Relaxed passes follow: the smallest descent cannot always honour the
  // ideal spacing, and a flask placed closer than ideal beats a missing one
  // (a headless sweep over seeds caught exactly that under-fill).
  const flasks = [];
  const passes = [
    { minGap: 5, offSolutionOnly: true, minDist: 5 },
    { minGap: 3, offSolutionOnly: true, minDist: 4 },
    { minGap: 0, offSolutionOnly: false, minDist: 3 },
  ];
  for (const pass of passes) {
    let guard = 0;
    while (flasks.length < level.oilFlasks && guard++ < 600) {
      const c = randomFloor(rng, grid, (x, y) =>
        (!pass.offSolutionOnly || !onSolution.has(x + ',' + y))
        && dist[y][x] > pass.minDist
        && !taken.has(x + ',' + y)
        && !flasks.some((f) => Math.abs(f.x - x) + Math.abs(f.y - y) < pass.minGap));
      if (c) {
        flasks.push({ ...c, taken: false });
        taken.add(c.x + ',' + c.y);
      }
    }
    if (flasks.length >= level.oilFlasks) break;
  }
  void exit;
  return flasks;
}

function placeShards(level, rng, grid, dist, deadEnds, onSolution, taken) {
  // Spark shards: the consolation prize in dead ends that hold no key, plus
  // a few off-solution corners. Pure score (and a sip of oil) — a keeper who
  // charts the whole map should out-score one who beelines the gate.
  const wanted = level.shards || 0;
  const shards = [];
  const ends = shuffle(rng, deadEnds.filter(([x, y]) =>
    !taken.has(x + ',' + y) && dist[y][x] > 4));
  for (const [x, y] of ends) {
    if (shards.length >= wanted) break;
    if (shards.some((s) => Math.abs(s.x - x) + Math.abs(s.y - y) < 4)) continue;
    shards.push({ x, y, taken: false });
    taken.add(x + ',' + y);
  }
  // Same relaxed-pass idea as flasks: ideal spacing first, then closer,
  // then anywhere off the start/exit — the advertised shard count is a
  // promise the ledger makes ("◆ 2 of 6"), so generation must keep it.
  const passes = [
    { minGap: 4, offSolutionOnly: true, minDist: 4 },
    { minGap: 2, offSolutionOnly: true, minDist: 3 },
    { minGap: 0, offSolutionOnly: false, minDist: 2 },
  ];
  for (const pass of passes) {
    let guard = 0;
    while (shards.length < wanted && guard++ < 600) {
      const c = randomFloor(rng, grid, (x, y) =>
        (!pass.offSolutionOnly || !onSolution.has(x + ',' + y))
        && dist[y][x] > pass.minDist
        && !taken.has(x + ',' + y)
        && !shards.some((s) => Math.abs(s.x - x) + Math.abs(s.y - y) < pass.minGap));
      if (c) {
        shards.push({ ...c, taken: false });
        taken.add(c.x + ',' + c.y);
      }
    }
    if (shards.length >= wanted) break;
  }
  return shards;
}

function placeWisps(level, rng, grid, dist) {
  // Each wisp patrols between two distant floor cells. The patrol route must
  // be long enough to be a route rather than a jitter in one corridor, and
  // wisps start away from the entrance so a descent never opens with a hit.
  const wisps = [];
  for (let i = 0; i < level.wisps; i++) {
    let placed = null;
    for (let attempt = 0; attempt < 24 && !placed; attempt++) {
      const a = randomFloor(rng, grid, (x, y) => dist[y][x] > 10);
      if (!a) break;
      const b = randomFloor(rng, grid, (x, y) =>
        Math.abs(x - a.x) + Math.abs(y - a.y) > 8 && dist[y][x] > 6);
      if (!b) continue;
      const candidate = makeWisp(grid, a, b, rng, level);
      if (candidate.path.length >= 10) placed = candidate;
    }
    if (placed) wisps.push(placed);
  }
  return wisps;
}

function makeWisp(grid, a, b, rng, level) {
  const baseSpeed = (level && level.wispSpeed) || 0.62;
  return {
    home: a,
    far: b,
    path: bfsPath(grid, a, b),
    step: 0,
    t: rng() * 4,               // desynchronise patrols from each other
    x: a.x,
    y: a.y,
    dir: 1,
    // Slight per-wisp variation around the level pace: no two feel identical.
    speed: baseSpeed * (0.88 + rng() * 0.28),
    cooldown: 0,
    stun: 0,                    // seconds left stunned by a lantern flare
  };
}

// Advance a wisp along its patrol path (ping-pong). A stunned wisp hangs
// where the flare caught it; `pace` lets the rules quicken every wisp once
// the Sun Gate opens, without rewriting each wisp's own speed.
export function stepWisp(wisp, dt, pace = 1) {
  if (wisp.stun > 0) {
    wisp.stun = Math.max(0, wisp.stun - dt);
    return;
  }
  if (wisp.path.length < 2) return;
  wisp.t += dt * wisp.speed * pace * wisp.dir;
  if (wisp.t >= wisp.path.length - 1) {
    wisp.t = wisp.path.length - 1;
    wisp.dir = -1;
  }
  if (wisp.t <= 0) {
    wisp.t = 0;
    wisp.dir = 1;
  }
  const i = Math.floor(wisp.t);
  const a = wisp.path[i];
  const b = wisp.path[Math.min(i + 1, wisp.path.length - 1)];
  const f = wisp.t - i;
  wisp.x = a.x + (b.x - a.x) * f;
  wisp.y = a.y + (b.y - a.y) * f;
}

// Drive a wisp back along its own patrol: a flare does not teleport it, it
// sends it retreating the way it came, stunned, so the keeper can slip past.
export function repelWisp(wisp, stunSeconds) {
  wisp.stun = Math.max(wisp.stun || 0, stunSeconds);
  wisp.dir = wisp.dir > 0 ? -1 : 1;
  // Nudge the patrol parameter away from the keeper's end of the route.
  wisp.t = clampNumber(wisp.t + wisp.dir * 1.5, 0, Math.max(0, wisp.path.length - 1));
  const i = Math.floor(wisp.t);
  const a = wisp.path[i];
  const b = wisp.path[Math.min(i + 1, wisp.path.length - 1)] || a;
  if (a && b) {
    const f = wisp.t - i;
    wisp.x = a.x + (b.x - a.x) * f;
    wisp.y = a.y + (b.y - a.y) * f;
  }
}

function clampNumber(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

// ---- grid queries & pathfinding --------------------------------------------

export function openNeighbours(grid, x, y) {
  return DIRS
    .filter(([dx, dy]) => grid[y + dy] && grid[y + dy][x + dx] === FLOOR)
    .map(([dx, dy]) => ({ x: x + dx, y: y + dy }));
}

export function isWall(grid, x, y) {
  if (y < 0 || x < 0 || y >= grid.length || x >= grid[0].length) return true;
  return grid[y][x] === WALL;
}

export function bfsDistances(grid, from) {
  const rows = grid.length;
  const cols = grid[0].length;
  const dist = Array.from({ length: rows }, () => new Array(cols).fill(-1));
  const queue = [from];
  dist[from.y][from.x] = 0;
  for (let head = 0; head < queue.length; head++) {
    const c = queue[head];
    for (const n of openNeighbours(grid, c.x, c.y)) {
      if (dist[n.y][n.x] === -1) {
        dist[n.y][n.x] = dist[c.y][c.x] + 1;
        queue.push(n);
      }
    }
  }
  return dist;
}

export function bfsPath(grid, from, to) {
  const rows = grid.length;
  const cols = grid[0].length;
  const prev = Array.from({ length: rows }, () => new Array(cols).fill(null));
  const queue = [from];
  if (!grid[from.y] || grid[from.y][from.x] !== FLOOR) return [];
  if (!grid[to.y] || grid[to.y][to.x] !== FLOOR) return [];
  prev[from.y][from.x] = from;
  for (let head = 0; head < queue.length; head++) {
    const c = queue[head];
    if (c.x === to.x && c.y === to.y) break;
    for (const n of openNeighbours(grid, c.x, c.y)) {
      if (!prev[n.y][n.x]) {
        prev[n.y][n.x] = c;
        queue.push(n);
      }
    }
  }
  if (!prev[to.y][to.x]) return [];
  const path = [];
  let cur = to;
  while (!(cur.x === from.x && cur.y === from.y)) {
    path.push(cur);
    cur = prev[cur.y][cur.x];
  }
  path.push(from);
  return path.reverse();
}

function farthestCell(grid, dist) {
  let best = { x: 1, y: 1 };
  let bestD = -1;
  for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < grid[0].length; x++) {
      if (dist[y][x] > bestD) {
        bestD = dist[y][x];
        best = { x, y };
      }
    }
  }
  return best;
}

function randomFloor(rng, grid, accept) {
  for (let tries = 0; tries < 300; tries++) {
    const x = 1 + Math.floor(rng() * (grid[0].length - 2));
    const y = 1 + Math.floor(rng() * (grid.length - 2));
    if (grid[y][x] === FLOOR && accept(x, y)) return { x, y };
  }
  return null;
}

function countFloor(grid) {
  let n = 0;
  for (const row of grid) for (const cell of row) if (cell === FLOOR) n++;
  return n;
}
