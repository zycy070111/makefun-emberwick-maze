// levels.js — the five descents of Emberwick. Each descent is larger, thirstier
// for lantern oil, and guarded by more gloom-wisps than the one above it.
// Palettes drift from mossy green stone, through drowned teal and clockwork
// violet, down to ember-lit basalt and the rose-dark Sunken Heart, so progress
// reads at a glance even before the ledger is consulted.
//
// Rework notes for this revision:
//   * every descent now hides spark shards — optional score pickups tucked
//     into dead ends, so a thorough keeper is rewarded for detouring;
//   * wisps get a per-level patrol speed instead of one global pace, and they
//     quicken once the Sun Gate opens (see game.js);
//   * each level carries a one-line flavour epitaph shown on the title card
//     and in the panel, giving the descent a place in the fiction;
//   * oil drain was eased a touch on the early descents now that flaring the
//     lantern (see FLARE below) is a second way to spend oil.

export const LEVELS = [
  {
    name: 'I · The Mossy Threshold',
    flavor: 'Wet stone, soft moss, and the first seal.',
    cols: 15, rows: 11, keys: 1, oilFlasks: 3, shards: 4, wisps: 0,
    braid: 0.10, oilDrain: 0.50, parSlack: 1.45, wispSpeed: 0.55,
    palette: {
      floorA: '#5d7a5c', floorB: '#547052', wall: '#33473a', wallTop: '#4c6a52',
      wallEdge: '#1c2a20', accent: '#9fd08a', fog: '#0a120d', inlay: '#7fae72',
    },
  },
  {
    name: 'II · The Drowned Arcade',
    flavor: 'Flooded arches. Something drifts between them.',
    cols: 19, rows: 13, keys: 2, oilFlasks: 4, shards: 5, wisps: 1,
    braid: 0.12, oilDrain: 0.62, parSlack: 1.40, wispSpeed: 0.62,
    palette: {
      floorA: '#4d7078', floorB: '#44666e', wall: '#2c444c', wallTop: '#40626c',
      wallEdge: '#14242a', accent: '#7fd4c9', fog: '#081114', inlay: '#5f9aa4',
    },
  },
  {
    name: 'III · The Clockwork Vault',
    flavor: 'Gears turn somewhere behind the violet stone.',
    cols: 21, rows: 15, keys: 2, oilFlasks: 5, shards: 6, wisps: 2,
    braid: 0.14, oilDrain: 0.74, parSlack: 1.35, wispSpeed: 0.70,
    palette: {
      floorA: '#6f6088', floorB: '#645578', wall: '#3e3454', wallTop: '#584a76',
      wallEdge: '#221c30', accent: '#c9a7ff', fog: '#0e0b16', inlay: '#8d7ab0',
    },
  },
  {
    name: 'IV · The Ember Galleries',
    flavor: 'Old forges breathe heat through the cracks.',
    cols: 25, rows: 17, keys: 3, oilFlasks: 6, shards: 7, wisps: 3,
    braid: 0.16, oilDrain: 0.86, parSlack: 1.30, wispSpeed: 0.78,
    palette: {
      floorA: '#8a6248', floorB: '#7d5840', wall: '#4e3428', wallTop: '#6e4a36',
      wallEdge: '#2a1c16', accent: '#ffb066', fog: '#140c08', inlay: '#b07d55',
    },
  },
  {
    name: 'V · The Sunken Heart',
    flavor: 'The last gate. The dark here remembers you.',
    cols: 29, rows: 19, keys: 3, oilFlasks: 7, shards: 8, wisps: 4,
    braid: 0.18, oilDrain: 0.98, parSlack: 1.25, wispSpeed: 0.86,
    palette: {
      floorA: '#7d5568', floorB: '#714c5e', wall: '#452c3a', wallTop: '#623f52',
      wallEdge: '#20141c', accent: '#ff8fb0', fog: '#100a0e', inlay: '#a06a82',
    },
  },
];

// Shared geometry: one canvas, a maze viewport on the left and the
// explorer's-map / run-ledger panel on the right.
export const TILE = 46;          // world pixels per maze cell
export const VIEW_W = 864;       // main maze viewport inside the canvas
export const VIEW_H = 668;
export const PANEL_X = 864;      // right-hand map + ledger panel
export const CANVAS_W = 1240;
export const CANVAS_H = 668;

// Lantern-flare tuning, shared by rules, rendering and the help text so the
// three can never disagree about what a flare costs or does.
export const FLARE = {
  oilCost: 12,        // oil burned in one bright pulse
  cooldown: 4,        // seconds before the wick can flare again
  revealRadius: 5,    // cells of map charted around the keeper
  repelRadius: 3.6,   // wisps this close (in cells) are driven off
  stunSeconds: 3,     // how long a repelled wisp hangs stunned
};
