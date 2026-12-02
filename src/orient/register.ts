/**
 * S5: heading registration (brief §3.4, item 3; step 2 brief §2 "Box registration").
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §3). The exported names and signatures below are fixed.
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
import { AXIS_Y, conj, mul, twist } from '../core/quat.js';
import type { Quat } from '../core/types.js';

export interface HeadingCorrection {
  /** K: a unit quaternion that turns about +Y only (x = z = 0, w ≥ 0). */
  k: Quat;
  /** The heading difference that K removes, radians about +Y, in (−π, π]: a half turn is +π. */
  headingRad: number;
  /**
   * The swing angle of r = q_box,ref ⊗ q_box,i⁻¹ about +Y, φ = 2·atan2(√(r_x²+r_z²), √(r_w²+r_y²)), radians, 0..π:
   * the angle between R(q_box,ref)ᵀ·ŷ and R(q_box,i)ᵀ·ŷ. Pods in a common orientation give φ ≈ 0; the twist's error
   * grows as 1/cos(φ/2) and is undefined at π.
   */
  tiltRad: number;
}

/**
 * The twist of q about +Y, in one canonical form: x = z = 0 exactly, w ≥ 0, and y > 0 where w = 0; identity where
 * the twist is undefined (q a half turn about a horizontal axis). `headingRad` is its angle about +Y, in (−π, π].
 * q and −q give the same result. The product of two turns about +Y is again one, so this also tidies K_ref ⊗ K.
 */
export function twistAboutUp(q: Quat): { k: Quat; headingRad: number } {
  const t = twist(q, AXIS_Y);
  // q and −q are the same turn: keep w ≥ 0, and at w = 0 keep y > 0. Written 0 ± y, so that y is never −0.
  const flip = t.w < 0 || (t.w === 0 && t.y < 0);
  const y = flip ? 0 - t.y : 0 + t.y;
  const w = Math.abs(t.w);
  // w ≥ 0 puts the angle in [−π, π]. It rounds to −π when y < 0 and w is too small to count (a half turn given as
  // cos(π/2) ≈ 6e−17 instead of 0); that is the half turn, reported as +π.
  const angle = 2 * Math.atan2(y, w);
  return { k: { x: 0, y, z: 0, w }, headingRad: angle <= -Math.PI ? Math.PI : angle };
}

/** K for one pod from the two box representatives (unit quaternions, app frame). */
export function headingCorrection(qBoxRef: Quat, qBoxPod: Quat): HeadingCorrection {
  const r = mul(qBoxRef, conj(qBoxPod));
  const { k, headingRad } = twistAboutUp(r);
  // r = swing ⊗ twist with the swing about a horizontal axis: |(r_x, r_z)| = sin(φ/2) and |(r_w, r_y)| = cos(φ/2).
  return { k, headingRad, tiltRad: 2 * Math.atan2(Math.hypot(r.x, r.z), Math.hypot(r.w, r.y)) };
}

/**
 * Whether a heading relates the two box representatives at all. False when r = q_box,ref ⊗ q_box,i⁻¹ is a half turn
 * about a level axis (their ups are opposite, φ = π): its twist about +Y is undefined, and headingCorrection gives
 * identity for it, which is no correction. The bound is twist()'s own in src/core/quat.ts, where it falls back to
 * identity: |(r_y, r_w)| = cos(φ/2) below 1e−12, so φ within about 2e−12 rad of π. A test pins the two together.
 */
export function headingDefined(qBoxRef: Quat, qBoxPod: Quat): boolean {
  const r = mul(qBoxRef, conj(qBoxPod));
  return Math.hypot(r.y, r.w) >= 1e-12;
}
