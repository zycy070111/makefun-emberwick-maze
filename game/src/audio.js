// audio.js — every sound is synthesised with WebAudio: no audio files, no
// network. A soft ember-pad hums underneath; footsteps, wall bumps, key
// chimes, shard sparkles, the lantern flare, wisp shrieks and the Sun Gate
// fanfare are little oscillator and filtered-noise phrases.
//
// This revision adds the flare's bright whoosh-and-chime, a glassy shard
// arpeggio, and a low two-note oil warning that matches the on-screen
// low-oil toasts in game.js. The pad also gained a very slow fifth so the
// cave hum breathes instead of sitting on one chord.

let ctx = null;
let master = null;
let muted = false;
let padNodes = null;

export function initAudio() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume();
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.5;
  master.connect(ctx.destination);
  startPad();
}

export function setMuted(value) {
  muted = value;
  if (master) {
    master.gain.linearRampToValueAtTime(
      muted ? 0 : 0.5, ctx.currentTime + 0.08);
  }
  return muted;
}

export function isMuted() {
  return muted;
}

function startPad() {
  // Detuned triangles through a slow-breathing lowpass: a cave hum. The
  // fifth (329.6 Hz) fades in and out on its own slower LFO so the chord
  // seems to turn over in its sleep.
  const gain = ctx.createGain();
  gain.gain.value = 0.035;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 420;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.07;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 160;
  lfo.connect(lfoGain);
  lfoGain.connect(filter.frequency);
  const notes = [110, 164.8, 220];
  padNodes = notes.map((f) => {
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = f;
    o.connect(filter);
    o.start();
    return o;
  });
  const fifth = ctx.createOscillator();
  fifth.type = 'sine';
  fifth.frequency.value = 329.6;
  const fifthGain = ctx.createGain();
  fifthGain.gain.value = 0.012;
  const fifthLfo = ctx.createOscillator();
  fifthLfo.frequency.value = 0.045;
  const fifthLfoGain = ctx.createGain();
  fifthLfoGain.gain.value = 0.01;
  fifthLfo.connect(fifthLfoGain);
  fifthLfoGain.connect(fifthGain.gain);
  fifth.connect(fifthGain);
  fifthGain.connect(filter);
  fifth.start();
  fifthLfo.start();
  padNodes.push(fifth);
  filter.connect(gain);
  gain.connect(master);
  lfo.start();
}

function tone({
  freq = 440, end = null, type = 'sine', dur = 0.15, vol = 0.2, delay = 0,
}) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (end) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, end), t0 + dur);
  }
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(vol, t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain);
  gain.connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function noiseBurst({ dur = 0.08, vol = 0.12, freq = 900, delay = 0, sweepTo = null }) {
  if (!ctx || muted) return;
  const t0 = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(freq, t0);
  if (sweepTo) {
    filter.frequency.exponentialRampToValueAtTime(sweepTo, t0 + dur);
  }
  const gain = ctx.createGain();
  gain.gain.value = vol;
  src.connect(filter);
  filter.connect(gain);
  gain.connect(master);
  src.start(t0);
}

export const sfx = {
  step(hurry) {
    noiseBurst({
      dur: 0.05,
      vol: hurry ? 0.07 : 0.045,
      freq: hurry ? 1300 : 950,
    });
  },
  bump() {
    tone({ freq: 96, end: 58, type: 'triangle', dur: 0.14, vol: 0.22 });
    noiseBurst({ dur: 0.06, vol: 0.08, freq: 300 });
  },
  key() {
    [880, 1174.7, 1568].forEach((f, i) => tone({
      freq: f, type: 'sine', dur: 0.34, vol: 0.16, delay: i * 0.09,
    }));
  },
  shard() {
    // Glassy upward arpeggio, brighter and shorter than a key chime so the
    // ear learns "optional treasure" versus "seal broken".
    [1568, 2093, 2637, 3136].forEach((f, i) => tone({
      freq: f, type: 'sine', dur: 0.22, vol: 0.11, delay: i * 0.055,
    }));
    noiseBurst({ dur: 0.16, vol: 0.03, freq: 6200 });
  },
  oil() {
    tone({ freq: 392, end: 587, type: 'sine', dur: 0.22, vol: 0.15 });
    tone({ freq: 784, dur: 0.3, vol: 0.1, delay: 0.1 });
  },
  flare() {
    // A breath of noise sweeping up through the bandpass, a warm swell
    // underneath, and a high chime as the light settles — the sound of a
    // wick flaring and every wisp in earshot thinking better of it.
    noiseBurst({ dur: 0.45, vol: 0.16, freq: 500, sweepTo: 4200 });
    tone({ freq: 220, end: 440, type: 'triangle', dur: 0.4, vol: 0.14 });
    tone({ freq: 1318.5, type: 'sine', dur: 0.5, vol: 0.1, delay: 0.14 });
    tone({ freq: 1975.5, type: 'sine', dur: 0.42, vol: 0.06, delay: 0.22 });
  },
  warn() {
    // Low-oil warning: two soft, descending notes. Noticeable, not alarming.
    tone({ freq: 330, type: 'triangle', dur: 0.24, vol: 0.13 });
    tone({ freq: 262, type: 'triangle', dur: 0.34, vol: 0.13, delay: 0.2 });
  },
  unlock() {
    [523.3, 659.3, 784, 1046.5].forEach((f, i) => tone({
      freq: f, type: 'triangle', dur: 0.5, vol: 0.18, delay: i * 0.13,
    }));
  },
  locked() {
    tone({ freq: 196, type: 'square', dur: 0.12, vol: 0.07 });
    tone({ freq: 185, type: 'square', dur: 0.16, vol: 0.07, delay: 0.13 });
  },
  wisp() {
    tone({ freq: 1400, end: 320, type: 'sawtooth', dur: 0.4, vol: 0.09 });
    noiseBurst({ dur: 0.3, vol: 0.06, freq: 2400 });
  },
  ping() {
    tone({ freq: 1568, dur: 0.25, vol: 0.08 });
  },
  click() {
    tone({ freq: 660, dur: 0.06, vol: 0.08, type: 'triangle' });
  },
  win() {
    [523.3, 659.3, 784, 1046.5, 784, 1046.5, 1318.5].forEach((f, i) => tone({
      freq: f, type: 'triangle', dur: 0.55, vol: 0.18, delay: i * 0.16,
    }));
    noiseBurst({ dur: 0.7, vol: 0.04, freq: 5200, delay: 0.2 });
  },
  lose() {
    [392, 349.2, 311.1, 261.6].forEach((f, i) => tone({
      freq: f, type: 'triangle', dur: 0.5, vol: 0.15, delay: i * 0.22,
    }));
  },
};
