/**
 * S6: the `slerp` filter. Signature fixed by docs/STEP2_INTERFACES.md §4; the body arrives in M4.
 *
 * TODO(M4, brief §3.5): exponential smoothing on rotations, q̂ ← slerp(q̂, q, α) with α = 1 − exp(−Δt/τ).
 * Default τ = 0.05 s (config filters.slerp.tauS). Take the shortest arc (`slerp` in src/core/quat.ts does).
 * Checks of brief §6: identity in gives identity out; a constant rotation gives itself; no jump when the input's
 * sign flips; the same result at 30, 32 and 60 Hz for the same τ; the step response matches τ.
 */
import { type Filter, NotImplementedError } from '../../core/types.js';

export interface SlerpParams {
  /** The time constant τ, seconds. */
  tauS: number;
}

/** `dt`: the allowed range of Δt (config filters.dt). Below minS the input is held; above maxS the filter starts again. */
export function createSlerpFilter(_params: SlerpParams, _dt: { minS: number; maxS: number }): Filter {
  throw new NotImplementedError('the slerp filter', 'M4, brief §3.5');
}
