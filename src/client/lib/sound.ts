import { getPrefs } from './prefs';

/**
 * Card-table sounds, made on the fly with Web Audio (no audio files to download): a card slapped on a wooden table,
 * a harder slam for the last card of a round, a riffle shuffle, a flick for every dealt card and a sweep when a trick
 * is gathered. Each one is filtered noise shaped like the real thing, a little table resonance and a short room, with
 * small random variations so repeats never sound identical. Everything respects the sound preference.
 */
export type SoundName = 'slap' | 'slam' | 'riffle' | 'deal' | 'sweep' | 'select' | 'dry' | 'ogban' | 'error' | 'victory';

interface Bus {
  ctx: AudioContext;
  out: GainNode;
  room: GainNode;
  noise: AudioBuffer;
}

let bus: Bus | null = null;

function getBus(): Bus | null {
  if (typeof window === 'undefined') return null;
  if (!bus) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    const ctx = new AC();
    // Levels are set by hand: a compressor would mute the first sound and add its own make-up gain.
    const out = ctx.createGain();
    out.gain.value = 0.55;
    out.connect(ctx.destination);
    // A small, dark room: what turns a click into a card on a table.
    const room = ctx.createGain();
    room.gain.value = 0.22;
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 3200;
    const verb = ctx.createConvolver();
    verb.buffer = impulse(ctx, 0.32, 3.5);
    room.connect(damp).connect(verb).connect(out);
    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    bus = { ctx, out, room, noise };
  }
  if (bus.ctx.state === 'suspended') bus.ctx.resume().catch(() => undefined);
  return bus;
}

function impulse(ctx: AudioContext, seconds: number, decay: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** decay;
  }
  return buf;
}

const vary = (x: number, amount = 0.1) => x * (1 + (Math.random() * 2 - 1) * amount);

function route(b: Bus, node: AudioNode, wet: number, pan: number) {
  let last = node;
  if (pan && b.ctx.createStereoPanner) {
    const p = b.ctx.createStereoPanner();
    p.pan.value = pan;
    last = last.connect(p);
  }
  last.connect(b.out);
  if (wet > 0) {
    const send = b.ctx.createGain();
    send.gain.value = wet;
    last.connect(send).connect(b.room);
  }
}

interface BurstOpts {
  dur: number;
  gain: number;
  freq: number;
  /** Filter sweep target. */
  to?: number;
  type?: BiquadFilterType;
  q?: number;
  attack?: number;
  wet?: number;
  pan?: number;
}

/** A filtered noise burst: the paper and air of every card sound. */
function burst(b: Bus, at: number, o: BurstOpts) {
  const { ctx } = b;
  const src = ctx.createBufferSource();
  src.buffer = b.noise;
  const f = ctx.createBiquadFilter();
  f.type = o.type ?? 'bandpass';
  f.frequency.setValueAtTime(o.freq, at);
  if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, at + o.dur);
  f.Q.value = o.q ?? 0.8;
  const g = ctx.createGain();
  const attack = o.attack ?? 0.0015;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(o.gain, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + Math.max(o.dur, attack + 0.004));
  src.connect(f).connect(g);
  route(b, g, o.wet ?? 1, o.pan ?? 0);
  src.start(at, Math.random() * 0.8, o.dur + 0.05);
}

/** The table answering: a short, falling low tone. */
function thump(b: Bus, at: number, freq: number, dur: number, gain: number, wet = 0.6) {
  const { ctx } = b;
  const o = ctx.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(freq * 1.7, at);
  o.frequency.exponentialRampToValueAtTime(freq, at + 0.025);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g);
  route(b, g, wet, 0);
  o.start(at);
  o.stop(at + dur + 0.03);
}

/** A card landing flat on the table. `force` 0..1. */
function slap(b: Bus, at: number, force: number) {
  burst(b, at, { dur: 0.014, gain: 0.32 * force, freq: 5200, type: 'highpass', q: 0.5, wet: 0.4 });
  burst(b, at, { dur: vary(0.055 + 0.04 * force), gain: vary(0.6 * force), freq: vary(2300 - 700 * force), q: 0.7 });
  thump(b, at, vary(150 - 50 * force, 0.06), 0.06 + 0.1 * force, 0.18 + 0.5 * force);
}

function tap(b: Bus, at: number, gain: number) {
  burst(b, at, { dur: 0.018, gain, freq: vary(3000), q: 1.1, wet: 0.5 });
  thump(b, at, vary(190), 0.035, gain * 0.5, 0.3);
}

/** Two halves of the deck riffled together, the bridge and two taps to square it. About one second. */
function riffle(b: Bus, at: number) {
  const n = 44;
  const span = 0.56;
  let t = at;
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    // Slow at the start and end, fastest in the middle; louder in the middle too.
    const step = (span / n) * (1.35 - 0.7 * Math.sin(Math.PI * x));
    t += step * vary(1, 0.35);
    const g = 0.08 + 0.2 * Math.sin(Math.PI * Math.min(1, x * 1.15));
    burst(b, t, { dur: vary(0.012, 0.3), gain: g, freq: vary(3400, 0.3), q: 1.4, wet: 0.5, pan: (i % 2 ? 0.18 : -0.18) * vary(1, 0.5) });
  }
  // The flutter under the riffle.
  burst(b, at + 0.02, { dur: span, gain: 0.08, freq: 2600, to: 1800, q: 0.6, attack: 0.12, wet: 0.4 });
  // The bridge: cards cascading back into one stack.
  burst(b, t + 0.06, { dur: 0.2, gain: 0.15, freq: 3600, to: 1400, q: 0.7, attack: 0.04, wet: 0.5 });
  // Squaring the deck on the table.
  tap(b, t + 0.3, 0.26);
  tap(b, t + 0.41, 0.2);
}

/** A card flicked off the deck and sliding across the cloth. */
function flick(b: Bus, at: number) {
  burst(b, at, { dur: vary(0.1), gain: vary(0.24), freq: vary(4200), to: 1600, q: 1.1, attack: 0.02, wet: 0.35 });
  burst(b, at + 0.085, { dur: 0.03, gain: vary(0.2), freq: vary(2400), q: 0.9, wet: 0.4 });
  thump(b, at + 0.085, vary(170), 0.03, 0.05, 0.2);
}

export function play(name: SoundName, delay = 0) {
  const prefs = getPrefs();
  if (!prefs.sound) return;
  if (name === 'victory' && !prefs.victorySound) return;
  const b = getBus();
  if (!b) return;
  const t = b.ctx.currentTime + 0.005 + Math.max(0, delay);
  switch (name) {
    case 'slap':
      slap(b, t, vary(0.55, 0.15));
      break;
    case 'slam':
      // The last card is brought down hard: louder, deeper, and the table rattles.
      slap(b, t, 1);
      thump(b, t + 0.012, 92, 0.22, 0.55, 0.9);
      burst(b, t + 0.01, { dur: 0.12, gain: 0.12, freq: 900, q: 0.6, wet: 1 });
      break;
    case 'riffle':
      riffle(b, t);
      break;
    case 'deal':
      flick(b, t);
      break;
    case 'sweep':
      // Two cards gathered and slid to the side.
      burst(b, t, { dur: 0.2, gain: 0.17, freq: 2600, to: 1100, q: 0.7, attack: 0.05, wet: 0.4 });
      tap(b, t + 0.18, 0.12);
      break;
    case 'select':
      burst(b, t, { dur: 0.016, gain: 0.07, freq: 4800, type: 'highpass', q: 0.6, wet: 0.2 });
      break;
    case 'dry':
      // Cards laid down one after another.
      slap(b, t, 0.3);
      slap(b, t + 0.11, 0.25);
      break;
    case 'ogban':
      // Knuckles on the table.
      for (const dt of [0, 0.15]) {
        thump(b, t + dt, 105, 0.12, 0.7, 0.8);
        burst(b, t + dt, { dur: 0.025, gain: 0.35, freq: 1300, q: 0.9, wet: 0.6 });
      }
      break;
    case 'error':
      thump(b, t, 160, 0.05, 0.16, 0.3);
      break;
    case 'victory':
      // Optional (Settings): a short, warm chord.
      [523, 659, 784, 1047].forEach((f, i) => {
        const o = b.ctx.createOscillator();
        const g = b.ctx.createGain();
        o.type = 'triangle';
        o.frequency.value = f;
        const at = t + i * 0.1;
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(0.1, at + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
        o.connect(g);
        route(b, g, 0.8, 0);
        o.start(at);
        o.stop(at + 0.95);
      });
      break;
  }
}

export function vibrate(ms: number) {
  if (getPrefs().sound && typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate?.(ms);
}
