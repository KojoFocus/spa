import { getPrefs } from './prefs';

/**
 * Card-table sounds. A played card and a dealt card are real recordings (Kenney's Casino Audio, CC0, in
 * public/sounds), a few short takes picked at random and varied slightly so repeats never sound identical. The riffle,
 * the sweep of a trick and the knocks are made on the fly with Web Audio: filtered noise shaped like the real thing,
 * a little table resonance and a short room. Until the recordings have loaded (or if they cannot), the made sounds
 * stand in for them. Everything respects the sound preference.
 */
export type SoundName = 'slap' | 'slam' | 'lay' | 'riffle' | 'deal' | 'sweep' | 'select' | 'dry' | 'ogban' | 'error' | 'victory';

interface Bus {
  ctx: AudioContext;
  out: GainNode;
  room: GainNode;
  noise: AudioBuffer;
  /** A single-sample click, to ring the table's modes. */
  click: AudioBuffer;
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
    preloadSounds();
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
    const click = ctx.createBuffer(1, 2, ctx.sampleRate);
    click.getChannelData(0)[0] = 1;
    bus = { ctx, out, room, noise, click };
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

// ------------------------------------------------------------------ recordings

const SAMPLE_FILES = {
  /** A card laid on a table. */
  place: ['card-place-1', 'card-place-2', 'card-place-3', 'card-place-4'],
  /** A card sliding off the deck. */
  slide: ['card-slide-1', 'card-slide-2', 'card-slide-3'],
} as const;
type SampleSet = keyof typeof SAMPLE_FILES;
/** Each take starts this long before its hit, so the hit can land on the beat. */
const SAMPLE_LEAD = 0.012;
const samples: Partial<Record<SampleSet, AudioBuffer[]>> = {};
const lastTake: Partial<Record<SampleSet, number>> = {};
let preloading = false;

/** Fetches and decodes the recordings once. Safe to call early: decoding needs no user gesture. */
export function preloadSounds() {
  if (preloading || typeof window === 'undefined' || typeof fetch === 'undefined' || typeof OfflineAudioContext === 'undefined') return;
  preloading = true;
  const decoder = new OfflineAudioContext(1, 1, 44100);
  for (const [set, files] of Object.entries(SAMPLE_FILES) as [SampleSet, readonly string[]][]) {
    Promise.all(
      files.map((f) =>
        fetch(`/sounds/${f}.wav`)
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
          .then((a) => decoder.decodeAudioData(a)),
      ),
    )
      .then((bufs) => {
        samples[set] = bufs;
      })
      .catch(() => undefined); // the made sounds stay in use
  }
}

/** Plays one take of a recording, its hit at `at`. Returns false when the recordings are not ready. */
function take(b: Bus, at: number, set: SampleSet, gain: number, o: { rate?: number; pan?: number } = {}): boolean {
  const bufs = samples[set];
  if (!bufs?.length) return false;
  let i = Math.floor(Math.random() * bufs.length);
  if (bufs.length > 1 && i === lastTake[set]) i = (i + 1) % bufs.length;
  lastTake[set] = i;
  const { ctx } = b;
  const src = ctx.createBufferSource();
  src.buffer = bufs[i];
  const rate = vary(o.rate ?? 1, 0.04);
  src.playbackRate.value = rate;
  // Below the card's sound there is only handling rumble.
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 90;
  const g = ctx.createGain();
  g.gain.value = vary(gain, 0.1);
  src.connect(hp).connect(g);
  // The recordings carry their own room: only a touch of ours.
  route(b, g, 0.06, o.pan ?? 0);
  src.start(Math.max(ctx.currentTime, at - SAMPLE_LEAD / rate));
  return true;
}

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

interface HitOpts {
  gain: number;
  /** Decay time constant in seconds: the sound falls to about 2% after 4 × tau. */
  tau: number;
  /** Filters, applied in turn. */
  hp?: number;
  lp?: number;
  bp?: number;
  q?: number;
  wet?: number;
  pan?: number;
}

/** An impact: a burst of noise that starts at once and dies away exponentially, the way struck things do. */
function hit(b: Bus, at: number, o: HitOpts): AudioNode {
  const { ctx } = b;
  const src = ctx.createBufferSource();
  src.buffer = b.noise;
  let node: AudioNode = src;
  const filter = (type: BiquadFilterType, freq: number, q: number) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    node = node.connect(f);
  };
  if (o.hp) filter('highpass', o.hp, 0.7);
  if (o.bp) filter('bandpass', o.bp, o.q ?? 0.8);
  if (o.lp) filter('lowpass', o.lp, 0.7);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(o.gain, at + 0.0006);
  g.gain.setTargetAtTime(0, at + 0.0006, o.tau);
  node.connect(g);
  route(b, g, o.wet ?? 0.3, o.pan ?? 0);
  src.start(at, Math.random() * 0.8, o.tau * 7 + 0.01);
  return g;
}

/**
 * Wood answering a blow: a click rings a few of the table's modes, each dying away within tens of milliseconds.
 * Low modes sound like a heavy hand; higher ones like a card. `gain` is the loudest mode's peak.
 */
function knock(b: Bus, at: number, gain: number, modes: readonly (readonly [freq: number, q: number, level: number])[], wet = 0.35) {
  const { ctx } = b;
  const src = ctx.createBufferSource();
  src.buffer = b.click;
  for (const [freq, q, level] of modes) {
    const fr = vary(freq, 0.06);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = fr;
    f.Q.value = q;
    const g = ctx.createGain();
    // A click rings a band-pass at about (2π f / Q) / sampleRate: scale so `level` is the ring's peak.
    g.gain.value = (gain * level * q * ctx.sampleRate) / (2 * Math.PI * fr);
    src.connect(f).connect(g);
    route(b, g, wet, 0);
  }
  src.start(at);
}

/** A tabletop under a card: light and quick. */
const TABLE: readonly (readonly [number, number, number])[] = [
  [230, 9, 1],
  [520, 12, 0.75],
  [1150, 14, 0.45],
];
/** A tabletop under a fist or a hard slam: lower and fuller. */
const TABLE_DEEP: readonly (readonly [number, number, number])[] = [
  [125, 7, 1],
  [290, 10, 0.8],
  [640, 13, 0.5],
];

/**
 * A card brought down flat on a table, the way Spar is played: the crack of the card's face on the wood, its far
 * edge settling a moment later, the air it pushes out and the table's short knock. `force` 0..1.
 */
function slap(b: Bus, at: number, force: number) {
  const f = force;
  // The air in front of the card, just before it lands.
  const pre = Math.max(b.ctx.currentTime + 0.002, at - 0.045);
  if (at - pre > 0.02) burst(b, pre, { dur: at - pre, gain: 0.02 + 0.03 * f, freq: 1500, to: 3500, q: 0.7, attack: at - pre - 0.004, wet: 0.1 });
  // The crack: very short.
  hit(b, at, { gain: vary(0.18 + 0.18 * f), tau: 0.0012, hp: 1500, lp: 6500, wet: 0.15 });
  // The face of the card meeting the wood: a flat, papery smack.
  hit(b, at, { gain: vary(0.5 + 0.5 * f), tau: 0.005 + 0.004 * f, hp: 300, bp: vary(1300 - 250 * f), q: 0.7, lp: 4500, wet: 0.3 });
  // The far edge settles a few milliseconds later.
  hit(b, at + vary(0.008, 0.35), { gain: vary(0.12 + 0.1 * f, 0.25), tau: 0.0018, hp: 900, bp: vary(2200), q: 0.9, lp: 6000, wet: 0.2 });
  // Air squeezed out from under the card.
  hit(b, at + 0.002, { gain: 0.12 + 0.14 * f, tau: 0.01, lp: 600, wet: 0.2 });
  // The table.
  knock(b, at, 0.05 + 0.1 * f, TABLE);
}

/** The deck or a card tapped lightly on the table. */
function tap(b: Bus, at: number, gain: number) {
  hit(b, at, { gain: gain * 1.4, tau: 0.003, hp: 500, bp: vary(2000), q: 0.7, lp: 5000, wet: 0.35 });
  knock(b, at, gain * 0.35, TABLE, 0.25);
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
  hit(b, at + 0.085, { gain: vary(0.22), tau: 0.004, hp: 600, bp: vary(2400), q: 0.8, wet: 0.3 });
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
      if (!take(b, t, 'place', 0.5)) slap(b, t, vary(0.55, 0.15));
      break;
    case 'slam':
      // The last card is brought down hard, the hand hitting the table with it.
      if (take(b, t, 'place', 0.85, { rate: 0.93 })) break;
      slap(b, t, 1);
      hit(b, t + 0.004, { gain: 0.3, tau: 0.012, hp: 120, bp: 650, q: 0.5, lp: 3000, wet: 0.4 });
      knock(b, t + 0.004, 0.22, TABLE_DEEP, 0.5);
      break;
    case 'lay':
      // A card put down gently, as when showing what was played.
      if (!take(b, t, 'place', 0.3, { rate: 1.03 })) slap(b, t, 0.22);
      break;
    case 'riffle':
      riffle(b, t);
      break;
    case 'deal':
      if (!take(b, t, 'slide', 0.32, { pan: vary(0.1, 1) })) flick(b, t);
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
      if (take(b, t, 'place', 0.45)) take(b, t + 0.12, 'place', 0.38);
      else {
        slap(b, t, 0.3);
        slap(b, t + 0.11, 0.25);
      }
      break;
    case 'ogban':
      // Knuckles on the table.
      for (const dt of [0, 0.16]) {
        hit(b, t + dt, { gain: 0.25, tau: 0.004, hp: 300, bp: 1100, q: 0.7, lp: 4000, wet: 0.35 });
        knock(b, t + dt, 0.3, TABLE_DEEP, 0.5);
      }
      break;
    case 'error':
      knock(b, t, 0.08, TABLE, 0.2);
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
