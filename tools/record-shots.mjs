// record-shots.mjs — records the game's own render() draw calls for each
// ?shot= staged state, so tools/rasterize-shots.py can rasterize them into
// screenshots/ where no browser is available. In a browser the identical
// states open at game/index.html?shot=cover (etc.) and draw the same calls.
import { writeFileSync, mkdirSync } from 'node:fs';
import { createGame } from '../game/src/game.js';
import { stageShot } from '../game/src/shots.js';
import { render } from '../game/src/render.js';

class Gradient {
  constructor(type, coords) { this.__grad = { type, coords, stops: [] }; }
  addColorStop(at, color) { this.__grad.stops.push([at, color]); }
}

class RecordingContext {
  constructor() {
    this.commands = [];
    this.path = [];
    this.matrix = [1, 0, 0, 1, 0, 0];
    this.stack = [];
    this.clipBox = null;
    this.fillStyle = '#000'; this.strokeStyle = '#000';
    this.lineWidth = 1; this.lineCap = 'butt'; this.globalAlpha = 1;
    this.font = '10px sans-serif'; this.textAlign = 'left';
    this.shadowColor = 'transparent'; this.shadowBlur = 0;
  }
  save() {
    this.stack.push({
      matrix: [...this.matrix], clipBox: this.clipBox,
      fillStyle: this.fillStyle, strokeStyle: this.strokeStyle,
      lineWidth: this.lineWidth, globalAlpha: this.globalAlpha,
      font: this.font, textAlign: this.textAlign,
      shadowColor: this.shadowColor, shadowBlur: this.shadowBlur,
    });
  }
  restore() { Object.assign(this, this.stack.pop()); }
  translate(x, y) { this.matrix = mul(this.matrix, [1, 0, 0, 1, x, y]); }
  rotate(a) { const c = Math.cos(a), s = Math.sin(a); this.matrix = mul(this.matrix, [c, s, -s, c, 0, 0]); }
  scale(x, y) { this.matrix = mul(this.matrix, [x, 0, 0, y, 0, 0]); }
  pt(x, y) {
    const [a, b, c, d, e, f] = this.matrix;
    return [a * x + c * y + e, b * x + d * y + f];
  }
  beginPath() { this.path = []; }
  moveTo(x, y) { this.path.push([this.pt(x, y)]); }
  lineTo(x, y) {
    if (!this.path.length) this.moveTo(x, y);
    else this.path[this.path.length - 1].push(this.pt(x, y));
  }
  closePath() {
    const sub = this.path[this.path.length - 1];
    if (sub && sub.length > 1) sub.push([...sub[0]]);
  }
  rect(x, y, w, h) {
    this.path.push([this.pt(x, y), this.pt(x + w, y), this.pt(x + w, y + h), this.pt(x, y + h), this.pt(x, y)]);
  }
  arc(x, y, r, start, end, ccw = false) {
    let sweep = end - start;
    if (!ccw && sweep < 0) sweep += Math.PI * 2;
    if (ccw && sweep > 0) sweep -= Math.PI * 2;
    const steps = Math.max(8, Math.ceil(Math.abs(sweep) / 0.12));
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const a = start + (sweep * i) / steps;
      pts.push(this.pt(x + Math.cos(a) * r, y + Math.sin(a) * r));
    }
    if (this.path.length && this.path[this.path.length - 1].length) this.path[this.path.length - 1].push(...pts);
    else this.path.push(pts);
  }
  ellipse(x, y, rx, ry, _rot, start, end) {
    const steps = 40, pts = [];
    for (let i = 0; i <= steps; i++) {
      const a = start + ((end - start) * i) / steps;
      pts.push(this.pt(x + Math.cos(a) * rx, y + Math.sin(a) * ry));
    }
    this.path.push(pts);
  }
  quadraticCurveTo(cx, cy, x, y) {
    const sub = this.path[this.path.length - 1];
    const from = sub[sub.length - 1];
    const c = this.pt(cx, cy), to = this.pt(x, y);
    for (let i = 1; i <= 16; i++) {
      const t = i / 16, u = 1 - t;
      sub.push([
        u * u * from[0] + 2 * u * t * c[0] + t * t * to[0],
        u * u * from[1] + 2 * u * t * c[1] + t * t * to[1],
      ]);
    }
  }
  arcTo(x1, y1, x2, y2, _r) {
    // Rounded-corner approximation: quadratic through the corner point.
    this.quadraticCurveTo(x1, y1, x2, y2);
  }
  clip() {
    const pts = this.path.flat();
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    this.clipBox = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  styleValue(style) {
    return style instanceof Gradient ? style.__grad : style;
  }
  fill() {
    this.commands.push({
      op: 'fill', path: this.path, color: this.styleValue(this.fillStyle),
      alpha: this.globalAlpha, clip: this.clipBox,
    });
  }
  stroke() {
    this.commands.push({
      op: 'stroke', path: this.path, color: this.styleValue(this.strokeStyle),
      width: this.lineWidth, alpha: this.globalAlpha, clip: this.clipBox,
    });
  }
  fillRect(x, y, w, h) {
    const saved = this.path;
    this.path = [];
    this.rect(x, y, w, h);
    this.fill();
    this.path = saved;
  }
  strokeRect(x, y, w, h) {
    const saved = this.path;
    this.path = [];
    this.rect(x, y, w, h);
    this.stroke();
    this.path = saved;
  }
  clearRect() { /* first call only; background fill follows */ }
  fillText(text, x, y) {
    const [tx, ty] = this.pt(x, y);
    this.commands.push({
      op: 'text', text: String(text), x: tx, y: ty, font: this.font,
      align: this.textAlign, color: this.styleValue(this.fillStyle),
      alpha: this.globalAlpha, clip: this.clipBox,
      shadow: this.shadowBlur ? { color: this.shadowColor, blur: this.shadowBlur } : null,
    });
  }
  measureText(text) {
    const size = parseFloat(this.font) || 10;
    return { width: String(text).length * size * 0.62 };
  }
  createRadialGradient(x0, y0, r0, x1, y1, r1) {
    return new Gradient('radial', [...this.pt(x0, y0), r0, ...this.pt(x1, y1), r1]);
  }
  createLinearGradient(x0, y0, x1, y1) {
    return new Gradient('linear', [...this.pt(x0, y0), ...this.pt(x1, y1)]);
  }
}

function mul(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

mkdirSync(new URL('./shots-data/', import.meta.url), { recursive: true });
for (const name of ['cover', 'gate', 'title', 'clear']) {
  const game = createGame();
  if (!stageShot(game, name)) throw new Error('unknown shot ' + name);
  game.now = 12.34; // same frozen clock as game/src/main.js staging
  const ctx = new RecordingContext();
  render(ctx, game);
  const out = new URL(`./shots-data/${name}.json`, import.meta.url);
  writeFileSync(out, JSON.stringify(ctx.commands));
  console.log(name, ctx.commands.length, 'draw commands');
}
