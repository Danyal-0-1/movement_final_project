/**
 * S5: zero (brief §3.4, item 2; step 2 brief §2 "Zero and output mode").
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §3). The exported names and signatures below are fixed.
 *
 * A zero is a reference orientation q_zero in the registered frame. The delta since it, in the world frame, is
 *
 *     D = q_reg ⊗ q_zero⁻¹          so that     D ⊗ q_rest
 *
 * is the orientation of an object that rested at q_rest when the zero was taken: the object turns exactly as the pod
 * turns. The reference is stored in the mapped frame (before registration), so a later registration re-expresses it
 * instead of making it invalid (D-26): q_zero = K ⊗ q_zero,app.
 */
import { conj, mul, normalize } from '../core/quat.js';
import type { Quat } from '../core/types.js';

/**
 * D = q ⊗ q_zero⁻¹ for unit quaternions. The world-frame rotation that takes q_zero to q: a pod that turned by M in
 * the world frame (q = M ⊗ q_zero) gives D = M. Normalised against rounding; the sign follows the inputs.
 */
export function deltaFrom(q: Quat, qZero: Quat): Quat {
  return normalize(mul(q, conj(qZero)));
}
