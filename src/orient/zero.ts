/**
 * S5: zero (brief §3.4, item 2). Interface only in session 1.
 *
 * TODO(M3, brief §3.4): capture the pod's orientation now as its reference q_ref, and output the world delta
 * D = q ⊗ q_ref⁻¹: the rotation since the zero, expressed in the world frame. Applied to an object's rest
 * orientation, the object turns exactly as the pod turns. The reference should be a quaternion average over a
 * still window (brief §3.7), not a single sample.
 */
import { NotImplementedError, type Quat } from '../core/types.js';

export interface Zero {
  /** Captures `q` (app frame, unit) as the reference. */
  capture(q: Quat): void;
  /** D = q ⊗ q_ref⁻¹, or null when no reference has been captured. */
  delta(q: Quat): Quat | null;
  clear(): void;
}

export function createZero(): Zero {
  throw new NotImplementedError('zero', 'M3, brief §3.4');
}
