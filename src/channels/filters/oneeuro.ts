/**
 * S6: the One-Euro filter on rotations (Casiez et al. 2012). Signature fixed by docs/STEP2_INTERFACES.md §4; the
 * body arrives in M4.
 *
 * TODO(M4, step 2 brief §3): a rotation-space adaptation. Speed in rad/s from the shortest log of the change between
 * consecutive fresh input rotations divided by Δt; that speed low-passed at dCutoffHz; cutoff
 * f_c = minCutoffHz + beta · speed; α = 1 / (1 + 1/(2π f_c Δt)); then q̂ ← slerp(q̂, q, α).
 * Defaults minCutoffHz = 1.0 Hz, beta = 0.02, dCutoffHz = 1.0 Hz (config filters.oneeuro).
 */
import { type Filter, NotImplementedError } from '../../core/types.js';

export interface OneEuroParams {
  /** The cutoff at rest, Hz. The brief's f_min / min_cutoff_hz. */
  minCutoffHz: number;
  /** How fast the cutoff rises with angular speed: Hz per (rad/s). */
  beta: number;
  /** The cutoff of the low-pass on the speed, Hz. */
  dCutoffHz: number;
}

/** `dt`: the allowed range of Δt (config filters.dt). Below minS the input is held; above maxS the filter starts again. */
export function createOneEuroFilter(_params: OneEuroParams, _dt: { minS: number; maxS: number }): Filter {
  throw new NotImplementedError('the One-Euro filter', 'M4, brief §3.5');
}
