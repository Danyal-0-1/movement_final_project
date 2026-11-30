/**
 * S6: mappings, the per-object sensitivity (brief §3.6; step 2 brief §2 "S6 channels and mapping").
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §5). The exported names and signatures below are fixed; the bodies arrive in M3.
 *
 * The input R is the channel's filtered rotation: the delta D since its zero (delta mode), or the registered
 * orientation (absolute mode). The steps, in this order (D-28):
 *
 *   1. invert      R⁻¹
 *   2. part        full | the twist about an axis | the swing (the twist about an axis removed)
 *   3. gain g      Exp(g · Log(·)). An integer gain uses the principal log (g = 1 passes R through unchanged).
 *                  Otherwise the log is kept continuous: of the rotation vectors (θ + 2πk)·u of R, the one nearest
 *                  the previous sample's vector v_prev. Where the sample does not define u (θ < ε, an assumption
 *                  recorded in D-28, and |v_prev| > π) the previous axis and winding are kept:
 *                  v = (2πk + θ·sign(u·v_prev))·v_prev/|v_prev|. With part = twist the axis is the fixed twist
 *                  axis and the twist angle is unwrapped.
 *   4. clamp       the rotation angle limited to clampRad
 *   5. offset      M ⊗ offset: the result is what an object resting at `offset` shows
 *
 * `value` reads the rotation after step 4 (before the offset).
 */
import { type MappingSpec, NotImplementedError, type Quat, type ValueSpec, type Vec3 } from '../core/types.js';

/** The mapping that changes nothing: what a new channel starts with. */
export function defaultMapping(): MappingSpec {
  return { invert: false, part: { kind: 'full' }, gain: 1, clampRad: null, offset: { x: 0, y: 0, z: 0, w: 1 }, value: null };
}

/**
 * What a mapping remembers between samples: the rotation vector of the previous sample (to keep the branch of the
 * log continuous near half a turn), the previous twist (for the swing–twist singularity), and the baselines of the
 * speed and energy values. Opaque outside this module.
 */
export interface MappingState {
  /** Set by this module only. */
  [key: string]: unknown;
}

export function newMappingState(): MappingState {
  return {};
}

/** Forgets everything: call it when the channel's zero, registration, pod, filter or mapping changes, and at a restart. */
export function resetMappingState(_state: MappingState): void {
  throw new NotImplementedError('channel mappings', 'M3, brief §3.6');
}

export interface MappingInput {
  /** The channel's filtered rotation, a unit quaternion. */
  q: Quat;
  /** The filter's angular velocity, rad/s, when it estimates one. */
  omega?: Vec3;
  /** A new sensor sample (not a held frame). Speed and energy move only on fresh samples. */
  fresh: boolean;
  /** Seconds since the previous fresh sample on the sample timeline; null when no interval is defined. */
  dtS: number | null;
}

export interface MappingOutput {
  /** A unit quaternion: steps 1–5. */
  q: Quat;
  /** The scalar value in 0..spec.value.scale, when the spec asks for one and it is defined. Always finite. */
  value?: number;
}

/** Steps 1–5 on one sample, and the value. Returns unit quaternions. Never throws on a unit input. */
export function applyMapping(_spec: MappingSpec, _input: MappingInput, _state: MappingState, _cfg: MappingDefaults): MappingOutput {
  throw new NotImplementedError('channel mappings', 'M3, brief §3.6');
}

/** config `channels.value`. */
export interface MappingDefaults {
  speedMaxRadS: number;
  energyTauS: number;
  energyMaxRad2S2: number;
}

/**
 * A value spec for `kind` with the default axis (+Y), range and scale 1:
 * twist −π..π, tilt 0..π, speed 0..speedMaxRadS, energy 0..energyMaxRad2S2.
 */
export function defaultValueSpec(_kind: ValueSpec['kind'], _cfg: MappingDefaults): ValueSpec {
  throw new NotImplementedError('channel values', 'M3, brief §3.6');
}
