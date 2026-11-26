/**
 * S6: mappings, the per-object sensitivity (brief §3.6). Interface only in session 1.
 *
 * TODO(M3, brief §3.6), all on the world delta D of a channel:
 *   gain g        D^g = exp(g · log D)              (`pow` in src/core/quat.ts)
 *   axis-lock     keep only the twist about one axis (`twist`)
 *   swing-only    remove the twist about an axis     (`swingTwist`)
 *   invert        D⁻¹
 *   clamp         limit the angle to a maximum
 *   offset        a fixed rotation applied after everything else
 *   value         a number for sound or controls: twist angle, tilt angle, angular speed or "energy",
 *                 scaled to 0–1 or 0–127
 */
import { NotImplementedError, type Quat, type Vec3 } from '../core/types.js';

export type Mapping =
  | { kind: 'gain'; g: number }
  | { kind: 'axis-lock'; axis: Vec3 }
  | { kind: 'swing-only'; axis: Vec3 }
  | { kind: 'invert' }
  | { kind: 'clamp'; maxDeg: number }
  | { kind: 'offset'; q: Quat };

export type ValueKind = 'twist' | 'tilt' | 'speed' | 'energy';

export function applyMapping(_m: Mapping, _d: Quat): Quat {
  throw new NotImplementedError('channel mappings', 'M3, brief §3.6');
}
