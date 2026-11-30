/**
 * S5: heading registration (brief §3.4, item 3; step 2 brief §2 "Box registration").
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §3). The exported names and signatures below are fixed; the bodies arrive in M3.
 *
 * At a "box" moment all chosen pods lie in a common orientation. Each pod fixed its own heading when it booted, so
 * their quaternions differ by a turn about up. With q_box,i the representative rotation of pod i in the still window,
 *
 *     K_i = twist_+Y( q_box,ref ⊗ q_box,i⁻¹ )          and then          q_reg,i = K_i ⊗ q_app,i
 *
 * The reference pod gets identity. K_i is a turn about +Y (up in the app frame), so it changes a pod's heading and
 * leaves its tilt as measured: R(q_reg,i)ᵀ·up = R(q_app,i)ᵀ·up.
 *
 * When the reference is itself registered with K_ref, the correction is K_i = K_ref ⊗ twist_+Y(q_box,ref ⊗ q_box,i⁻¹)
 * (Calibration does this; twist_+Y(K ⊗ X) = K ⊗ twist_+Y(X) for K about +Y), so a subset joins the existing frame.
 */
import { NotImplementedError, type Quat } from '../core/types.js';

export interface HeadingCorrection {
  /** K: a unit quaternion that turns about +Y only (x = z = 0, w ≥ 0). */
  k: Quat;
  /** The heading difference that K removes, radians, −π..π about +Y. */
  headingRad: number;
  /**
   * The swing angle of r = q_box,ref ⊗ q_box,i⁻¹ about +Y, φ = 2·atan2(√(r_x²+r_z²), √(r_w²+r_y²)), radians, 0..π:
   * the angle between R(q_box,ref)ᵀ·ŷ and R(q_box,i)ᵀ·ŷ. Pods in a common orientation give φ ≈ 0; the twist's error
   * grows as 1/cos(φ/2) and is undefined at π.
   */
  tiltRad: number;
}

/** K for one pod from the two box representatives (unit quaternions, app frame). */
export function headingCorrection(_qBoxRef: Quat, _qBoxPod: Quat): HeadingCorrection {
  throw new NotImplementedError('heading registration', 'M3, brief §3.4');
}
