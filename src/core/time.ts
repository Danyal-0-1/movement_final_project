/**
 * S0: clocks and time units.
 *
 * Only sources read a clock. They stamp each chunk, and every later stage takes its time from the chunk.
 * That is what makes a replay reproduce a live run exactly (rule 0.7).
 */

export interface Clock {
  /** Monotonic time in nanoseconds. Never goes backwards; has no meaning between runs. */
  nowNs(): bigint;
  /** Wall-clock time in milliseconds since the Unix epoch. */
  wallMs(): number;
}

export const systemClock: Clock = {
  nowNs: () => process.hrtime.bigint(),
  wallMs: () => Date.now(),
};

/** A clock that moves only when told to. For tests. */
export class ManualClock implements Clock {
  constructor(
    private ns = 0n,
    private wall = 0,
  ) {}
  nowNs(): bigint {
    return this.ns;
  }
  wallMs(): number {
    return this.wall;
  }
  advanceMs(ms: number): void {
    this.ns += msToNs(ms);
    this.wall += ms;
  }
}

export const NS_PER_MS = 1_000_000n;
export const NS_PER_S = 1_000_000_000n;

export function msToNs(ms: number): bigint {
  return BigInt(Math.round(ms * 1e6));
}

export function nsToMs(ns: bigint): number {
  return Number(ns) / 1e6;
}

export function nsToS(ns: bigint): number {
  return Number(ns) / 1e9;
}
