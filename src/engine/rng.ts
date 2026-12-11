/**
 * Deterministic PRNG (mulberry32). Its whole state is one uint32 kept in the match state, so a
 * match can be persisted, resumed and replayed exactly. The engine never uses Math.random.
 */
export interface RngHolder {
  rng: number;
}

export function nextFloat(h: RngHolder): number {
  let t = (h.rng = (h.rng + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function nextInt(h: RngHolder, maxExclusive: number): number {
  return Math.floor(nextFloat(h) * maxExclusive);
}

/** Fisher–Yates shuffle in place. */
export function shuffleInPlace<T>(h: RngHolder, arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = nextInt(h, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Normalise any number or string into a uint32 seed. */
export function toSeed(input: number | string): number {
  if (typeof input === 'number') return input >>> 0;
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
