/**
 * S0: quaternion mathematics. This module owns the conventions of brief §4; test/core/quat.test.ts pins them.
 *
 * - Hamilton quaternions, stored and sent as (x, y, z, w).
 * - `mul(a, b)` is a ⊗ b: it applies b first, then a.
 * - The inverse of a unit quaternion is its conjugate.
 * - q and −q are the same rotation. Anything that blends two quaternions takes the shortest arc.
 * - `log` gives a rotation vector θ·u (radians); `exp` is its inverse.
 */
import type { Quat, Vec3 } from './types.js';

export const IDENTITY: Quat = Object.freeze({ x: 0, y: 0, z: 0, w: 1 });
export const AXIS_X: Vec3 = [1, 0, 0];
export const AXIS_Y: Vec3 = [0, 1, 0];
export const AXIS_Z: Vec3 = [0, 0, 1];

export const DEG = Math.PI / 180;

export function quat(x: number, y: number, z: number, w: number): Quat {
  return { x, y, z, w };
}

export function norm(q: Quat): number {
  return Math.hypot(q.x, q.y, q.z, q.w);
}

/** A unit quaternion, or null when the input is zero or not finite. */
export function tryNormalize(q: Quat, minNorm = 1e-6): Quat | null {
  const n = norm(q);
  if (!Number.isFinite(n) || n < minNorm) return null;
  return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
}

export function normalize(q: Quat): Quat {
  const r = tryNormalize(q);
  if (!r) throw new RangeError('cannot normalise a zero or non-finite quaternion');
  return r;
}

export function conj(q: Quat): Quat {
  return { x: 0 - q.x, y: 0 - q.y, z: 0 - q.z, w: q.w };
}

export function neg(q: Quat): Quat {
  return { x: 0 - q.x, y: 0 - q.y, z: 0 - q.z, w: 0 - q.w };
}

export function dot(a: Quat, b: Quat): number {
  return a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
}

/** a ⊗ b (Hamilton). Applies b first, then a. */
export function mul(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

/** Rotates the vector v by the unit quaternion q: q ⊗ v ⊗ q⁻¹. */
export function rotate(q: Quat, v: Vec3): Vec3 {
  const tx = 2 * (q.y * v[2] - q.z * v[1]);
  const ty = 2 * (q.z * v[0] - q.x * v[2]);
  const tz = 2 * (q.x * v[1] - q.y * v[0]);
  return [
    v[0] + q.w * tx + (q.y * tz - q.z * ty),
    v[1] + q.w * ty + (q.z * tx - q.x * tz),
    v[2] + q.w * tz + (q.x * ty - q.y * tx),
  ];
}

/** q or −q, whichever is nearer to `ref`. */
export function shortestArc(q: Quat, ref: Quat): Quat {
  return dot(q, ref) < 0 ? neg(q) : q;
}

/** The rotation angle of q in radians, 0..π. The same for q and −q. */
export function angleOf(q: Quat): number {
  return 2 * Math.atan2(Math.hypot(q.x, q.y, q.z), Math.abs(q.w));
}

/** The angle of the rotation that takes b to a, in radians, 0..π. */
export function angleBetween(a: Quat, b: Quat): number {
  return angleOf(mul(a, conj(b)));
}

/** Spherical interpolation from a (t = 0) to b (t = 1) along the shortest arc. */
export function slerp(a: Quat, b: Quat, t: number): Quat {
  const bb = shortestArc(b, a);
  const d = Math.min(1, dot(a, bb));
  if (d > 0.9995) {
    // Nearly the same rotation: a straight blend, renormalised, is exact enough and avoids 0/0.
    return normalize({
      x: a.x + t * (bb.x - a.x),
      y: a.y + t * (bb.y - a.y),
      z: a.z + t * (bb.z - a.z),
      w: a.w + t * (bb.w - a.w),
    });
  }
  const theta = Math.acos(d);
  const s = Math.sin(theta);
  const ka = Math.sin((1 - t) * theta) / s;
  const kb = Math.sin(t * theta) / s;
  return {
    x: ka * a.x + kb * bb.x,
    y: ka * a.y + kb * bb.y,
    z: ka * a.z + kb * bb.z,
    w: ka * a.w + kb * bb.w,
  };
}

/** The log map: the rotation vector θ·u of a unit quaternion, with θ in 0..π (shortest arc). */
export function log(q: Quat): Vec3 {
  let { x, y, z, w } = q;
  if (w < 0) {
    x = -x;
    y = -y;
    z = -z;
    w = -w;
  }
  const s = Math.hypot(x, y, z);
  // θ/s with θ = 2·atan2(s, w). Near s = 0 use the series 2/w · (1 − s²/(3w²)).
  const k = s < 1e-8 ? (2 / w) * (1 - (s * s) / (3 * w * w)) : (2 * Math.atan2(s, w)) / s;
  return [x * k, y * k, z * k];
}

/** The exp map: the unit quaternion of a rotation vector θ·u. */
export function exp(v: Vec3): Quat {
  const theta = Math.hypot(v[0], v[1], v[2]);
  const half = theta / 2;
  // sin(θ/2)/θ. Near θ = 0 use the series 1/2 − θ²/48.
  const k = theta < 1e-8 ? 0.5 - (theta * theta) / 48 : Math.sin(half) / theta;
  return { x: v[0] * k, y: v[1] * k, z: v[2] * k, w: Math.cos(half) };
}

/** A rotation of `angle` radians about `axis` (need not be unit length). */
export function fromAxisAngle(axis: Vec3, angle: number): Quat {
  const n = Math.hypot(axis[0], axis[1], axis[2]);
  if (!(n > 0)) throw new RangeError('axis must not be zero');
  const k = angle / n;
  return exp([axis[0] * k, axis[1] * k, axis[2] * k]);
}

/** q^k: the same axis, k times the angle. */
export function pow(q: Quat, k: number): Quat {
  const v = log(q);
  return exp([v[0] * k, v[1] * k, v[2] * k]);
}

/**
 * The twist of q about the unit axis u: the part of the rotation that turns about u.
 * It is (w, (v·u)u), normalised. When q is a half turn about an axis at right angles to u, the twist is undefined
 * and identity is returned.
 */
export function twist(q: Quat, u: Vec3): Quat {
  const p = q.x * u[0] + q.y * u[1] + q.z * u[2];
  const n = Math.hypot(p, q.w);
  if (n < 1e-12) return { ...IDENTITY };
  return { x: (u[0] * p) / n, y: (u[1] * p) / n, z: (u[2] * p) / n, w: q.w / n };
}

/** q = swing ⊗ twist: first the twist about u, then a swing whose axis is at right angles to u. */
export function swingTwist(q: Quat, u: Vec3): { swing: Quat; twist: Quat } {
  const t = twist(q, u);
  return { swing: mul(q, conj(t)), twist: t };
}

/** The twist angle of q about the unit axis u, in radians, −π..π. */
export function twistAngle(q: Quat, u: Vec3): number {
  let p = q.x * u[0] + q.y * u[1] + q.z * u[2];
  let w = q.w;
  if (w < 0) {
    p = -p;
    w = -w;
  }
  return 2 * Math.atan2(p, w);
}
