/**
 * S6: mappings, the per-object sensitivity (brief §3.6; step 2 brief §2 "S6 channels and mapping").
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §5). The exported names and signatures below are fixed.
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
 *
 * Frames and units. R acts in the registered world frame (+Y up), so every axis of a spec is a unit vector of that
 * frame; the offset is composed on the right, so it does not move them. Angles are radians, speed is rad/s, energy
 * is (rad/s)².
 *
 * The mapping that changes nothing (`defaultMapping`) returns its input itself, bit for bit.
 *
 * State. One MappingState belongs to one channel and one spec: the caller resets it whenever the rotation it follows
 * starts again (resetMappingState). The branch of the log, the unwrapped twist and the kept twist follow every
 * sample; speed and energy move only on fresh samples. Nothing here reads a clock: time is `dtS`. The state never
 * shares an object with an input or an output.
 *
 * Near the two singularities (test/channels/mapping.test.ts, "near a full turn" and "near the swing–twist
 * singularity"), a sample's axis or twist is only as good as its distance from the singular set, so sensor noise is
 * amplified there. Inside a band of 0.2 rad (an assumption, D-28) the previous axis or twist is kept.
 *
 * - A full turn, for a non-integer gain (|v| ≈ 2πk, k ≥ 1). A part δ of the rotation vector at right angles to the
 *   turn's axis, θ from the full turn, turns the output by about 2·|sin(πgk)|·δ/θ. Inside θ < ε the kept axis removes
 *   that; just outside ε it is largest. With the simulator's 0.02° rms noise and g = ½, wherever an object rests near
 *   a full turn and while it turns through one at 0.1° to 2.8° a sample, the output stays within 1° of the ideal
 *   Exp(g·v) and consecutive outputs move by g times the motion to within 1° (measured: at most 0.76°; with ε = 0.05
 *   rad, 3.1°). Both grow in proportion to the noise (0.05° rms: 1.5°). The price is paid by a motion about another
 *   axis inside ε: its part at right angles to the kept axis is dropped, and its angle θ is added about the kept axis
 *   with the sign of u·v_prev. When such a motion leaves ε, no branch of its log is near v_prev and the output jumps:
 *   by g·2πk modulo 2π for a motion at right angles (180° for g = ½). The jump belongs to Exp(g·Log(R)), which cannot
 *   follow a full turn about one axis and then a turn about another; ε only decides where it happens. For several
 *   turns about one axis, part = twist is exact.
 * - The swing–twist decomposition, at a half turn about an axis at right angles to the twist axis. A rotation d from
 *   such a half turn has |(v·u, w)| = sin(d/2), and noise turns its twist by about 2·δ/d (at d = 0 the twist is
 *   arbitrary). Inside d < TWIST_EPSILON_RAD the previous twist is kept, for the axis lock, the swing and the twist
 *   value alike; with the simulator's noise none of them then moves by more than 1° between samples while a pod tips
 *   through upside down (measured: at most 0.6°; without the band, 180°). The price: a turn about the axis made
 *   inside the band shows only when the rotation leaves it.
 */
import { IDENTITY, angleBetween, conj, exp, log, mul, rotate, twist, twistAngle } from '../core/quat.js';
import type { MappingSpec, Quat, RotationPart, ValueSpec, Vec3 } from '../core/types.js';

const TWO_PI = 2 * Math.PI;

/**
 * ε of step 3, radians (11.5°): a sample this close to a full turn does not define its own axis. An assumption (D-28).
 * Just outside ε the noise δ of the axis turns the output by about 2·|sin(πg)|·δ/ε. 0.2 rad keeps consecutive outputs
 * within 1° of g times the motion at the simulator's 0.02° rms noise (the test "after a full turn with 0.02° rms
 * noise"); 0.05 rad, the first choice, let them jump by 3.1°. A larger ε hides more of a motion about another axis.
 */
export const GAIN_EPSILON_RAD = 0.2;

/**
 * Radians (11.5°): a rotation this close to a half turn about an axis at right angles to the twist axis does not
 * define its twist, and the previous twist is kept (§5 keeps it at the half turn itself). An assumption (D-28), chosen
 * as GAIN_EPSILON_RAD is: at a distance d from that half turn the noise δ turns the twist by about 2·δ/d.
 */
export const TWIST_EPSILON_RAD = 0.2;

/** The twist of q about u is defined where |(v·u, w)| = sin(d/2) is at least this: d ≥ TWIST_EPSILON_RAD. */
const TWIST_DEFINED = Math.sin(TWIST_EPSILON_RAD / 2);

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

/** The fields of a MappingState. Each is undefined until a sample sets it. */
interface Memory extends MappingState {
  /** Step 2: the twist about part.axis of the newest sample that defined one. */
  twist: Quat | undefined;
  /** Step 3, part = twist, non-integer gain: the unwrapped twist angle ψ of the previous sample, radians. */
  psi: number | undefined;
  /** Step 3, part = full or swing, non-integer gain: the rotation vector chosen for the previous sample, radians. */
  vec: Vec3 | undefined;
  /** value twist: the angle about value.axis of the newest sample that defined one, radians. */
  valueTwist: number | undefined;
  /** speed and energy: M of the fresh sample that the next speed is measured from. */
  base: Quat | undefined;
  /** The newest speed, rad/s. */
  speed: number | undefined;
  /** The smoothed squared speed, (rad/s)². */
  energy: number | undefined;
}

function blank(): Memory {
  return { twist: undefined, psi: undefined, vec: undefined, valueTwist: undefined, base: undefined, speed: undefined, energy: undefined };
}

export function newMappingState(): MappingState {
  return blank();
}

/** Forgets everything: call it when the channel's zero, registration, pod, filter or mapping changes, and at a restart. */
export function resetMappingState(state: MappingState): void {
  Object.assign(state, blank());
}

export interface MappingInput {
  /** The channel's filtered rotation, a unit quaternion. */
  q: Quat;
  /** The filter's angular velocity, rad/s, when it estimates one. Not used: the speed value is that of the mapped rotation (§5). */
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
export function applyMapping(spec: MappingSpec, input: MappingInput, state: MappingState, cfg: MappingDefaults): MappingOutput {
  const mem = state as Memory;
  const g = spec.gain;

  // 1. invert, 2. part.
  const p = partOf(spec.invert ? conj(input.q) : input.q, spec.part, mem);

  // 3. gain. `turned` is the rotation vector g·v of m. It stays null while m is p itself (g = 1), so that nothing is
  //    recomputed and the mapping that changes nothing hands its input on bit for bit.
  let m = p;
  let turned: Vec3 | null = null;
  if (g === 0) {
    m = { ...IDENTITY };
    turned = [0, 0, 0];
  } else if (g !== 1) {
    turned = times(Number.isInteger(g) ? principalLog(p) : continuousLog(p, spec.part, mem), g);
    m = exp(turned);
  }

  // 4. clamp: the same axis, the angle cut to the limit. The angle is that of g·v, which may be more than half a turn.
  if (spec.clampRad !== null) {
    turned ??= principalLog(m);
    const angle = Math.hypot(turned[0], turned[1], turned[2]);
    if (angle > spec.clampRad) m = exp(times(turned, spec.clampRad / angle));
  }

  // 5. offset, on the right: out = M ⊗ offset. The identity offset leaves M as it is.
  const o = spec.offset;
  const out: MappingOutput = { q: o.w === 1 && o.x === 0 && o.y === 0 && o.z === 0 ? m : mul(m, o) };
  if (spec.value) {
    const value = readValue(spec.value, m, input, mem, cfg);
    if (value !== undefined) out.value = value;
  }
  return out;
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
export function defaultValueSpec(kind: ValueSpec['kind'], cfg: MappingDefaults): ValueSpec {
  const range: Record<ValueSpec['kind'], [number, number]> = {
    twist: [-Math.PI, Math.PI],
    tilt: [0, Math.PI],
    speed: [0, cfg.speedMaxRadS],
    energy: [0, cfg.energyMaxRad2S2],
  };
  const [min, max] = range[kind];
  return { kind, axis: [0, 1, 0], min, max, scale: 1 };
}

/** k·v. */
function times(v: Vec3, k: number): Vec3 {
  return [v[0] * k, v[1] * k, v[2] * k];
}

/** Step 2. R = swing ⊗ twist (quat.ts): the twist turns about the axis, the swing about an axis at right angles to it. */
function partOf(r: Quat, part: RotationPart, mem: Memory): Quat {
  if (part.kind === 'full') return r;
  const t = twistOf(r, part.axis, mem);
  return part.kind === 'twist' ? t : mul(r, conj(t));
}

/** Whether q defines a twist about the unit axis u: it is at least TWIST_EPSILON_RAD from a half turn at right angles to u. */
function hasTwist(q: Quat, u: Vec3): boolean {
  return Math.hypot(q.x * u[0] + q.y * u[1] + q.z * u[2], q.w) >= TWIST_DEFINED;
}

/**
 * The twist of q about u. Where q does not define it the previous sample's twist is kept; with none, identity (§5).
 * The state keeps its own copy, so that no output is the object it remembers.
 */
function twistOf(q: Quat, u: Vec3, mem: Memory): Quat {
  if (!hasTwist(q, u)) return { ...(mem.twist ?? IDENTITY) };
  const t = twist(q, u);
  mem.twist = { ...t };
  return t;
}

/**
 * The twist angle of q about u, 2·atan2(v·u, w), as its principal value in (−π, π]: a half turn is +π whichever
 * sign q has.
 */
function principalTwist(q: Quat, u: Vec3): number {
  const a = twistAngle(q, u);
  return a === -Math.PI ? Math.PI : a;
}

/**
 * The principal rotation vector θ·u of q, θ in 0..π. At an exact half turn (w = 0) q and −q give opposite vectors,
 * both principal: the one whose first non-zero component is positive is taken, so that the sign of q never matters.
 */
function principalLog(q: Quat): Vec3 {
  const v = log(q);
  return q.w === 0 && (v[0] || v[1] || v[2]) < 0 ? [0 - v[0], 0 - v[1], 0 - v[2]] : v;
}

/** Step 3 for a non-integer gain: the rotation vector of p on the branch that continues the previous sample's. */
function continuousLog(p: Quat, part: RotationPart, mem: Memory): Vec3 {
  if (part.kind === 'twist') {
    // p turns about the fixed axis: v = ψ·axis, with ψ the angle unwrapped to within half a turn of the previous one.
    const a = principalTwist(p, part.axis);
    mem.psi = mem.psi === undefined ? a : a + TWO_PI * Math.round((mem.psi - a) / TWO_PI);
    return times(part.axis, mem.psi);
  }
  mem.vec = nearestLog(principalLog(p), mem.vec);
  return mem.vec;
}

/**
 * Of the rotation vectors (θ + 2πk)·u of one rotation, the one nearest `prev`. `v0` = θ·u is its principal vector.
 * They lie on the line along u, so the nearest has θ + 2πk nearest to u·prev: k = round((u·prev − θ) / 2π).
 *
 * Near a full turn θ is small and u is mostly noise, while 2πk·u moves with it. So where θ < ε and prev is not on
 * the first winding (|prev| > π), the axis e = prev/|prev| and its winding k = round(|prev| / 2π) are kept, and the
 * sample only adds its angle on the side of e that it turns to: v = (2πk + θ·sign(u·e))·e.
 */
function nearestLog(v0: Vec3, prev: Vec3 | undefined): Vec3 {
  if (prev === undefined) return v0;
  const theta = Math.hypot(v0[0], v0[1], v0[2]);
  // u = v0/θ part by part: no part exceeds 1, so nothing overflows (the factor (θ + 2πk)/θ would below θ = 3.5e−308).
  const u: Vec3 = theta > 0 ? [v0[0] / theta, v0[1] / theta, v0[2] / theta] : [0, 0, 0];
  const along = u[0] * prev[0] + u[1] * prev[1] + u[2] * prev[2]; // u·prev
  const prevLen = Math.hypot(prev[0], prev[1], prev[2]);
  if (theta < GAIN_EPSILON_RAD && prevLen > Math.PI) {
    return times(prev, (TWO_PI * Math.round(prevLen / TWO_PI) + theta * Math.sign(along)) / prevLen);
  }
  const k = Math.round((along - theta) / TWO_PI);
  // u is a unit vector to rounding, except for a subnormal θ, whose few bits leave it longer: divided by its length.
  return k === 0 ? v0 : times(u, (theta + TWO_PI * k) / Math.hypot(u[0], u[1], u[2]));
}

/**
 * The value of M (after the clamp, before the offset), scaled: scale · clamp((x − min) / (max − min), 0, 1).
 * undefined while the kind has no reading yet (speed and energy before two fresh samples).
 */
function readValue(v: ValueSpec, m: Quat, input: MappingInput, mem: Memory, cfg: MappingDefaults): number | undefined {
  let x: number | undefined;
  switch (v.kind) {
    case 'twist':
      // The signed angle about the axis, (−π, π]; it wraps at ±π. Where M does not define it (hasTwist) the last
      // angle is kept; with none, 0.
      if (hasTwist(m, v.axis)) mem.valueTwist = principalTwist(m, v.axis);
      x = mem.valueTwist ?? 0;
      break;
    case 'tilt': {
      // The angle between the axis and its image, 0..π: atan2(|a × Ma|, a · Ma), exact near 0 and π where acos is not.
      const a = v.axis;
      const b = rotate(m, a);
      const cross = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
      x = Math.atan2(cross, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
      break;
    }
    case 'speed':
      trackSpeed(m, input, mem, cfg.energyTauS);
      x = mem.speed;
      break;
    case 'energy':
      trackSpeed(m, input, mem, cfg.energyTauS);
      x = mem.energy;
      break;
  }
  if (x === undefined) return undefined;
  const f = (x - v.min) / (v.max - v.min);
  // Not above 0 covers NaN: 0/0, the one point of a range of no width, where the limit from a narrow range is 0.
  return v.scale * (f > 0 ? Math.min(f, 1) : 0);
}

/**
 * Speed and energy (D-29). They move only on a fresh sample that ends an interval:
 *
 *   speed  = |Log(M_k ⊗ M_{k−1}⁻¹)| / Δt     rad/s, between consecutive fresh samples (the shortest arc, at most π/Δt)
 *   energy ← energy + α·(speed² − energy)     (rad/s)², α = 1 − exp(−Δt/τ); the first speed² as it is (assumption)
 *
 * - The first fresh sample after a reset, and one with no interval (dtS null), only set the baseline M_{k−1}.
 * - A held frame changes nothing: the last value is read again.
 * - A fresh sample with no time passed (dtS = 0: two packets of one chunk) changes nothing either: the next interval
 *   is measured from the same instant, so the next speed spans both. The same for an interval too short to divide by.
 */
function trackSpeed(m: Quat, input: MappingInput, mem: Memory, tauS: number): void {
  if (!input.fresh) return;
  const dt = input.dtS;
  if (mem.base === undefined || dt === null) {
    mem.base = { x: m.x, y: m.y, z: m.z, w: m.w };
    return;
  }
  if (!(dt > 0)) return;
  const speed = angleBetween(m, mem.base) / dt;
  const power = speed * speed;
  if (!Number.isFinite(power)) return;
  mem.base = { x: m.x, y: m.y, z: m.z, w: m.w };
  mem.speed = speed;
  // α through expm1, exact for Δt ≪ τ.
  mem.energy = mem.energy === undefined ? power : mem.energy + -Math.expm1(-dt / tauS) * (power - mem.energy);
}
