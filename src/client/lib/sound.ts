import { getPrefs } from './prefs';

/** Small synthesised sound set: no audio assets to download, and it respects the sound preference. */
type SoundName = 'place' | 'flip' | 'trick' | 'deal' | 'select' | 'dry' | 'ogban' | 'win' | 'lose' | 'victory' | 'error';

let ctx: AudioContext | null = null;
function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function noise(a: AudioContext, at: number, dur: number, freq: number, gain: number) {
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
  const src = a.createBufferSource();
  src.buffer = buf;
  const filter = a.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = 0.9;
  const g = a.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(a.destination);
  src.start(at);
}

function tone(a: AudioContext, at: number, freq: number, dur: number, gain: number, type: OscillatorType = 'sine') {
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(a.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

export function play(name: SoundName) {
  const prefs = getPrefs();
  if (!prefs.sound) return;
  if (name === 'victory' && !prefs.victorySound) return;
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.005;
  switch (name) {
    case 'place':
      noise(a, t, 0.07, 2400, 0.35);
      noise(a, t + 0.01, 0.05, 700, 0.25);
      break;
    case 'flip':
      noise(a, t, 0.05, 3800, 0.18);
      break;
    case 'deal':
      for (let i = 0; i < 4; i++) noise(a, t + i * 0.07, 0.05, 3000, 0.16);
      break;
    case 'select':
      tone(a, t, 880, 0.06, 0.035, 'triangle');
      break;
    case 'trick':
      noise(a, t, 0.12, 1500, 0.18);
      break;
    case 'dry':
      tone(a, t, 523, 0.18, 0.05, 'triangle');
      tone(a, t + 0.09, 784, 0.24, 0.05, 'triangle');
      break;
    case 'ogban':
      tone(a, t, 330, 0.22, 0.07, 'square');
      tone(a, t + 0.12, 247, 0.3, 0.06, 'square');
      break;
    case 'win':
      [659, 784, 988].forEach((f, i) => tone(a, t + i * 0.08, f, 0.28, 0.05, 'triangle'));
      break;
    case 'lose':
      [392, 330].forEach((f, i) => tone(a, t + i * 0.12, f, 0.3, 0.04, 'sine'));
      break;
    case 'error':
      tone(a, t, 200, 0.12, 0.04, 'sine');
      break;
    case 'victory':
      [523, 659, 784, 1047, 1319].forEach((f, i) => {
        tone(a, t + i * 0.12, f, 0.5, 0.06, 'triangle');
        tone(a, t + i * 0.12, f * 2, 0.35, 0.015, 'sine');
      });
      break;
  }
}

export function vibrate(ms: number) {
  if (getPrefs().sound && typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate?.(ms);
}
