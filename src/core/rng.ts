/** S0: a small seeded random generator, so that the simulator gives the same bytes for the same seed. */

export interface Rng {
  /** Uniform in [0, 1). */
  next(): number;
  /** Standard normal. */
  gauss(): number;
}

/** mulberry32: 32 bits of state, good enough for a test fixture. */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = (): number => {
    // Box–Muller. 1 − next() is in (0, 1], so the logarithm is finite.
    const u = 1 - next();
    const v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return { next, gauss };
}

/** An independent stream for one part of the simulation, so that changing one pod does not change the others. */
export function subSeed(seed: number, stream: number): number {
  return (Math.imul(seed | 0, 0x9e3779b1) + Math.imul((stream + 1) | 0, 0x85ebca6b)) >>> 0;
}
