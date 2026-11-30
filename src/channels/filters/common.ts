/**
 * S6: what every filter does with an input before it touches its state (docs/STEP2_INTERFACES.md §4, D-32).
 *
 * One rule for all filters, decided here so that `slerp`, `oneeuro` and `kalman` agree:
 *
 *   no state                          → init     take the input as the estimate
 *   held frame (fresh: false)         → hold     no measurement update, no new velocity estimate
 *   no interval (dtS: null)           → reinit   drop the state, take the input as the estimate
 *   dtS > maxS (or +∞)                → reinit   a gap too long to bridge
 *   dtS NaN, or dtS < minS            → hold     too short to differentiate over (e.g. two packets in one chunk)
 *   otherwise                         → update
 *
 * The decision is made before any derivative or covariance update, so no filter divides by a bad Δt.
 */
import type { FilterInput } from '../../core/types.js';

export type DtDecision = 'init' | 'hold' | 'reinit' | 'update';

export interface DtRange {
  /** Below this, seconds, a fresh input is held. */
  minS: number;
  /** Above this, seconds, the filter starts again from the input. */
  maxS: number;
}

export function decideStep(input: FilterInput, hasState: boolean, range: DtRange): DtDecision {
  if (!hasState) return 'init';
  if (!input.fresh) return 'hold';
  const dt = input.dtS;
  if (dt === null) return 'reinit';
  if (dt > range.maxS) return 'reinit';
  if (Number.isNaN(dt) || dt < range.minS) return 'hold';
  return 'update';
}
