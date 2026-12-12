// render.js — all of Emberwick's drawing: torch-lit stone corridors, the
// lantern-keeper, ember keys, spark shards, the Sun Gate, gloom-wisps, and
// the right-hand panel whose map fills in cell by cell as you explore.
// Pure canvas, no images, no libraries — every sprite is paths and gradients,
// so the same draw calls can be recorded headlessly for screenshots.
//
// This revision's visual pass:
//   * floors get a deterministic inlay pattern (diamonds, puddle sheen, gear
//     teeth, ember cracks, petal rings) keyed to the descent, so each level
//     reads as a different place and not just a different tint;
//   * some walls carry lit sconces where a corridor runs below them;
//   * spark shards, flare rings and a stunned-wisp state are drawn, and a
//     violet danger vignette closes in when a wisp is near;
//   * the HUD gains shard and flare-readiness chips, the ledger gains shard
//     and wisp-hit rows, and the clear card reports shards, flares, hits and
//     the keeper's grade;
//   * the minimap marks charted shards and charted wisps.

import {
  TILE, VIEW_W, VIEW_H, PANEL_X, CANVAS_W, CANVAS_H, LEVELS, FLARE,
} from './levels.js';
import { isWall } from './maze.js';
import {
  MODES, formatTime, exploredPercent, gateOpen, objectiveTarget,
  shardsTotal, flareReady,
} from './game.js';

const INK = '#f3e5c8';
const GOLD = '#ffd166';
const DIM = '#c9b48a';
const SHARD_BLUE = '#9fe8ff';

export function mapRect(game) {
  const w = CANVAS_W - PANEL_X - 36;
  const cell = Math.min(w / game.maze.cols, 232 / game.maze.rows);
  const mw = cell * game.maze.cols;
  const mh = cell * game.maze.rows;
  return {
    x: PANEL_X + (CANVAS_W - PANEL_X - mw) / 2,
    y: 88,
    w: mw,
    h: mh,
    cell,
  };
}

export function levelPipRects() {
  return LEVELS.map((_, i) => ({
    x: PANEL_X + 26 + i * 66,
    y: CANVAS_H - 58,
    w: 58,
    h: 38,
    index: i,
  }));
}

// Deterministic per-cell hash: decoration is stable frame to frame and
// identical in screenshots, with no stored decoration state.
function hash2(x, y) {
  let h = (x * 374761393 + y * 668265263) ^ 0x5bf03635;
  h = (h ^ (h >> 13)) * 1274126177;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}

export function render(ctx, game) {
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
  ctx.fillStyle = game.level.palette.fog;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  drawMazeView(ctx, game);
  drawPanel(ctx, game);
  if (game.mode === MODES.TITLE) drawTitle(ctx, game);
  if (game.mode === MODES.PAUSED) {
    drawCenterCard(ctx, game, '❚❚  PAUSED', [
      'The lantern waits.',
      'Press P or click Pause to keep walking.',
    ]);
  }
  if (game.mode === MODES.CLEAR || game.mode === MODES.DONE) {
    drawClearCard(ctx, game);
  }
}

function cameraFor(game) {
  const worldW = game.maze.cols * TILE;
  const worldH = game.maze.rows * TILE;
  const px = game.player.x * TILE;
  const py = game.player.y * TILE;
  const shakeX = game.shake ? (Math.random() - 0.5) * game.shake * 9 : 0;
  const shakeY = game.shake ? (Math.random() - 0.5) * game.shake * 9 : 0;
  return {
    x: clamp(px - VIEW_W / 2,
      Math.min(0, worldW - VIEW_W), Math.max(0, worldW - VIEW_W)) + shakeX,
    y: clamp(py - VIEW_H / 2,
      Math.min(0, worldH - VIEW_H), Math.max(0, worldH - VIEW_H)) + shakeY,
    px,
    py,
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---- the maze viewport -------------------------------------------------------

function drawMazeView(ctx, game) {
  const pal = game.level.palette;
  const cam = cameraFor(game);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, VIEW_W, VIEW_H);
  ctx.clip();

  const x0 = Math.max(0, Math.floor(cam.x / TILE) - 1);
  const y0 = Math.max(0, Math.floor(cam.y / TILE) - 1);
  const x1 = Math.min(game.maze.cols - 1, Math.ceil((cam.x + VIEW_W) / TILE) + 1);
  const y1 = Math.min(game.maze.rows - 1, Math.ceil((cam.y + VIEW_H) / TILE) + 1);

  // Unexplored dark: near-black with a whisper of stone grain. A flare charts
  // a wide circle at once, so this darkness is also the flare's scoreboard.
  ctx.fillStyle = pal.fog;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!game.explored.has(x + ',' + y)) {
        const sx = x * TILE - cam.x;
        const sy = y * TILE - cam.y;
        ctx.fillStyle = hash2(x, y) > 0.5
          ? 'rgba(255,240,210,0.022)'
          : 'rgba(0,0,0,0.16)';
        ctx.fillRect(sx, sy, TILE, TILE);
      }
    }
  }

  // Floors first, then walls so wall faces overlap the corridor below.
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!game.explored.has(x + ',' + y) || isWall(game.maze.grid, x, y)) continue;
      drawFloor(ctx, game, x, y, x * TILE - cam.x, y * TILE - cam.y);
    }
  }
  drawTrail(ctx, game, cam);
  drawClickPath(ctx, game, cam);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!game.explored.has(x + ',' + y) || !isWall(game.maze.grid, x, y)) continue;
      drawWall(ctx, game, x, y, x * TILE - cam.x, y * TILE - cam.y);
    }
  }
  // Pickups and the gate draw over wall faces so their labels stay readable.
  for (const flask of game.maze.flasks) {
    if (!flask.taken) drawFlask(ctx, game, flask, cam);
  }
  for (const shard of game.maze.shards || []) {
    if (!shard.taken) drawShard(ctx, game, shard, cam);
  }
  for (const key of game.maze.keys) {
    if (!key.taken) drawKey(ctx, game, key, cam);
  }
  drawSunGate(ctx, game, cam);
  for (const wisp of game.maze.wisps) drawWisp(ctx, game, wisp, cam);
  drawKeeper(ctx, game, cam);
  drawParticles(ctx, game, cam);
  drawRings(ctx, game, cam);
  drawTorchDarkness(ctx, game, cam);
  drawDangerVignette(ctx, game);
  drawObjectiveArrow(ctx, game, cam);
  ctx.restore();

  drawViewHud(ctx, game);
  // Divider between maze and panel.
  ctx.fillStyle = '#6d532f';
  ctx.fillRect(PANEL_X - 2, 0, 3, CANVAS_H);
  ctx.fillStyle = 'rgba(255,209,102,0.35)';
  ctx.fillRect(PANEL_X - 2, 0, 1, CANVAS_H);
}

function drawFloor(ctx, game, x, y, sx, sy) {
  const pal = game.level.palette;
  ctx.fillStyle = (x + y) % 2 ? pal.floorA : pal.floorB;
  ctx.fillRect(sx, sy, TILE, TILE);
  ctx.strokeStyle = 'rgba(0,0,0,0.28)';
  ctx.lineWidth = 1;
  ctx.strokeRect(sx + 0.5, sy + 0.5, TILE - 1, TILE - 1);

  drawFloorInlay(ctx, game, x, y, sx, sy);

  const h = hash2(x * 3, y * 7);
  if (h > 0.72) {
    // A crack wandering across the flagstone.
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(sx + 8 + h * 14, sy + 6);
    ctx.lineTo(sx + 18 + h * 8, sy + 20);
    ctx.lineTo(sx + 12 + h * 16, sy + 36);
    ctx.stroke();
  }
  if (h < 0.3) {
    // Moss / grit speckle in the level accent.
    ctx.fillStyle = pal.accent + '55';
    for (let i = 0; i < 4; i++) {
      const gx = sx + 6 + hash2(x + i, y) * (TILE - 12);
      const gy = sy + 6 + hash2(x, y + i) * (TILE - 12);
      ctx.beginPath();
      ctx.arc(gx, gy, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (x === game.maze.start.x && y === game.maze.start.y) {
    ctx.fillStyle = 'rgba(255,233,187,0.75)';
    ctx.font = '11px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('START', sx + TILE / 2, sy + TILE - 7);
  }
}

// One inlay motif per descent, drawn faintly underfoot. The motif is chosen
// by level index and placed by cell hash, so it costs no state.
function drawFloorInlay(ctx, game, x, y, sx, sy) {
  const pal = game.level.palette;
  const h = hash2(x * 13 + game.levelIndex * 101, y * 17);
  if (h > 0.42) return; // most flagstones stay plain; motifs are punctuation
  const cx = sx + TILE / 2;
  const cy = sy + TILE / 2;
  ctx.strokeStyle = pal.inlay + '66';
  ctx.fillStyle = pal.inlay + '40';
  ctx.lineWidth = 1.6;
  switch (game.levelIndex) {
    case 0: { // Mossy Threshold: a leaf-vein diamond
      ctx.beginPath();
      ctx.moveTo(cx, cy - 11);
      ctx.lineTo(cx + 8, cy);
      ctx.lineTo(cx, cy + 11);
      ctx.lineTo(cx - 8, cy);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy - 11);
      ctx.lineTo(cx, cy + 11);
      ctx.stroke();
      break;
    }
    case 1: { // Drowned Arcade: a puddle catching lantern light
      ctx.beginPath();
      ctx.ellipse(cx, cy + 4, 14, 6.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(190,240,235,0.35)';
      ctx.beginPath();
      ctx.ellipse(cx - 3, cy + 2, 7, 2.6, 0, Math.PI, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 2: { // Clockwork Vault: a small gear ring
      ctx.beginPath();
      ctx.arc(cx, cy, 8, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + h;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 8, cy + Math.sin(a) * 8);
        ctx.lineTo(cx + Math.cos(a) * 12, cy + Math.sin(a) * 12);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 3: { // Ember Galleries: a glowing crack
      ctx.strokeStyle = 'rgba(255,150,70,0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - 13, cy + 8);
      ctx.lineTo(cx - 4, cy - 2);
      ctx.lineTo(cx + 3, cy + 5);
      ctx.lineTo(cx + 13, cy - 7);
      ctx.stroke();
      break;
    }
    default: { // Sunken Heart: a petal ring
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + h * 2;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * 8, cy + Math.sin(a) * 8, 4.6, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(cx, cy, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawWall(ctx, game, x, y, sx, sy) {
  const pal = game.level.palette;
  const belowOpen = !isWall(game.maze.grid, x, y + 1);
  const face = belowOpen ? 13 : 5; // tall south face where a corridor runs below
  ctx.fillStyle = pal.wallEdge;
  ctx.fillRect(sx, sy, TILE, TILE);
  ctx.fillStyle = pal.wall;
  ctx.fillRect(sx + 1, sy + 1, TILE - 2, TILE - face - 1);
  ctx.fillStyle = pal.wallTop;
  ctx.fillRect(sx + 1, sy + 1, TILE - 2, 7);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fillRect(sx + 1, sy + 1, TILE - 2, 2);
  // Stone joints, offset per row like brickwork.
  ctx.strokeStyle = 'rgba(0,0,0,0.30)';
  ctx.lineWidth = 1;
  const jointY = sy + TILE - face - 12;
  ctx.beginPath();
  ctx.moveTo(sx + 2, jointY);
  ctx.lineTo(sx + TILE - 2, jointY);
  ctx.stroke();
  const jointX = sx + ((x + y) % 2 ? TILE * 0.34 : TILE * 0.66);
  ctx.beginPath();
  ctx.moveTo(jointX, sy + 9);
  ctx.lineTo(jointX, jointY);
  ctx.stroke();
  if (belowOpen) {
    // Lit lip above the corridor.
    ctx.fillStyle = 'rgba(255,190,90,0.20)';
    ctx.fillRect(sx + 1, sy + TILE - face, TILE - 2, 3);
  }
  const h = hash2(x * 5, y * 11);
  if (belowOpen && h > 0.86) {
    drawSconce(ctx, game, sx + TILE / 2, sy + TILE - face - 4);
  } else if (h > 0.8) {
    // A carved rune dot in the level accent.
    ctx.fillStyle = pal.accent + '88';
    ctx.beginPath();
    ctx.arc(sx + TILE / 2, sy + 18, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
}

// A wall torch over a corridor: bracket, cup and a two-tone flame. Purely
// decorative — the keeper's lantern is still the only light that matters —
// but it makes charted corridors feel inhabited.
function drawSconce(ctx, game, cx, cy) {
  const flicker = Math.sin(game.now * 9 + cx * 0.13) * 1.4;
  const glow = ctx.createRadialGradient(cx, cy - 8, 2, cx, cy - 8, 30);
  glow.addColorStop(0, 'rgba(255,190,100,0.4)');
  glow.addColorStop(1, 'rgba(255,160,60,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(cx - 30, cy - 38, 60, 60);
  ctx.strokeStyle = '#2c1e10';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx, cy + 4);
  ctx.lineTo(cx, cy - 6);
  ctx.stroke();
  ctx.fillStyle = '#4a3418';
  ctx.beginPath();
  ctx.moveTo(cx - 6, cy - 6);
  ctx.lineTo(cx + 6, cy - 6);
  ctx.lineTo(cx + 3, cy - 1);
  ctx.lineTo(cx - 3, cy - 1);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#ff9a3c';
  ctx.beginPath();
  ctx.ellipse(cx + flicker * 0.4, cy - 12, 4.4, 7.5 + flicker, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffe9a8';
  ctx.beginPath();
  ctx.ellipse(cx, cy - 10, 2.2, 4.2, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawTrail(ctx, game, cam) {
  const trail = game.trail.slice(-140);
  trail.forEach((c, i) => {
    const a = 0.10 + 0.42 * (i / Math.max(1, trail.length));
    ctx.fillStyle = `rgba(255,196,96,${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(c.x * TILE + TILE / 2 - cam.x,
      c.y * TILE + TILE / 2 - cam.y, 4.2, 0, Math.PI * 2);
    ctx.fill();
  });
  if (game.ping && game.now < game.ping.until) {
    const px = game.ping.x * TILE + TILE / 2 - cam.x;
    const py = game.ping.y * TILE + TILE / 2 - cam.y;
    const r = 8 + ((game.now * 26) % 18);
    ctx.strokeStyle = 'rgba(255,209,102,0.9)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.arc(px, py, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawClickPath(ctx, game, cam) {
  // The click-to-walk route as fading blue motes, brighter near the keeper.
  game.clickPath.forEach((c, i) => {
    const a = Math.max(0.25, 0.9 - i * 0.05);
    ctx.fillStyle = `rgba(159,216,255,${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(c.x * TILE + TILE / 2 - cam.x,
      c.y * TILE + TILE / 2 - cam.y, 4, 0, Math.PI * 2);
    ctx.fill();
  });
}

function drawKey(ctx, game, key, cam) {
  if (!game.explored.has(key.x + ',' + key.y)) return;
  const cx = key.x * TILE + TILE / 2 - cam.x;
  const cy = key.y * TILE + TILE / 2 - cam.y
    + Math.sin(game.now * 3 + key.x) * 3;
  const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 30);
  glow.addColorStop(0, 'rgba(255,209,102,0.55)');
  glow.addColorStop(1, 'rgba(255,209,102,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(cx - 30, cy - 30, 60, 60);
  ctx.strokeStyle = GOLD;
  ctx.fillStyle = GOLD;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx - 8, cy, 7, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - 2, cy);
  ctx.lineTo(cx + 15, cy);
  ctx.stroke();
  ctx.lineWidth = 3.4;
  ctx.beginPath();
  ctx.moveTo(cx + 9, cy);
  ctx.lineTo(cx + 9, cy + 8);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx + 15, cy);
  ctx.lineTo(cx + 15, cy + 10);
  ctx.stroke();
  ctx.font = 'bold 10px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText('EMBER KEY', cx, cy + 26);
}

function drawShard(ctx, game, shard, cam) {
  if (!game.explored.has(shard.x + ',' + shard.y)) return;
  const cx = shard.x * TILE + TILE / 2 - cam.x;
  const bob = Math.sin(game.now * 3.6 + shard.x * 1.7 + shard.y) * 3;
  const cy = shard.y * TILE + TILE / 2 - cam.y + bob;
  const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 26);
  glow.addColorStop(0, 'rgba(140,225,255,0.5)');
  glow.addColorStop(1, 'rgba(140,225,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(cx - 26, cy - 26, 52, 52);
  // A faceted diamond: bright core, darker lower facet, white sparkle.
  const spin = 0.72 + Math.sin(game.now * 2.2 + shard.x) * 0.28;
  ctx.fillStyle = SHARD_BLUE;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 13);
  ctx.lineTo(cx + 8 * spin, cy - 2);
  ctx.lineTo(cx, cy + 14);
  ctx.lineTo(cx - 8 * spin, cy - 2);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(40,110,160,0.55)';
  ctx.beginPath();
  ctx.moveTo(cx - 8 * spin, cy - 2);
  ctx.lineTo(cx + 8 * spin, cy - 2);
  ctx.lineTo(cx, cy + 14);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(240,252,255,0.9)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 13);
  ctx.lineTo(cx, cy + 14);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(cx - 2.5, cy - 6, 1.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = 'bold 9.5px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#c9f1ff';
  ctx.fillText('◆ SHARD', cx, cy + 27);
}

function drawFlask(ctx, game, flask, cam) {
  if (!game.explored.has(flask.x + ',' + flask.y)) return;
  const cx = flask.x * TILE + TILE / 2 - cam.x;
  const cy = flask.y * TILE + TILE / 2 - cam.y
    + Math.sin(game.now * 2.4 + flask.y) * 2;
  const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 24);
  glow.addColorStop(0, 'rgba(255,150,60,0.45)');
  glow.addColorStop(1, 'rgba(255,150,60,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(cx - 24, cy - 24, 48, 48);
  ctx.fillStyle = '#8a4b16';
  roundRect(ctx, cx - 8, cy - 6, 16, 18, 5);
  ctx.fill();
  ctx.fillStyle = '#ffb066';
  roundRect(ctx, cx - 8, cy + 2, 16, 10, 5);
  ctx.fill();
  ctx.fillStyle = '#5d3410';
  ctx.fillRect(cx - 3.5, cy - 13, 7, 8);
  ctx.fillStyle = '#ffe2a8';
  ctx.beginPath();
  ctx.arc(cx, cy - 16 + Math.sin(game.now * 9) * 1.2, 3.2, 0, Math.PI * 2);
  ctx.fill();
}

function drawSunGate(ctx, game, cam) {
  const { exit } = game.maze;
  const cx = exit.x * TILE + TILE / 2 - cam.x;
  const cy = exit.y * TILE + TILE / 2 - cam.y;
  const open = gateOpen(game);
  if (cx < -90 || cy < -140 || cx > VIEW_W + 90 || cy > VIEW_H + 90) return;
  // Beacon: a column of light you can hunt for across the dark.
  const beam = ctx.createLinearGradient(cx, cy - 150, cx, cy + 24);
  beam.addColorStop(0, 'rgba(255,220,130,0)');
  beam.addColorStop(1, open
    ? 'rgba(255,220,130,0.5)'
    : 'rgba(255,220,130,0.22)');
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(cx - 7, cy + 20);
  ctx.lineTo(cx - 20, cy - 150);
  ctx.lineTo(cx + 20, cy - 150);
  ctx.lineTo(cx + 7, cy + 20);
  ctx.closePath();
  ctx.fill();

  const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, 58);
  glow.addColorStop(0, open
    ? 'rgba(255,226,154,0.85)'
    : 'rgba(255,200,110,0.4)');
  glow.addColorStop(1, 'rgba(255,226,154,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(cx - 58, cy - 58, 116, 116);

  // Stone arch with a sun disc.
  ctx.fillStyle = '#4c3a26';
  ctx.fillRect(cx - 19, cy - 8, 8, 30);
  ctx.fillRect(cx + 11, cy - 8, 8, 30);
  ctx.beginPath();
  ctx.arc(cx, cy - 8, 19, Math.PI, 0);
  ctx.lineTo(cx + 19, cy - 8);
  ctx.lineTo(cx - 19, cy - 8);
  ctx.fill();
  ctx.fillStyle = open ? '#fff3c4' : '#c8a86a';
  ctx.beginPath();
  ctx.arc(cx, cy + 2, 12.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = open ? GOLD : '#8a6f42';
  ctx.lineWidth = 3;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + game.now * (open ? 0.7 : 0.12);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 15, cy + 2 + Math.sin(a) * 15);
    ctx.lineTo(cx + Math.cos(a) * 20.5, cy + 2 + Math.sin(a) * 20.5);
    ctx.stroke();
  }
  if (!open) {
    // The seal: keyholes still empty, one per key the descent demands.
    ctx.fillStyle = '#332514';
    const need = game.level.keys;
    for (let i = 0; i < need; i++) {
      const kx = cx + (i - (need - 1) / 2) * 11;
      ctx.beginPath();
      ctx.arc(kx, cy + 2, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(kx - 1.2, cy + 2, 2.4, 6);
    }
  }
  ctx.fillStyle = open ? '#fff0bd' : '#e8cf9a';
  ctx.font = 'bold 12px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(open ? '☀ SUN GATE — OPEN' : '☀ SUN GATE', cx, cy + 36);
}

function drawWisp(ctx, game, wisp, cam) {
  const cx = wisp.x * TILE + TILE / 2 - cam.x;
  const stunned = (wisp.stun || 0) > 0;
  const wobble = stunned
    ? Math.sin(game.now * 14 + wisp.home.x) * 1.6
    : Math.sin(game.now * 4 + wisp.home.x) * 4;
  const cy = wisp.y * TILE + TILE / 2 - cam.y + wobble;
  if (cx < -50 || cy < -50 || cx > VIEW_W + 50 || cy > VIEW_H + 50) return;
  const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 36);
  glow.addColorStop(0, stunned
    ? 'rgba(255,220,150,0.5)'
    : 'rgba(168,140,255,0.55)');
  glow.addColorStop(1, 'rgba(168,140,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(cx - 36, cy - 36, 72, 72);
  ctx.fillStyle = stunned
    ? 'rgba(214,200,255,0.75)'
    : 'rgba(196,178,255,0.92)';
  ctx.beginPath();
  ctx.arc(cx, cy - 3, 13, Math.PI, 0);
  for (let i = 0; i <= 4; i++) {
    const wx = cx + 13 - i * 6.5;
    const wave = stunned ? 1.2 : 3.4;
    ctx.lineTo(wx, cy + 12 + Math.sin(game.now * 10 + i * 1.7) * wave);
  }
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#241a3d';
  if (stunned) {
    // Spiral-dizzy eyes: two little crosses, plus orbiting stars.
    ctx.strokeStyle = '#241a3d';
    ctx.lineWidth = 2;
    for (const ex of [cx - 4.5, cx + 4.5]) {
      ctx.beginPath();
      ctx.moveTo(ex - 2.4, cy - 6.4);
      ctx.lineTo(ex + 2.4, cy - 1.6);
      ctx.moveTo(ex + 2.4, cy - 6.4);
      ctx.lineTo(ex - 2.4, cy - 1.6);
      ctx.stroke();
    }
    ctx.fillStyle = GOLD;
    ctx.font = 'bold 13px Georgia, serif';
    ctx.textAlign = 'center';
    for (let i = 0; i < 3; i++) {
      const a = game.now * 5 + (i / 3) * Math.PI * 2;
      ctx.fillText('✦', cx + Math.cos(a) * 17, cy - 16 + Math.sin(a) * 5);
    }
  } else {
    ctx.beginPath();
    ctx.arc(cx - 4.5, cy - 4, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + 4.5, cy - 4, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx, cy + 3.5, 2.6, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawKeeper(ctx, game, cam) {
  const p = game.player;
  const cx = cam.px - cam.x;
  const bob = p.moving
    ? Math.abs(Math.sin(p.bob)) * 3.4
    : Math.sin(game.now * 2.2) * 1.1;
  const cy = cam.py - cam.y - bob;
  if (p.invuln > 0 && Math.floor(game.now * 12) % 2 === 0) {
    ctx.globalAlpha = 0.45;
  }
  // Shadow
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.ellipse(cx, cam.py - cam.y + 17, 14, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  // Cloak, swaying with the stride
  const sway = p.moving ? Math.sin(p.bob) * 2.4 : 0;
  ctx.fillStyle = '#b3541e';
  ctx.beginPath();
  ctx.moveTo(cx - 12, cy + 17);
  ctx.quadraticCurveTo(cx - 13 + sway, cy - 4, cx - 6, cy - 13);
  ctx.lineTo(cx + 7, cy - 13);
  ctx.quadraticCurveTo(cx + 13 + sway, cy - 2, cx + 12, cy + 17);
  ctx.quadraticCurveTo(cx, cy + 21, cx - 12, cy + 17);
  ctx.fill();
  ctx.fillStyle = '#8f3f13';
  ctx.fillRect(cx - 12, cy + 13, 24, 4.5);
  // Satchel strap and a pouch that fills with spark shards
  ctx.strokeStyle = '#6d3a14';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx - 8, cy - 6);
  ctx.lineTo(cx + 9, cy + 10);
  ctx.stroke();
  ctx.fillStyle = '#7a4a20';
  roundRect(ctx, cx + 4, cy + 8, 11, 10, 3);
  ctx.fill();
  if (game.shardsGot > 0) {
    ctx.fillStyle = SHARD_BLUE;
    ctx.beginPath();
    ctx.arc(cx + 9.5, cy + 8, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  // Hood + face
  ctx.fillStyle = '#d97742';
  ctx.beginPath();
  ctx.arc(cx, cy - 14, 10.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f6d7ae';
  ctx.beginPath();
  ctx.arc(cx + p.facing * 1.6, cy - 13, 6.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#33241a';
  ctx.beginPath();
  ctx.arc(cx + p.facing * 3.4 - 2.4, cy - 14, 1.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx + p.facing * 3.4 + 2.6, cy - 14, 1.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#a86a44';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(cx + p.facing * 2, cy - 10.4, 2.6, 0.25, Math.PI - 0.25);
  ctx.stroke();
  // Scarf, tail fluttering behind the facing direction
  ctx.fillStyle = '#2e7d74';
  roundRect(ctx, cx - 8, cy - 7.5, 16, 5.5, 2.6);
  ctx.fill();
  const flutter = Math.sin(game.now * (p.moving ? 11 : 4)) * 2.2;
  ctx.beginPath();
  ctx.moveTo(cx - p.facing * 7, cy - 6);
  ctx.quadraticCurveTo(
    cx - p.facing * 16, cy - 4 + flutter,
    cx - p.facing * 18, cy + 3 + flutter);
  ctx.quadraticCurveTo(
    cx - p.facing * 11, cy + 1, cx - p.facing * 6, cy - 1);
  ctx.closePath();
  ctx.fill();
  // Lantern, held out toward the facing side; it swells when a flare is ready
  const lx = cx + p.facing * 16;
  const ly = cy + 3 + Math.sin(game.now * 5.2) * 1.6;
  ctx.strokeStyle = '#5d4326';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(cx + p.facing * 7, cy + 1);
  ctx.lineTo(lx, ly - 8);
  ctx.stroke();
  const ready = flareReady(game) && game.mode === MODES.PLAYING;
  const glowR = ready ? 32 + Math.sin(game.now * 6) * 4 : 26;
  const lg = ctx.createRadialGradient(lx, ly, 1, lx, ly, glowR);
  lg.addColorStop(0, 'rgba(255,224,150,0.95)');
  lg.addColorStop(1, 'rgba(255,180,70,0)');
  ctx.fillStyle = lg;
  ctx.fillRect(lx - glowR, ly - glowR, glowR * 2, glowR * 2);
  ctx.fillStyle = '#3d2c18';
  roundRect(ctx, lx - 6, ly - 9, 12, 17, 3);
  ctx.fill();
  ctx.fillStyle = game.oil > 0 ? '#ffd98a' : '#7a6a4d';
  roundRect(ctx, lx - 3.6, ly - 6, 7.2, 11, 2);
  ctx.fill();
  ctx.fillStyle = '#fff6dd';
  ctx.beginPath();
  ctx.arc(lx, ly - 0.5, ready ? 3.1 : 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

function drawParticles(ctx, game, cam) {
  for (const pt of game.particles) {
    const a = 1 - pt.age / pt.life;
    ctx.globalAlpha = Math.max(0, a);
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x * TILE - cam.x, pt.y * TILE - cam.y,
      pt.size * a + 0.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// Expanding rings left by a lantern flare (and by the gate opening).
function drawRings(ctx, game, cam) {
  for (const ring of game.rings || []) {
    const t = ring.age / ring.life;
    const radius = 14 + t * TILE * (FLARE.revealRadius - 0.6);
    const alpha = Math.max(0, 0.75 * (1 - t));
    ctx.strokeStyle = `rgba(255,226,154,${alpha.toFixed(3)})`;
    ctx.lineWidth = 5 * (1 - t) + 1;
    ctx.beginPath();
    ctx.arc(ring.x * TILE - cam.x, ring.y * TILE - cam.y,
      radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255,180,80,${(alpha * 0.55).toFixed(3)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(ring.x * TILE - cam.x, ring.y * TILE - cam.y,
      radius * 0.72, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function drawTorchDarkness(ctx, game, cam) {
  const cx = cam.px - cam.x;
  const cy = cam.py - cam.y;
  const flicker = Math.sin(game.now * 11) * 7 + Math.sin(game.now * 23.7) * 4;
  // The lit circle shrinks with the oil gauge, so low oil is felt, not read.
  const radius = (game.oil > 0 ? 265 + game.oil * 1.05 : 150) + flicker;
  const grad = ctx.createRadialGradient(
    cx, cy, radius * 0.32, cx, cy, radius * 1.55);
  grad.addColorStop(0, 'rgba(4,6,5,0)');
  grad.addColorStop(0.62, 'rgba(4,6,5,0.18)');
  grad.addColorStop(1, 'rgba(3,5,4,0.78)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  if (game.flash > 0) {
    ctx.fillStyle = `rgba(255,214,130,${(game.flash * 0.22).toFixed(3)})`;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }
  if (game.oil <= 0 && game.mode === MODES.PLAYING) {
    ctx.fillStyle = `rgba(255,120,80,${0.65 + Math.sin(game.now * 5) * 0.3})`;
    ctx.font = 'bold 17px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('🕯 THE LANTERN IS OUT — find oil, or feel your way!',
      VIEW_W / 2, 76);
  } else if (game.oil <= 12 && game.mode === MODES.PLAYING) {
    ctx.fillStyle = `rgba(255,170,90,${0.6 + Math.sin(game.now * 6) * 0.3})`;
    ctx.font = 'bold 15px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('🕯 Oil nearly gone — the light is closing in.',
      VIEW_W / 2, 76);
  }
}

// A violet edge-glow that tightens as the nearest awake wisp approaches:
// danger you can see coming before the touch, and a cue to flare.
function drawDangerVignette(ctx, game) {
  if (game.mode !== MODES.PLAYING) return;
  const d = game.nearestWisp;
  if (!Number.isFinite(d) || d > 4.2) return;
  const closeness = clamp(1 - d / 4.2, 0, 1);
  const pulse = 0.75 + Math.sin(game.now * 7) * 0.25;
  const alpha = (0.10 + closeness * 0.30) * pulse;
  const grad = ctx.createRadialGradient(
    VIEW_W / 2, VIEW_H / 2, VIEW_H * 0.34,
    VIEW_W / 2, VIEW_H / 2, VIEW_H * 0.78);
  grad.addColorStop(0, 'rgba(120,80,255,0)');
  grad.addColorStop(1, `rgba(120,80,255,${alpha.toFixed(3)})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  if (d < 2.4) {
    ctx.font = 'bold 14.5px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = `rgba(220,200,255,${(0.55 + closeness * 0.45).toFixed(3)})`;
    ctx.fillText(flareReady(game)
      ? '👻 Gloom-wisp close — F to flare it back!'
      : '👻 Gloom-wisp close!', VIEW_W / 2, VIEW_H - 104);
  }
}

function drawObjectiveArrow(ctx, game, cam) {
  if (game.mode !== MODES.PLAYING) return;
  const target = objectiveTarget(game);
  const tx = (target.x + 0.5) * TILE - cam.x;
  const ty = (target.y + 0.5) * TILE - cam.y;
  if (tx > 30 && tx < VIEW_W - 30 && ty > 30 && ty < VIEW_H - 30) return;
  const cx = cam.px - cam.x;
  const cy = cam.py - cam.y;
  const angle = Math.atan2(ty - cy, tx - cx);
  const ax = clamp(cx + Math.cos(angle) * 300, 44, VIEW_W - 44);
  const ay = clamp(cy + Math.sin(angle) * 250, 64, VIEW_H - 44);
  ctx.save();
  ctx.translate(ax, ay);
  ctx.rotate(angle);
  ctx.fillStyle = gateOpen(game) ? GOLD : '#ffcf7d';
  ctx.beginPath();
  ctx.moveTo(17, 0);
  ctx.lineTo(-9, -10);
  ctx.lineTo(-4, 0);
  ctx.lineTo(-9, 10);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.font = 'bold 12px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffe9bb';
  ctx.fillText(`${target.icon} ${target.label}`, ax, ay + 27);
}

function drawViewHud(ctx, game) {
  // Top-left chips: the timed, counted, keyed run — always visible, including
  // the two new resources (shards gathered, flare readiness).
  const shortName = game.level.name.split('·')[1].trim();
  const flareChip = game.flareCooldown > 0
    ? `✨ flare ${game.flareCooldown.toFixed(0)}s`
    : game.oil >= FLARE.oilCost
      ? '✨ F flare'
      : '✨ flare: oil!';
  const chips = [
    `⛏ ${shortName}`,
    `⏱ ${formatTime(game.time)}`,
    `👣 ${game.steps}/par ${game.maze.par}`,
    `🗝 ${game.keysGot}/${game.level.keys}`,
    `◆ ${game.shardsGot}/${shardsTotal(game)}`,
    flareChip,
  ];
  ctx.font = 'bold 14px Georgia, serif';
  let x = 14;
  for (const chip of chips) {
    const w = ctx.measureText(chip).width + 24;
    if (x + w > VIEW_W - 10) break; // never spill into the panel
    ctx.fillStyle = 'rgba(18,13,8,0.78)';
    roundRect(ctx, x, 12, w, 33, 9);
    ctx.fill();
    ctx.strokeStyle = chip === flareChip && flareReady(game)
      ? 'rgba(255,226,154,0.95)'
      : 'rgba(255,209,102,0.5)';
    ctx.lineWidth = 1;
    roundRect(ctx, x, 12, w, 33, 9);
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.fillText(chip, x + 12, 34);
    x += w + 8;
  }
  if (game.toast && game.now < game.toastUntil && game.mode === MODES.PLAYING) {
    ctx.font = 'bold 16.5px Georgia, serif';
    const w = Math.min(VIEW_W - 60, ctx.measureText(game.toast).width + 40);
    const tx = (VIEW_W - w) / 2;
    const ty = VIEW_H - 58;
    ctx.fillStyle = 'rgba(24,16,9,0.88)';
    roundRect(ctx, tx, ty, w, 40, 11);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,209,102,0.65)';
    roundRect(ctx, tx, ty, w, 40, 11);
    ctx.stroke();
    ctx.fillStyle = '#ffe9bb';
    ctx.textAlign = 'center';
    ctx.fillText(game.toast, VIEW_W / 2, ty + 26);
  }
}

// ---- right panel: the map that fills, and the run ledger ---------------------

function drawPanel(ctx, game) {
  const x = PANEL_X;
  const grad = ctx.createLinearGradient(x, 0, CANVAS_W, CANVAS_H);
  grad.addColorStop(0, '#2b2013');
  grad.addColorStop(1, '#1d150c');
  ctx.fillStyle = grad;
  ctx.fillRect(x, 0, CANVAS_W - x, CANVAS_H);

  ctx.textAlign = 'center';
  ctx.fillStyle = GOLD;
  ctx.font = 'bold 21px Georgia, serif';
  ctx.fillText('🗺  EXPLORER’S MAP', x + (CANVAS_W - x) / 2, 34);
  ctx.fillStyle = DIM;
  ctx.font = 'italic 13px Georgia, serif';
  ctx.fillText(
    `fills in as you walk — ${exploredPercent(game)}% charted`,
    x + (CANVAS_W - x) / 2, 55);
  // Explored progress bar
  const barX = x + 26;
  const barW = CANVAS_W - x - 52;
  ctx.fillStyle = '#171008';
  roundRect(ctx, barX, 62, barW, 9, 4.5);
  ctx.fill();
  ctx.fillStyle = game.level.palette.accent;
  if (exploredPercent(game) > 0) {
    roundRect(ctx, barX, 62, barW * exploredPercent(game) / 100, 9, 4.5);
    ctx.fill();
  }

  drawMinimap(ctx, game);
  drawLedger(ctx, game);
  drawLevelPips(ctx, game);
}

function drawMinimap(ctx, game) {
  const r = mapRect(game);
  ctx.fillStyle = '#120d07';
  roundRect(ctx, r.x - 7, r.y - 7, r.w + 14, r.h + 14, 10);
  ctx.fill();
  ctx.strokeStyle = '#8a6a3b';
  ctx.lineWidth = 1.4;
  roundRect(ctx, r.x - 7, r.y - 7, r.w + 14, r.h + 14, 10);
  ctx.stroke();
  const pal = game.level.palette;
  ctx.fillStyle = '#241a10'; // uncharted parchment-dark inside the map frame
  ctx.fillRect(r.x, r.y, r.w, r.h);
  for (let y = 0; y < game.maze.rows; y++) {
    for (let cx = 0; cx < game.maze.cols; cx++) {
      if (!game.explored.has(cx + ',' + y)) continue;
      ctx.fillStyle = isWall(game.maze.grid, cx, y) ? pal.wall : '#e8d5a8';
      ctx.fillRect(r.x + cx * r.cell, r.y + y * r.cell,
        Math.ceil(r.cell), Math.ceil(r.cell));
    }
  }
  // Trail on the map
  ctx.fillStyle = 'rgba(232,106,23,0.75)';
  for (const c of game.trail.slice(-220)) {
    ctx.fillRect(r.x + c.x * r.cell + r.cell * 0.3,
      r.y + c.y * r.cell + r.cell * 0.3, r.cell * 0.4, r.cell * 0.4);
  }
  const dot = (cell, color, rad) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(r.x + (cell.x + 0.5) * r.cell,
      r.y + (cell.y + 0.5) * r.cell, rad, 0, Math.PI * 2);
    ctx.fill();
  };
  dot(game.maze.start, '#2e7d74', Math.max(3, r.cell * 0.34));
  for (const flask of game.maze.flasks) {
    if (!flask.taken && game.explored.has(flask.x + ',' + flask.y)) {
      dot(flask, '#ff8c42', Math.max(2.6, r.cell * 0.3));
    }
  }
  for (const shard of game.maze.shards || []) {
    if (!shard.taken && game.explored.has(shard.x + ',' + shard.y)) {
      // A tiny diamond, so shards never read as keys or flasks on the map.
      const sx = r.x + (shard.x + 0.5) * r.cell;
      const sy = r.y + (shard.y + 0.5) * r.cell;
      const rad = Math.max(3, r.cell * 0.36);
      ctx.fillStyle = SHARD_BLUE;
      ctx.beginPath();
      ctx.moveTo(sx, sy - rad);
      ctx.lineTo(sx + rad * 0.7, sy);
      ctx.lineTo(sx, sy + rad);
      ctx.lineTo(sx - rad * 0.7, sy);
      ctx.closePath();
      ctx.fill();
    }
  }
  for (const key of game.maze.keys) {
    if (!key.taken && game.explored.has(key.x + ',' + key.y)) {
      dot(key, GOLD, Math.max(3.4, r.cell * 0.4));
      ctx.strokeStyle = '#7a5410';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(r.x + (key.x + 0.5) * r.cell,
        r.y + (key.y + 0.5) * r.cell,
        Math.max(3.4, r.cell * 0.4), 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  // Charted wisps show as violet dots — the map warns, the flare answers.
  for (const wisp of game.maze.wisps) {
    const wx = Math.floor(wisp.x);
    const wy = Math.floor(wisp.y);
    if (!game.explored.has(wx + ',' + wy)) continue;
    const stunned = (wisp.stun || 0) > 0;
    dot({ x: wisp.x, y: wisp.y },
      stunned ? 'rgba(200,180,255,0.55)' : '#a88cff',
      Math.max(3, r.cell * 0.36));
  }
  // The Sun Gate is marked from the start: its beacon is known to every keeper.
  const ex = r.x + (game.maze.exit.x + 0.5) * r.cell;
  const ey = r.y + (game.maze.exit.y + 0.5) * r.cell;
  const pulse = 1 + Math.sin(game.now * 4) * 0.18;
  ctx.fillStyle = gateOpen(game) ? '#fff3c4' : GOLD;
  ctx.beginPath();
  ctx.arc(ex, ey, Math.max(5, r.cell * 0.55) * pulse, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 2;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(ex + Math.cos(a) * r.cell * 0.62,
      ey + Math.sin(a) * r.cell * 0.62);
    ctx.lineTo(ex + Math.cos(a) * r.cell * 0.85,
      ey + Math.sin(a) * r.cell * 0.85);
    ctx.stroke();
  }
  ctx.font = 'bold 11px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffe9bb';
  ctx.fillText('☀ SUN GATE',
    clamp(ex, r.x + 34, r.x + r.w - 34), ey - r.cell * 0.95);
  // Player: white-ringed ember dot, pulsing.
  const px = r.x + game.player.x * r.cell;
  const py = r.y + game.player.y * r.cell;
  ctx.fillStyle = 'rgba(255,140,60,0.35)';
  ctx.beginPath();
  ctx.arc(px, py, 5 + Math.sin(game.now * 5) * 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ff6a1a';
  ctx.beginPath();
  ctx.arc(px, py, 4.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#fff6dd';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(px, py, 4.4, 0, Math.PI * 2);
  ctx.stroke();
  ctx.font = 'bold 10.5px Georgia, serif';
  ctx.fillStyle = '#fff6dd';
  ctx.fillText('YOU', px, py - 10);
}

function drawLedger(ctx, game) {
  const x = PANEL_X + 26;
  const w = CANVAS_W - PANEL_X - 52;
  let y = 88 + 232 + 32;
  ctx.textAlign = 'left';
  ctx.fillStyle = GOLD;
  ctx.font = 'bold 15px Georgia, serif';
  ctx.fillText('📜  RUN LEDGER', x, y);
  // The descent's flavour line gets its own row: right-aligning it beside
  // the ledger title overlapped on the narrower panel.
  y += 18;
  ctx.fillStyle = DIM;
  ctx.font = 'italic 12.5px Georgia, serif';
  ctx.fillText(game.level.flavor || '', x, y);
  y += 2;
  const rows = [
    ['⏱ TIME', formatTime(game.time)],
    ['👣 STEPS', `${game.steps}  / par ${game.maze.par}`],
    ['🗝 EMBER KEYS',
      `${game.keysGot} of ${game.level.keys}${gateOpen(game) ? ' · OPEN ☀' : ''}`],
    ['◆ SPARK SHARDS', `${game.shardsGot} of ${shardsTotal(game)}`],
    ['⭐ SCORE', `${game.score}`],
  ];
  for (const [label, value] of rows) {
    y += 25;
    ctx.font = '13px Georgia, serif';
    ctx.fillStyle = DIM;
    ctx.fillText(label, x, y);
    ctx.font = 'bold 18px "Courier New", monospace';
    ctx.fillStyle = INK;
    ctx.textAlign = 'right';
    ctx.fillText(value, x + w, y);
    ctx.textAlign = 'left';
    ctx.strokeStyle = 'rgba(201,180,138,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + 6);
    ctx.lineTo(x + w, y + 6);
    ctx.stroke();
  }
  // Lantern oil gauge, with a notch at the flare cost so "can I flare?"
  // is answered by the gauge itself.
  y += 30;
  ctx.font = '13px Georgia, serif';
  ctx.fillStyle = DIM;
  ctx.fillText('🕯 LANTERN OIL', x, y);
  ctx.font = 'bold 15px "Courier New", monospace';
  ctx.fillStyle = INK;
  ctx.textAlign = 'right';
  ctx.fillText(`${Math.ceil(game.oil)}%`, x + w, y);
  ctx.textAlign = 'left';
  y += 8;
  ctx.fillStyle = '#171008';
  roundRect(ctx, x, y, w, 15, 7);
  ctx.fill();
  const oilGrad = ctx.createLinearGradient(x, y, x + w, y);
  oilGrad.addColorStop(0, '#e86a17');
  oilGrad.addColorStop(1, '#ffd166');
  ctx.fillStyle = game.oil < 22 ? '#ff5a3c' : oilGrad;
  if (game.oil > 0) {
    roundRect(ctx, x, y, Math.max(14, w * game.oil / 100), 15, 7);
    ctx.fill();
  }
  ctx.strokeStyle = '#8a6a3b';
  ctx.lineWidth = 1;
  roundRect(ctx, x, y, w, 15, 7);
  ctx.stroke();
  const notchX = x + w * FLARE.oilCost / 100;
  ctx.strokeStyle = 'rgba(255,246,221,0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(notchX, y - 3);
  ctx.lineTo(notchX, y + 18);
  ctx.stroke();
  ctx.font = '10.5px Georgia, serif';
  ctx.fillStyle = DIM;
  ctx.fillText('✨ flare cost', notchX + 5, y + 28);
  // Objective compass line + flare state
  y += 48;
  const target = objectiveTarget(game);
  const dx = target.x - game.player.cellX;
  const dy = target.y - game.player.cellY;
  const dist = Math.abs(dx) + Math.abs(dy);
  const arrow = Math.abs(dx) > Math.abs(dy)
    ? (dx > 0 ? '→' : '←')
    : (dy > 0 ? '↓' : '↑');
  ctx.font = 'bold 15px Georgia, serif';
  ctx.fillStyle = '#ffe9bb';
  ctx.fillText(`${target.icon} ${target.label} ${arrow}  (${dist} cells)`, x, y);
  ctx.textAlign = 'right';
  ctx.font = 'bold 13.5px Georgia, serif';
  ctx.fillStyle = flareReady(game) ? GOLD : DIM;
  ctx.fillText(game.flareCooldown > 0
    ? `✨ flare in ${game.flareCooldown.toFixed(1)}s`
    : flareReady(game) ? '✨ F — flare ready' : '✨ flare needs oil',
  x + w, y);
  ctx.textAlign = 'left';
}

function drawLevelPips(ctx, game) {
  ctx.font = '12px Georgia, serif';
  ctx.fillStyle = DIM;
  ctx.textAlign = 'left';
  ctx.fillText('DESCENT:', PANEL_X + 26, CANVAS_H - 66);
  for (const pip of levelPipRects()) {
    const locked = pip.index >= game.unlocked;
    const current = pip.index === game.levelIndex;
    ctx.fillStyle = current ? '#6d4a1f' : locked ? '#241a10' : '#3a2a17';
    roundRect(ctx, pip.x, pip.y, pip.w, pip.h, 9);
    ctx.fill();
    ctx.strokeStyle = current ? GOLD : '#6d532f';
    ctx.lineWidth = current ? 2 : 1;
    roundRect(ctx, pip.x, pip.y, pip.w, pip.h, 9);
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = locked ? '#7a6a4d' : INK;
    ctx.font = 'bold 16px Georgia, serif';
    ctx.fillText(locked ? '🔒' : ['I', 'II', 'III', 'IV', 'V'][pip.index],
      pip.x + pip.w / 2, pip.y + 20);
    const best = game.best[pip.index];
    // Compact form ("3★ 01:04.2"): three star glyphs plus a full time
    // overflowed the 58px pip and bled into its neighbours.
    ctx.font = '10px Georgia, serif';
    ctx.fillStyle = DIM;
    ctx.fillText(best
      ? `${best.stars}★ ${formatTime(best.time)}`
      : locked ? 'sealed' : 'open',
    pip.x + pip.w / 2, pip.y + 34);
  }
}

// ---- overlays ------------------------------------------------------------------

function drawTitle(ctx, game) {
  ctx.fillStyle = 'rgba(10,7,4,0.55)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const cx = VIEW_W / 2;
  ctx.textAlign = 'center';
  // Lantern emblem, gently bobbing
  const ly = 118 + Math.sin(game.now * 2.4) * 5;
  const glow = ctx.createRadialGradient(cx, ly, 4, cx, ly, 92);
  glow.addColorStop(0, 'rgba(255,214,130,0.8)');
  glow.addColorStop(1, 'rgba(255,180,70,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(cx - 92, ly - 92, 184, 184);
  ctx.fillStyle = '#3d2c18';
  roundRect(ctx, cx - 21, ly - 34, 42, 62, 9);
  ctx.fill();
  ctx.fillStyle = '#ffd98a';
  roundRect(ctx, cx - 13, ly - 24, 26, 42, 6);
  ctx.fill();
  ctx.fillStyle = '#fff6dd';
  ctx.beginPath();
  ctx.ellipse(cx, ly - 2, 7, 13 + Math.sin(game.now * 9) * 2,
    0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#8a6a3b';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, ly - 42, 13, Math.PI, 0);
  ctx.stroke();

  ctx.fillStyle = GOLD;
  ctx.font = 'bold 62px Georgia, serif';
  ctx.shadowColor = 'rgba(255,150,40,0.55)';
  ctx.shadowBlur = 26;
  ctx.fillText('EMBERWICK', cx, 250);
  ctx.shadowBlur = 0;
  ctx.fillStyle = INK;
  ctx.font = 'italic 22px Georgia, serif';
  ctx.fillText('— The Lantern Maze —', cx, 286);
  ctx.font = 'italic 15.5px Georgia, serif';
  ctx.fillStyle = DIM;
  ctx.fillText(game.level.flavor || '', cx, 314);
  ctx.font = '17px Georgia, serif';
  ctx.fillStyle = '#efe0bd';
  const lines = [
    'Five sunken mazes. One lantern, always thirsty.',
    '🗝 Gather every ember key to unseal the ☀ Sun Gate.',
    '🗺 Your map fills in as you walk — trust it, and your trail.',
    '✨ Press F to flare: burn oil to chart the dark and repel wisps.',
    '◆ Spark shards hide in dead ends — score for the thorough.',
    '⏱ Every run is timed and every step counted against par.',
  ];
  lines.forEach((line, i) => ctx.fillText(line, cx, 352 + i * 29));
  const pulse = 0.75 + Math.sin(game.now * 4) * 0.25;
  ctx.fillStyle = `rgba(255,220,150,${pulse.toFixed(3)})`;
  ctx.font = 'bold 23px Georgia, serif';
  ctx.fillText('▶  Press ENTER or click to descend', cx, 562);
  ctx.font = '14.5px Georgia, serif';
  ctx.fillStyle = DIM;
  ctx.fillText(
    'WASD / arrows move · click a mapped corridor to walk there · Shift hurries · F flares',
    cx, 594);
}

function drawCenterCard(ctx, game, title, lines) {
  ctx.fillStyle = 'rgba(10,7,4,0.58)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const w = 520;
  const h = 210;
  const x = (VIEW_W - w) / 2;
  const y = (VIEW_H - h) / 2;
  ctx.fillStyle = 'rgba(38,27,16,0.96)';
  roundRect(ctx, x, y, w, h, 18);
  ctx.fill();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 1.6;
  roundRect(ctx, x, y, w, h, 18);
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = GOLD;
  ctx.font = 'bold 36px Georgia, serif';
  ctx.fillText(title, VIEW_W / 2, y + 66);
  ctx.fillStyle = INK;
  ctx.font = '18px Georgia, serif';
  lines.forEach((line, i) => ctx.fillText(line, VIEW_W / 2, y + 112 + i * 32));
  void game;
}

function drawClearCard(ctx, game) {
  const s = game.clearStats;
  if (!s) return;
  ctx.fillStyle = 'rgba(10,7,4,0.5)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const w = 580;
  const h = 462;
  const x = (VIEW_W - w) / 2;
  const y = (VIEW_H - h) / 2;
  ctx.fillStyle = 'rgba(40,29,17,0.97)';
  roundRect(ctx, x, y, w, h, 20);
  ctx.fill();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 2;
  roundRect(ctx, x, y, w, h, 20);
  ctx.stroke();
  ctx.textAlign = 'center';
  const cx = VIEW_W / 2;
  ctx.font = '46px Georgia, serif';
  ctx.fillText('☀', cx, y + 62);
  ctx.fillStyle = GOLD;
  ctx.font = 'bold 36px Georgia, serif';
  ctx.fillText(game.mode === MODES.DONE
    ? 'THE SUNKEN HEART, LIT!'
    : 'SUN GATE REACHED!', cx, y + 110);
  ctx.font = '38px Georgia, serif';
  ctx.fillText('★'.repeat(s.stars) + '☆'.repeat(3 - s.stars), cx, y + 152);
  if (s.grade) {
    ctx.font = 'italic 18px Georgia, serif';
    ctx.fillStyle = '#ffe9bb';
    ctx.fillText(`— ${s.grade} —`, cx, y + 182);
  }
  ctx.font = '18.5px Georgia, serif';
  ctx.fillStyle = INK;
  const rows = [
    `⏱  Time  ${formatTime(s.time)}`,
    `👣  Steps  ${s.steps}  (par ${s.par})`,
    `🗺  Map charted  ${s.explored}%`,
    `◆  Spark shards  ${s.shardsGot ?? 0} of ${s.shardsTotal ?? 0}`,
    `🕯  Oil left  ${s.oilLeft}%   ·   ✨ Flares  ${s.flaresUsed ?? 0}`,
    s.untouched
      ? '👻  Untouched by wisps  (+200)'
      : `👻  Wisp hits  ${s.wispHits ?? 0}`,
    `⭐  Score  ${s.score}   ·   Total  ${game.totalScore}`,
  ];
  rows.forEach((row, i) => ctx.fillText(row, cx, y + 220 + i * 31));
  const pulse = 0.75 + Math.sin(game.now * 4) * 0.25;
  ctx.fillStyle = `rgba(255,220,150,${pulse.toFixed(3)})`;
  ctx.font = 'bold 20px Georgia, serif';
  ctx.fillText(game.mode === MODES.DONE
    ? '▶  ENTER — descend again from the Threshold'
    : `▶  ENTER — on to ${LEVELS[game.levelIndex + 1].name}`,
  cx, y + h - 26);
}

export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}
