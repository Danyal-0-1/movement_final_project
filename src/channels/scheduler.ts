/**
 * S6/S7: fixed-rate output (brief §3.3 "Output timing"; step 2 brief §3 "Fixed-rate scheduler and replay").
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §8). The exported names and signatures below are fixed; the bodies arrive in M4.
 *
 * Nothing here reads a clock. The pipeline's "now" is the arrival time of the chunk in hand; a tick whose grid time
 * has passed is evaluated when the next chunk arrives. So a replay at any speed gives the same ticks (rule 0.7).
 *
 * The grid is shared: tick k of a rate is at t_k = floor(k · 10¹² / rate_mHz) nanoseconds on the arrival timeline,
 * counted from 0, with rate_mHz = round(rateHz · 1000). Two channels at the same rate tick together.
 *
 * Order of events (D-37). At a chunk with arrival time t, with t_prev the previous chunk's time:
 *   1. ticks with t_prev ≤ t_k < t, and t_k ≤ t_prev + output.fixed.maxGapS (later ones in a gap are skipped and
 *      counted, never published)      2. the script entries and controls due      3. the records of the chunk
 * A tick with t_k = t waits for the next chunk. So every pose a tick reads arrived at or before t_k.
 */
import { NotImplementedError, type Quat } from '../core/types.js';

/** The shared grid of one rate. */
export class TickGrid {
  constructor(readonly rateHz: number) {
    if (!(rateHz > 0) || !Number.isFinite(rateHz)) throw new RangeError('a tick rate must be a positive number');
  }

  /** The grid time of tick k (k ≥ 0), nanoseconds. */
  timeOf(_k: bigint): bigint {
    throw new NotImplementedError('fixed-rate output', 'M4, brief §3.3');
  }

  /** The index of the first tick at or after time t (ns): the smallest k with timeOf(k) ≥ t. */
  firstAtOrAfter(_t: bigint): bigint {
    throw new NotImplementedError('fixed-rate output', 'M4, brief §3.3');
  }

  /**
   * The grid times t_k with lo ≤ t_k < hi, ascending, at most `maxTicks` of them (a safety cap: the oldest are kept).
   * `skipped` is the number of grid times in [lo, hi) that were not returned, computed arithmetically, not by iteration.
   */
  between(_lo: bigint, _hi: bigint, _maxTicks: number): { ticks: bigint[]; skipped: bigint } {
    throw new NotImplementedError('fixed-rate output', 'M4, brief §3.3');
  }
}

export type PoseLookup =
  | { ok: true; q: Quat; tEstimateNs: bigint }
  /** No valid estimate. `held` is the newest buffered pose, when there is one, to hold. */
  | { ok: false; reason: 'empty' | 'before-first' | 'after-last'; held: Quat | null; heldNs: bigint | null };

/**
 * A bounded history of a channel's filtered poses, on the arrival timeline. The channel empties it whenever its
 * calibration, pod, filter or boot epoch changes, so every pair of entries can be interpolated.
 */
export class PoseBuffer {
  constructor(
    protected readonly horizonS: number,
    protected readonly maxSamples: number,
  ) {}

  /**
   * Adds a pose stamped `tPoseNs` (its sample time placed on the arrival timeline, §8) that arrived at `tArrivalNs`.
   * Pose stamps must not decrease; an equal stamp replaces the newest entry. Entries older than the horizon (relative
   * to the newest stamp), or beyond maxSamples, are dropped.
   */
  push(_tPoseNs: bigint, _q: Quat, _tArrivalNs: bigint): void {
    throw new NotImplementedError('fixed-rate output', 'M4, brief §3.3');
  }

  clear(): void {
    throw new NotImplementedError('fixed-rate output', 'M4, brief §3.3');
  }

  get size(): number {
    throw new NotImplementedError('fixed-rate output', 'M4, brief §3.3');
  }

  /**
   * The pose at `targetNs` by shortest-arc slerp between the two buffered poses whose stamps bracket it. Only poses
   * with tArrivalNs ≤ `arrivedByNs` are used: both endpoints must have arrived by the evaluation tick. An exact stamp
   * returns that pose.
   */
  at(_targetNs: bigint, _arrivedByNs: bigint): PoseLookup {
    throw new NotImplementedError('fixed-rate output', 'M4, brief §3.3');
  }
}
