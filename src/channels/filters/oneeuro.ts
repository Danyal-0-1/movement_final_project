/**
 * S6: the One-Euro filter on rotations (Casiez et al. 2012). Interface only in session 1.
 *
 * TODO(M4, brief §3.5): angular speed from the log map of q ⊗ q̂⁻¹ divided by Δt, smoothed with d_cutoff;
 * cutoff f_c = f_min + β·speed; α = 1 / (1 + 1/(2π f_c Δt)). Defaults f_min = 1.0 Hz, β = 0.02, d_cutoff = 1.0 Hz
 * (config filters.oneeuro). With `hold-guard` on, held frames are ignored when estimating speed.
 */
import { type Filter, NotImplementedError } from '../../core/types.js';

export function createOneEuroFilter(_params: { fMinHz: number; beta: number; dCutoffHz: number }): Filter {
  throw new NotImplementedError('the One-Euro filter', 'M4, brief §3.5');
}
