// input.js — keyboard and mouse. WASD/arrows move (held keys combine, so
// diagonals work), Shift hurries, F flares the lantern, clicking a mapped
// corridor walks there, clicking the minimap pings it, and the descent pips
// in the panel switch levels. Keys 1–5 jump between unlocked descents.
//
// Held movement keys are tracked as a set and refreshed on blur, so alt-
// tabbing mid-stride can never leave the keeper walking into a wall forever.
// One-shot keys (flare, pause, restart, mute) ignore auto-repeat: holding F
// must not machine-gun flares the instant the cooldown ends.

import { TILE, VIEW_W, PANEL_X, CANVAS_W, CANVAS_H } from './levels.js';
import { mapRect, levelPipRects } from './render.js';

export function createInput(canvas, handlers) {
  const keys = new Set();
  const input = { x: 0, y: 0, hurry: false };

  function refresh() {
    input.x = (keys.has('right') ? 1 : 0) - (keys.has('left') ? 1 : 0);
    input.y = (keys.has('down') ? 1 : 0) - (keys.has('up') ? 1 : 0);
    input.hurry = keys.has('hurry');
  }

  const KEYMAP = {
    ArrowLeft: 'left', KeyA: 'left',
    ArrowRight: 'right', KeyD: 'right',
    ArrowUp: 'up', KeyW: 'up',
    ArrowDown: 'down', KeyS: 'down',
    ShiftLeft: 'hurry', ShiftRight: 'hurry',
  };

  window.addEventListener('keydown', (event) => {
    const mapped = KEYMAP[event.code];
    if (mapped) {
      keys.add(mapped);
      refresh();
      event.preventDefault();
      handlers.onFirstGesture();
      return;
    }
    if (event.repeat) return; // one-shot actions fire once per press
    if (event.code === 'Enter' || event.code === 'Space') {
      event.preventDefault();
      handlers.onConfirm();
    } else if (event.code === 'KeyF') {
      handlers.onFirstGesture();
      if (handlers.onFlare) handlers.onFlare();
    } else if (event.code === 'KeyP' || event.code === 'Escape') {
      handlers.onPause();
    } else if (event.code === 'KeyR') {
      handlers.onRestart();
    } else if (event.code === 'KeyM') {
      handlers.onMute();
    } else if (event.code === 'KeyH') {
      if (handlers.onHelp) handlers.onHelp();
    } else if (/^Digit[1-5]$/.test(event.code)) {
      handlers.onLevel(Number(event.code.slice(5)) - 1);
    }
  });

  window.addEventListener('keyup', (event) => {
    const mapped = KEYMAP[event.code];
    if (mapped) {
      keys.delete(mapped);
      refresh();
    }
  });

  window.addEventListener('blur', () => {
    keys.clear();
    refresh();
  });

  canvas.addEventListener('pointerdown', (event) => {
    canvas.focus();
    handlers.onFirstGesture();
    const rect = canvas.getBoundingClientRect();
    const cx = (event.clientX - rect.left) * (CANVAS_W / rect.width);
    const cy = (event.clientY - rect.top) * (CANVAS_H / rect.height);
    handlers.onCanvasClick(cx, cy, {
      TILE, VIEW_W, PANEL_X, mapRect, levelPipRects,
    });
  });

  return input;
}
