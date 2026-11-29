/**
 * S5: from the pods' frame to the app frame (brief §2.7).
 *
 * A pod's world is right-handed with +Z up. Max/Jitter and three.js are right-handed with +Y up. The same rule
 * converts every pod quaternion:
 *
 *     (x, y, z, w)_pod  →  (y, z, x, w)_app
 *
 * That is a proper rotation which takes pod +Z (up) to app +Y (up). A change of basis is a conjugation by that
 * rotation, and for a rotation matrix M it reduces to: the vector part becomes M·v, and w stays.
 *
 * Session 1 builds the map only. Zero (zero.ts) and heading registration (register.ts) arrive in M3.
 */
import type { Config, PodOrientConfig } from '../core/config.js';
import { conj, tryNormalize } from '../core/quat.js';
import type { Oriented, PhoneRec, PodSample, Quat, Vec3 } from '../core/types.js';
import { podIdByName } from '../protocol/constants.js';

export type Mat3 = [Vec3, Vec3, Vec3];

/** (x, y, z)_pod → (y, z, x)_app. */
export const POD_TO_APP: Mat3 = [
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 0],
];

export function det3(m: number[][]): number {
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

/** Accepts only a proper rotation: orthonormal rows, determinant +1. A mirror (determinant −1) is rejected. */
export function checkMap(m: unknown, where: string): Mat3 {
  const ok =
    Array.isArray(m) &&
    m.length === 3 &&
    m.every((row) => Array.isArray(row) && row.length === 3 && row.every((v) => typeof v === 'number' && Number.isFinite(v)));
  if (!ok) throw new Error(`${where}: a frame map is three rows of three numbers`);
  const a = m as number[][];
  for (let i = 0; i < 3; i++) {
    for (let j = i; j < 3; j++) {
      const d = a[i][0] * a[j][0] + a[i][1] * a[j][1] + a[i][2] * a[j][2];
      if (Math.abs(d - (i === j ? 1 : 0)) > 1e-6) throw new Error(`${where}: the rows of a frame map must be orthonormal`);
    }
  }
  const det = det3(a);
  if (Math.abs(det - 1) > 1e-6) {
    throw new Error(`${where}: a frame map must have determinant +1, got ${det.toFixed(3)} (a mirror is not a rotation)`);
  }
  return a as Mat3;
}

/** The quaternion q seen in the frame that M maps to: the vector part becomes M·v, w stays. */
export function applyMap(m: Mat3, q: Quat): Quat {
  return {
    x: m[0][0] * q.x + m[0][1] * q.y + m[0][2] * q.z,
    y: m[1][0] * q.x + m[1][1] * q.y + m[1][2] * q.z,
    z: m[2][0] * q.x + m[2][1] * q.y + m[2][2] * q.z,
    w: q.w,
  };
}

export class FrameMapper {
  private readonly defaultMap: Mat3;
  private readonly perPod = new Map<string, { map: Mat3; conjugate: boolean }>();
  private readonly phoneHalfTurnY: boolean;
  /** Quaternions that could not be normalised (all zero, or not finite). They are not published. */
  degenerate = 0;

  constructor(cfg: Config['orient']) {
    this.defaultMap = checkMap(cfg.podToApp, 'orient.podToApp');
    for (const [name, o] of Object.entries(cfg.pods ?? {}) as [string, PodOrientConfig][]) {
      if (podIdByName(name) < 0) throw new Error(`orient.pods: unknown pod "${name}"`);
      this.perPod.set(name, {
        map: o.map ? checkMap(o.map, `orient.pods.${name}.map`) : this.defaultMap,
        conjugate: o.conjugate === true,
      });
    }
    this.phoneHalfTurnY = cfg.phone.halfTurnY;
  }

  /** A pod sample in the app frame, as a unit quaternion. Null when the quaternion cannot be normalised. */
  toApp(sample: PodSample): Oriented | null {
    const rec = sample.rec;
    const unit = tryNormalize(rec.q);
    if (!unit) {
      this.degenerate++;
      return null;
    }
    const o = this.perPod.get(rec.name);
    // The quaternion is taken to rotate sensor coordinates into world coordinates. That is an assumption
    // (brief §2.6), so each pod has a `conjugate` switch for the other reading.
    const q = o?.conjugate ? conj(unit) : unit;
    return { name: rec.name, qApp: applyMap(o?.map ?? this.defaultMap, q), tArrivalNs: rec.tArrivalNs };
  }

  /** The phone's pose is already +Y up (ARKit). Optionally turn it half a turn about +Y, as the browser page does. */
  phoneToApp(rec: PhoneRec): { q: Quat; pos?: Vec3 } | null {
    const unit = tryNormalize(rec.q);
    if (!unit) {
      this.degenerate++;
      return null;
    }
    if (!this.phoneHalfTurnY) return { q: unit, pos: rec.pos };
    return {
      q: { x: 0 - unit.x, y: unit.y, z: 0 - unit.z, w: unit.w },
      pos: rec.pos ? [0 - rec.pos[0], rec.pos[1], 0 - rec.pos[2]] : undefined,
    };
  }
}
