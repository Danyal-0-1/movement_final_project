import { describe, expect, it } from 'vitest';
import {
  GAIN_EPSILON_RAD,
  TWIST_EPSILON_RAD,
  type MappingDefaults,
  type MappingInput,
  type MappingOutput,
  type MappingState,
  applyMapping,
  defaultMapping,
  defaultValueSpec,
  newMappingState,
  resetMappingState,
} from '../../src/channels/mapping.js';
import { loadConfig } from '../../src/core/config.js';
import {
  AXIS_X,
  AXIS_Y,
  AXIS_Z,
  DEG,
  IDENTITY,
  angleBetween,
  angleOf,
  exp,
  fromAxisAngle,
  mul,
  neg,
  norm,
  normalize,
  quat,
  rotate,
  twistAngle,
} from '../../src/core/quat.js';
import { type Rng, makeRng } from '../../src/core/rng.js';
import { type MappingSpec, type Quat, type ValueSpec, VALUE_KINDS, type Vec3 } from '../../src/core/types.js';

const cfg: MappingDefaults = loadConfig().config.channels.value;
const H = Math.SQRT1_2;

/** The mapping that changes nothing, with some fields changed. */
function spec(over: Partial<MappingSpec> = {}): MappingSpec {
  return { ...defaultMapping(), ...over };
}

/** One sample through a mapping: fresh and 1/32 s after the previous one unless said otherwise. */
function map(s: MappingSpec, q: Quat, state: MappingState = newMappingState(), fresh = true, dtS: number | null = 1 / 32): MappingOutput {
  return applyMapping(s, { q, fresh, dtS }, state, cfg);
}

function nearV(a: Vec3, b: Vec3, eps = 1e-12): void {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(eps);
}
function unit(v: Vec3): Vec3 {
  const n = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / n, v[1] / n, v[2] / n];
}
function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** Rodrigues: v turned by `a` radians about the unit axis u (right-handed). Independent of src/core/quat.ts. */
function turn(u: Vec3, a: number, v: Vec3): Vec3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const k = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) * (1 - c);
  const w = cross(u, v);
  return [v[0] * c + w[0] * s + u[0] * k, v[1] * c + w[1] * s + u[1] * k, v[2] * c + w[2] * s + u[2] * k];
}
/** The images of +X, +Y and +Z under a turn of `a` radians about the unit axis u. */
function turnImages(u: Vec3, a: number): [Vec3, Vec3, Vec3] {
  return [turn(u, a, AXIS_X), turn(u, a, AXIS_Y), turn(u, a, AXIS_Z)];
}
/** The images of +X, +Y and +Z under a turn of `a` radians about +Y, written out: +X → (cos a, 0, −sin a). */
function aboutY(a: number): [Vec3, Vec3, Vec3] {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [c, 0, -s],
    [0, 1, 0],
    [s, 0, c],
  ];
}
/** q takes +X, +Y and +Z to `images`. */
function expectImages(q: Quat, images: [Vec3, Vec3, Vec3], eps = 1e-12): void {
  nearV(rotate(q, AXIS_X), images[0], eps);
  nearV(rotate(q, AXIS_Y), images[1], eps);
  nearV(rotate(q, AXIS_Z), images[2], eps);
}

/** The simulator's noise: a rotation vector with σ = rms/√3 on each axis, so `rmsDeg` of rms angle in all. */
function noise(rng: Rng, rmsDeg: number): Quat {
  const s = (rmsDeg * DEG) / Math.sqrt(3);
  return exp([rng.gauss() * s, rng.gauss() * s, rng.gauss() * s]);
}

/** Winds a state's branch to `toDeg` about +Y with clean samples 5° apart. */
function windY(s: MappingSpec, state: MappingState, toDeg: number): void {
  for (let a = 0; a <= toDeg; a += 5) map(s, fromAxisAngle(AXIS_Y, a * DEG), state);
}

/** a, a + step, … while below `to` (degrees), computed from the index so that no rounding builds up. */
function range(from: number, to: number, step: number): number[] {
  const out: number[] = [];
  for (let i = 0; from + i * step < to; i++) out.push(from + i * step);
  return out;
}

/** The largest number of a list, 0 for none. */
function worst(xs: number[]): number {
  return xs.reduce((a, b) => Math.max(a, b), 0);
}

const TWIST_Y: MappingSpec['part'] = { kind: 'twist', axis: [0, 1, 0] };
const SWING_Y: MappingSpec['part'] = { kind: 'swing', axis: [0, 1, 0] };

describe('mapping: invert → part → gain → clamp → offset (D-28)', () => {
  it('the mapping that changes nothing hands its input on itself, bit for bit, with no value', () => {
    expect(defaultMapping()).toEqual({
      invert: false,
      part: { kind: 'full' },
      gain: 1,
      clampRad: null,
      offset: { x: 0, y: 0, z: 0, w: 1 },
      value: null,
    });
    const state = newMappingState();
    for (const q of [IDENTITY, quat(0, 0, 0, -1), fromAxisAngle([1, -2, 3], 2.5), quat(0, 1, 0, 0), neg(fromAxisAngle(AXIS_Z, 0.3))]) {
      const out = map(defaultMapping(), q, state);
      expect(out.q).toBe(q);
      expect(out).toEqual({ q });
    }
  });

  it('the offset is composed on the right, last: out = M ⊗ offset, so an object at rest shows its rest orientation', () => {
    const offset = fromAxisAngle(AXIS_X, 90 * DEG); // takes +Y to +Z and +Z to −Y
    // D = identity: the object shows the offset.
    expectImages(map(spec({ offset }), IDENTITY).q, [
      [1, 0, 0],
      [0, 0, 1],
      [0, -1, 0],
    ]);
    // D = a quarter turn about +Y, applied after the offset: +X → +X → −Z; +Y → +Z → +X; +Z → −Y → −Y.
    expectImages(map(spec({ offset }), fromAxisAngle(AXIS_Y, 90 * DEG)).q, [
      [0, 0, -1],
      [1, 0, 0],
      [0, -1, 0],
    ]);
  });

  it('the offset does not move the axes: axis lock about +Y still keeps the twist about world +Y', () => {
    const offset = fromAxisAngle(AXIS_X, 90 * DEG);
    const r = mul(fromAxisAngle(AXIS_X, 30 * DEG), fromAxisAngle(AXIS_Y, 50 * DEG)); // a swing ⊗ a twist of 50° about +Y
    const c = Math.cos(50 * DEG);
    const s = Math.sin(50 * DEG);
    // out = twist ⊗ offset: +X → +X → (cos 50°, 0, −sin 50°); +Y → +Z → (sin 50°, 0, cos 50°); +Z → −Y → −Y.
    expectImages(map(spec({ part: TWIST_Y, offset }), r).q, [
      [c, 0, -s],
      [s, 0, c],
      [0, -1, 0],
    ]);
  });

  it('gains 0, ½, 1 and 2 turn a quarter turn about +Z by 0°, 45°, 90° and 180°', () => {
    const r = fromAxisAngle(AXIS_Z, 90 * DEG);
    expectImages(map(spec({ gain: 0 }), r).q, [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]);
    expectImages(map(spec({ gain: 0.5 }), r).q, [
      [H, H, 0],
      [-H, H, 0],
      [0, 0, 1],
    ]);
    expect(map(spec({ gain: 1 }), r).q).toBe(r);
    expectImages(map(spec({ gain: 2 }), r).q, [
      [-1, 0, 0],
      [0, -1, 0],
      [0, 0, 1],
    ]);
  });

  it('every gain keeps an oblique axis in place and multiplies the angle (integer and not)', () => {
    const u = unit([1, -2, 3]);
    const w = unit(cross(u, AXIS_X)); // at right angles to u
    for (const g of [0, 0.25, 0.5, 1, 1.5, 2, 3]) {
      for (const q of [fromAxisAngle(u, 90 * DEG), neg(fromAxisAngle(u, 90 * DEG))]) {
        const out = map(spec({ gain: g }), q).q;
        nearV(rotate(out, u), u);
        // g = 3: 270°, the same as −90°, and the integer gain turns the right way round.
        nearV(rotate(out, w), turn(u, g * 90 * DEG, w));
      }
    }
  });

  it('axis lock keeps the twist about the axis: of R = swing ⊗ twist, the twist', () => {
    const r = mul(fromAxisAngle(AXIS_X, 30 * DEG), fromAxisAngle(AXIS_Y, 50 * DEG));
    expectImages(map(spec({ part: TWIST_Y }), r).q, aboutY(50 * DEG));
    expectImages(map(spec({ part: TWIST_Y }), neg(r)).q, aboutY(50 * DEG));
    // An oblique axis u, the swing about n at right angles to it.
    const u = unit([0, 3, 4]);
    const n: Vec3 = [1, 0, 0];
    const r2 = mul(fromAxisAngle(n, 25 * DEG), fromAxisAngle(u, 40 * DEG));
    expectImages(map(spec({ part: { kind: 'twist', axis: u } }), r2).q, turnImages(u, 40 * DEG));
  });

  it('swing-only removes the twist: no component along the axis, and swing ⊗ twist = R', () => {
    const r = mul(fromAxisAngle(AXIS_X, 30 * DEG), fromAxisAngle(AXIS_Y, 50 * DEG));
    const swing = map(spec({ part: SWING_Y }), r).q;
    expectImages(swing, turnImages(AXIS_X, 30 * DEG));
    expect(Math.abs(swing.y)).toBeLessThan(1e-15);
    // Random rotations and axes. One that defines its twist (at least TWIST_EPSILON_RAD from a half turn at right
    // angles to the axis: |(v·u, w)| ≥ sin(ε/2)) leaves a swing with no twist, and that swing composed with the axis
    // lock's twist is R. One inside that band, with nothing before it, has the twist identity: its swing is R.
    const rng = makeRng(17);
    const seen = { defined: 0, band: 0 };
    for (let i = 0; i < 400; i++) {
      const q = normalize(quat(rng.gauss(), rng.gauss(), rng.gauss(), rng.gauss()));
      const u = unit([rng.gauss(), rng.gauss(), rng.gauss()]);
      const sw = map(spec({ part: { kind: 'swing', axis: u } }), q).q;
      const tw = map(spec({ part: { kind: 'twist', axis: u } }), q).q;
      if (Math.hypot(q.x * u[0] + q.y * u[1] + q.z * u[2], q.w) >= Math.sin(TWIST_EPSILON_RAD / 2)) {
        seen.defined++;
        expect(Math.abs(twistAngle(sw, u))).toBeLessThan(1e-12);
        expect(Math.abs(sw.x * u[0] + sw.y * u[1] + sw.z * u[2])).toBeLessThan(1e-14);
        expect(angleBetween(mul(sw, tw), q)).toBeLessThan(1e-12);
      } else {
        seen.band++;
        expect(angleOf(tw)).toBe(0);
        expect(angleBetween(sw, q)).toBeLessThan(1e-15); // q ⊗ q⁻¹ rounds to within 1e−16 of identity
      }
    }
    expect(seen.band).toBeGreaterThan(0); // both cases were drawn
    expect(seen.defined).toBeGreaterThan(300);
  });

  it('invert uses R⁻¹, before the part: the swing of R⁻¹ is not the inverse of the swing of R', () => {
    const r = mul(fromAxisAngle(AXIS_X, 30 * DEG), fromAxisAngle(AXIS_Y, 50 * DEG)); // S ⊗ T
    const inv = map(spec({ invert: true }), r).q;
    for (const v of [AXIS_X, AXIS_Y, AXIS_Z]) nearV(rotate(inv, rotate(r, v)), v);
    // R⁻¹ = T⁻¹ ⊗ S⁻¹ has the twist T⁻¹, so its swing is T⁻¹ ⊗ S⁻¹ ⊗ T: −30° about T⁻¹·X = (cos 50°, 0, sin 50°).
    const a: Vec3 = [Math.cos(50 * DEG), 0, Math.sin(50 * DEG)];
    const sw = map(spec({ invert: true, part: SWING_Y }), r).q;
    expectImages(sw, turnImages(a, -30 * DEG));
    // The other order (the swing, then inverted) would be −30° about +X: 25° away.
    expect(angleBetween(sw, fromAxisAngle(AXIS_X, -30 * DEG)) / DEG).toBeGreaterThan(20);
  });

  it('clamp limits the angle of the rotation vector after the gain, keeping its axis', () => {
    const clamp90 = 90 * DEG;
    expectImages(map(spec({ clampRad: clamp90 }), fromAxisAngle(AXIS_Z, 120 * DEG)).q, turnImages(AXIS_Z, 90 * DEG));
    const r60 = fromAxisAngle(AXIS_Z, 60 * DEG);
    expect(map(spec({ clampRad: clamp90 }), r60).q).toBe(r60); // within the limit: untouched
    // After the gain: 2 × 60° = 120° is limited to 90° (a clamp before the gain would give 120°).
    expectImages(map(spec({ gain: 2, clampRad: clamp90 }), r60).q, turnImages(AXIS_Z, 90 * DEG));
    // The vector after the gain may pass half a turn: 2 × 120° = 240° is limited to 180°, not read as −120°.
    expectImages(map(spec({ gain: 2, clampRad: Math.PI }), fromAxisAngle(AXIS_Z, 120 * DEG)).q, turnImages(AXIS_Z, Math.PI));
  });

  it('clamp on the continuous branch limits g·v: ½ × 300° = 150° is limited to 90°, not read as −30°', () => {
    const s = spec({ gain: 0.5, clampRad: 90 * DEG });
    const state = newMappingState();
    for (let a = 0; a <= 300; a += 10) {
      const out = map(s, fromAxisAngle(AXIS_Y, a * DEG), state).q;
      expectImages(out, aboutY(Math.min(a / 2, 90) * DEG));
    }
  });

  it('an integer gain uses the principal log: with a clamp it takes the shorter way round, and near a full turn it keeps no axis', () => {
    // g = 2, clamp 90°, a turn through a half turn about +Y: the principal vector of 190° is −170°, so −340° → −90°.
    const s = spec({ gain: 2, clampRad: 90 * DEG });
    const state = newMappingState();
    expectImages(map(s, fromAxisAngle(AXIS_Y, 170 * DEG), state).q, aboutY(90 * DEG));
    expectImages(map(s, fromAxisAngle(AXIS_Y, 190 * DEG), state).q, aboutY(-90 * DEG));
    // The same turn at g = 1.5 stays on its branch: 1.5 × 190° = 285° is limited to +90°.
    const c = spec({ gain: 1.5, clampRad: 90 * DEG });
    const sc = newMappingState();
    map(c, fromAxisAngle(AXIS_Y, 170 * DEG), sc);
    expectImages(map(c, fromAxisAngle(AXIS_Y, 190 * DEG), sc).q, aboutY(90 * DEG));
    // Near a full turn g = 2 gives R² exactly, its part about +X included.
    const s2 = spec({ gain: 2 });
    const st2 = newMappingState();
    windY(s2, st2, 350);
    const v0: Vec3 = [0.5 * DEG, -1 * DEG, 0];
    expectImages(map(s2, exp(v0), st2).q, turnImages(unit(v0), 2 * Math.hypot(...v0)));
  });

  it('an exact half turn gives the same clamped rotation for q and −q (its two principal vectors)', () => {
    const s = spec({ clampRad: 90 * DEG });
    for (const half of [quat(1, 0, 0, 0), quat(0, H, H, 0), quat(0, 0, 1, 0)]) {
      const a = map(s, half).q;
      const b = map(s, neg(half)).q;
      expect(angleBetween(a, b)).toBeLessThan(1e-15);
      expect(angleOf(a) / DEG).toBeCloseTo(90, 12);
    }
  });

  it('the offset comes after the clamp: out = clamp(M) ⊗ offset', () => {
    const offset = fromAxisAngle(AXIS_X, 90 * DEG);
    const c = Math.cos(10 * DEG);
    const s = Math.sin(10 * DEG);
    // M = 10° about +Z. +X → +X → (cos 10°, sin 10°, 0); +Y → +Z → +Z; +Z → −Y → (sin 10°, −cos 10°, 0).
    expectImages(map(spec({ clampRad: 10 * DEG, offset }), fromAxisAngle(AXIS_Z, 60 * DEG)).q, [
      [c, s, 0],
      [0, 0, 1],
      [s, -c, 0],
    ]);
  });
});

describe('mapping: the continuous branch of a non-integer gain (D-28)', () => {
  it('a turn through a half turn with gain ½ moves smoothly: no jump between consecutive outputs', () => {
    for (const u of [AXIS_Y, unit([1, 1, 1])]) {
      const state = newMappingState();
      let prev: Quat | undefined;
      for (let i = 0; i <= 240; i++) {
        const a = (120 + 0.5 * i) * DEG; // 120° to 240°, through 180°
        const q = fromAxisAngle(u, a);
        const out = map(spec({ gain: 0.5 }), i % 2 === 0 ? q : neg(q), state).q; // q and −q alternate: one input
        expectImages(out, turnImages(u, a / 2));
        if (prev) expect(Math.abs(angleBetween(out, prev) - 0.25 * DEG)).toBeLessThan(1e-12);
        prev = out;
      }
      // The principal log would have jumped: 240° is −120° there, and half of it is 180° away from 120°.
      expect(angleBetween(prev!, fromAxisAngle(u, -60 * DEG)) / DEG).toBeCloseTo(180, 9);
    }
  });

  it('axis lock with gain ½ unwraps the twist angle beyond half a turn, both ways', () => {
    const s = spec({ part: TWIST_Y, gain: 0.5 });
    const state = newMappingState();
    const tilt = fromAxisAngle(AXIS_X, 20 * DEG); // a swing that the twist leaves out
    const at = (psiDeg: number, i: number): void => {
      const q = mul(tilt, fromAxisAngle(AXIS_Y, psiDeg * DEG));
      expectImages(map(s, i % 3 === 0 ? neg(q) : q, state).q, aboutY((psiDeg / 2) * DEG));
    };
    for (let i = 0; i <= 144; i++) at(5 * i, i); // two full turns up: the output reaches 360°
    for (let i = 1; i <= 216; i++) at(720 - 5 * i, i); // and three down, to −360°
  });
});

/**
 * Gain ½ through `anglesDeg` about +Y at 32 Hz, each sample with the simulator's 0.02° rms noise. For each sample, in
 * degrees: its distance from the ideal output Exp(g·a·Y), and |jump − ideal jump| from the sample before (0 for the
 * first), where the jump is the angle between consecutive outputs.
 */
function halfGainRun(anglesDeg: number[], rng: Rng): { err: number[]; jump: number[] } {
  const s = spec({ gain: 0.5 });
  const state = newMappingState();
  const err: number[] = [];
  const jump: number[] = [];
  let prev: { out: Quat; ideal: Quat } | undefined;
  for (const a of anglesDeg) {
    const out = map(s, mul(fromAxisAngle(AXIS_Y, a * DEG), noise(rng, 0.02)), state).q;
    const ideal = fromAxisAngle(AXIS_Y, 0.5 * a * DEG);
    err.push(angleBetween(out, ideal) / DEG);
    jump.push(prev ? Math.abs(angleBetween(out, prev.out) - angleBetween(ideal, prev.ideal)) / DEG : 0);
    prev = { out, ideal };
  }
  return { err, jump };
}

describe('mapping: near a full turn (D-28)', () => {
  it('after a full turn with 0.02° rms noise and gain ½, at rest anywhere near it or turning through it, consecutive outputs never jump by more than 1°', () => {
    // A sample θ from the full turn has its axis off by |ν⊥|/θ (ν the noise, σ = 0.02°/√3 per axis), which turns the
    // output by 2·|sin(πg)|·|ν⊥|/θ (the next test). That is largest just outside ε: there a jump between two samples
    // has σ = 2√2·σ_ν/ε per axis, 0.163° for ε = 0.2 rad (measured rms of the jump at 1.02 ε: 0.223°, Rayleigh
    // predicts 0.226°). 1° is 6.1 σ, exceeded with probability exp(−6.1²/2) ≈ 7e−9 a sample, so these 1.1·10⁵
    // samples pass with room (measured: 0.60° here, 0.76° over ten times the seeds). With ε = 0.05 rad 1° is 1.5 σ,
    // exceeded by a third of the samples there: an object at rest just outside the full turn jumped by up to 3.1°.
    // The jumps grow in proportion to the noise: at 0.05° rms they reach 1.5°.
    const eps = GAIN_EPSILON_RAD / DEG;
    const windUp = (to: number): number[] => range(0, to, 2.8125); // 90°/s at 32 Hz
    let worstErr = 0;
    let worstJump = 0;
    let worstStill = 0;
    for (const f of [-3, -2, -1.5, -1.2, -1.02, -0.98, -0.5, 0, 0.5, 0.98, 1.02, 1.2, 1.5, 2, 3]) {
      const rest = 360 + f * eps;
      for (let seed = 1; seed <= 20; seed++) {
        const r = halfGainRun([...windUp(rest), ...new Array<number>(65).fill(rest)], makeRng(seed));
        worstErr = Math.max(worstErr, worst(r.err));
        worstJump = Math.max(worstJump, worst(r.jump));
        // Inside ε at rest the kept axis holds the output still: it moves by g·Δ(θ·sign(u·e)), that is by g times the
        // noise along the axis (0.008° rms), and on the full turn itself by at most g·(θ_k + θ_{k−1}) with θ the
        // noise angle (rms 0.02°): under 0.1°.
        if (Math.abs(f) < 1) worstStill = Math.max(worstStill, worst(r.jump.slice(-64)));
      }
    }
    for (const rate of [0.1, 0.3, 1, 2.8125]) {
      for (const phase of [0, 0.37, 1.3]) {
        for (let seed = 1; seed <= 8; seed++) {
          const r = halfGainRun([...windUp(300), ...range(300 + phase, 420, rate)], makeRng(100 + seed));
          worstErr = Math.max(worstErr, worst(r.err));
          worstJump = Math.max(worstJump, worst(r.jump));
        }
      }
    }
    expect(worstJump).toBeLessThan(1);
    expect(worstErr).toBeLessThan(1);
    expect(worstStill).toBeLessThan(0.1);
  });

  it('outside ε a sample uses its own axis on the branch nearest v_prev: its noise δ turns the output by 2·|sin(g·(2π − θ)/2)|·δ/θ', () => {
    for (const g of [0.25, 0.5, 1.5]) {
      for (const [f, deltaDeg] of [
        [1.05, 0.01],
        [1.75, 0.01],
        [3.5, 0.05],
      ]) {
        const s = spec({ gain: g });
        const state = newMappingState();
        windY(s, state, 350); // v_prev = 350°·Y
        const theta = f * GAIN_EPSILON_RAD;
        const delta = deltaDeg * DEG;
        // θ before the full turn about +Y, with δ about +X: the rotation vector (δ, −θ, 0), r = |…| > ε.
        const r = Math.hypot(theta, delta);
        expect(r).toBeGreaterThan(GAIN_EPSILON_RAD);
        const a1: Vec3 = [-delta / r, theta / r, 0]; // −u: the branch (r − 2π)·u is a turn of 2π − r about −u
        const out = map(s, exp([delta, -theta, 0]), state).q;
        expectImages(out, turnImages(a1, g * (2 * Math.PI - r)));
        // The angle to the turn about +Y alone, exactly: cos(Δ/2) = |cos(L1/2)·cos(L2/2) + sin(L1/2)·sin(L2/2)·(a1·Y)|.
        const L1 = g * (2 * Math.PI - r);
        const L2 = g * (2 * Math.PI - theta);
        const c = Math.abs(Math.cos(L1 / 2) * Math.cos(L2 / 2) + Math.sin(L1 / 2) * Math.sin(L2 / 2) * (theta / r));
        const seam = angleBetween(out, fromAxisAngle(AXIS_Y, L2));
        // acos near 1 loses digits: |d acos/dx| = 1/√(1 − x²) ≈ 2/Δ ≈ 10³ here, times 1e−16 of rounding, gives 1e−13.
        expect(Math.abs(seam - 2 * Math.acos(Math.min(1, c)))).toBeLessThan(1e-11);
        // To first order in δ/θ the axes are δ/θ apart, which turns a rotation of L2 by 2·|sin(L2/2)|·δ/θ. The terms left
        // out are relative (δ/θ)²/3 and (g·θ·(δ/θ)/(4·sin(L2/2)))², both below 1e−6 here (δ/θ ≤ 1.3e−3).
        const firstOrder = (2 * Math.abs(Math.sin(L2 / 2)) * delta) / theta;
        expect(Math.abs(seam / firstOrder - 1)).toBeLessThan(1e-5);
      }
    }
  });

  it('inside ε a sample keeps the previous axis and winding: v = (2πk + θ·sign(u·v_prev))·v_prev/|v_prev|', () => {
    const s = spec({ gain: 0.5 });
    const state = newMappingState();
    windY(s, state, 350); // v_prev = 350°·Y
    // 1.1° from the full turn, partly about +X: the +X part is dropped, and u·Y < 0 puts it before the full turn.
    const v0: Vec3 = [0.5 * DEG, -1 * DEG, 0];
    const t0 = Math.hypot(...v0);
    expect(t0).toBeLessThan(GAIN_EPSILON_RAD);
    expectImages(map(s, exp(v0), state).q, aboutY(0.5 * (2 * Math.PI - t0)));
    // Past the full turn (u·Y > 0): the same axis and winding, the angle on the other side.
    const v1: Vec3 = [-0.3 * DEG, 0.8 * DEG, 0.2 * DEG];
    expectImages(map(s, exp(v1), state).q, aboutY(0.5 * (2 * Math.PI + Math.hypot(...v1))));
    // At right angles (u·Y = 0): the full turn itself.
    expectImages(map(s, exp([1 * DEG, 0, 0]), state).q, aboutY(Math.PI));
  });

  it('a motion about another axis is not followed inside ε, and leaving ε the output jumps: by g·2π modulo 2π at right angles', () => {
    for (const g of [0.25, 0.5, 1.5]) {
      const s = spec({ gain: g });
      const state = newMappingState();
      windY(s, state, 360); // v_prev = 2π·Y: the output is g·360° about +Y
      // A tilt about +X, at right angles to the kept axis: dropped while it is inside ε.
      for (const f of [0.25, 0.5, 0.99]) expectImages(map(s, fromAxisAngle(AXIS_X, f * GAIN_EPSILON_RAD), state).q, aboutY(g * 2 * Math.PI));
      // Leaving ε: the rotation vectors of the tilt, (t + 2πk)·X, all lie along X, and the nearest to 2π·Y is t·X itself.
      const t = 1.01 * GAIN_EPSILON_RAD;
      const out = map(s, fromAxisAngle(AXIS_X, t), state).q;
      expectImages(out, turnImages(AXIS_X, g * t));
      // From (sin(πg)·Y, cos πg) to (sin(gt/2)·X, cos(gt/2)): cos(Δ/2) = |cos(πg)·cos(gt/2)|; 180° for g = ½ and 3/2.
      const jump = 2 * Math.acos(Math.abs(Math.cos(Math.PI * g) * Math.cos((g * t) / 2)));
      expect(Math.abs(angleBetween(out, fromAxisAngle(AXIS_Y, g * 2 * Math.PI)) - jump)).toBeLessThan(1e-7);
      if (g !== 0.25) expect(jump).toBeCloseTo(Math.PI, 15); // cos(π/2) rounds to 6e−17, not 0
    }
    // A tilt with a part along the kept axis (its axis 10° from +X towards +Y, so u·Y > 0) is added about +Y whole:
    // the output turns about +Y by g·t and +Y does not tilt.
    const s = spec({ gain: 0.5 });
    const state = newMappingState();
    windY(s, state, 360);
    const b = 10 * DEG;
    const t = 0.9 * GAIN_EPSILON_RAD;
    const out = map(s, fromAxisAngle([Math.cos(b), Math.sin(b), 0], t), state).q;
    expectImages(out, aboutY(0.5 * (2 * Math.PI + t)));
  });
});

describe('mapping: near the swing–twist singularity (D-28)', () => {
  it('at a half turn at right angles to the axis the previous twist is kept; with no previous sample the twist is identity', () => {
    const halfX = quat(1, 0, 0, 0); // a half turn about +X: no twist about +Y is defined
    const halfXZ = quat(H, 0, H, 0); // a half turn about (1, 0, 1)/√2: +X → +Z, +Y → −Y, +Z → +X
    const halfXZImages: [Vec3, Vec3, Vec3] = [
      [0, 0, 1],
      [0, -1, 0],
      [1, 0, 0],
    ];
    for (const g of [1, 0.5]) {
      const state = newMappingState();
      expectImages(map(spec({ part: TWIST_Y, gain: g }), halfX, state).q, aboutY(0));
      map(spec({ part: TWIST_Y, gain: g }), fromAxisAngle(AXIS_Y, 30 * DEG), state);
      expectImages(map(spec({ part: TWIST_Y, gain: g }), halfXZ, state).q, aboutY(g * 30 * DEG));
      expectImages(map(spec({ part: TWIST_Y, gain: g }), neg(halfX), state).q, aboutY(g * 30 * DEG));
    }
    // The swing there is R ⊗ twist_prev⁻¹: at right angles to the axis, and swing ⊗ twist_prev = R.
    const state = newMappingState();
    expectImages(map(spec({ part: SWING_Y }), halfXZ, state).q, halfXZImages); // no previous twist: R itself
    const t30 = fromAxisAngle(AXIS_Y, 30 * DEG);
    map(spec({ part: SWING_Y }), mul(fromAxisAngle(AXIS_X, 10 * DEG), t30), state);
    const sw = map(spec({ part: SWING_Y }), halfXZ, state).q;
    expect(Math.abs(sw.y)).toBeLessThan(1e-15);
    expectImages(mul(sw, t30), halfXZImages);
  });

  it('within TWIST_EPSILON_RAD of that half turn the previous twist is kept, for the axis lock, the swing and the twist value', () => {
    // R = Exp(φ·X) ⊗ Exp(ψ·Y) has the twist ψ about +Y and lies d = π − φ from the half turn about +X:
    // |(v·Y, w)| = cos(φ/2) = sin(d/2). The previous sample turned ψ0 about +Y.
    const psi0 = 30 * DEG;
    const psi = 50 * DEG;
    for (const [f, kept] of [
      [0.99, true],
      [1.01, false],
    ] as const) {
      const phi = Math.PI - f * TWIST_EPSILON_RAD;
      const r = mul(fromAxisAngle(AXIS_X, phi), fromAxisAngle(AXIS_Y, psi));
      const lock = spec({ part: TWIST_Y });
      const swing = spec({ part: SWING_Y });
      const value = spec({ value: defaultValueSpec('twist', cfg) }); // the twist value of the full rotation
      const sl = newMappingState();
      const ss = newMappingState();
      const sv = newMappingState();
      map(lock, fromAxisAngle(AXIS_Y, psi0), sl);
      map(swing, fromAxisAngle(AXIS_Y, psi0), ss);
      map(value, fromAxisAngle(AXIS_Y, psi0), sv);
      const twistUsed = kept ? psi0 : psi;
      expectImages(map(lock, r, sl).q, aboutY(twistUsed));
      expect(Math.abs(map(value, r, sv).value! - (twistUsed + Math.PI) / (2 * Math.PI))).toBeLessThan(1e-14);
      // The swing is R ⊗ Exp(−ψ_used·Y): first Exp((ψ − ψ_used)·Y), then the turn of φ about +X.
      const sw = map(swing, r, ss).q;
      for (const v of [AXIS_X, AXIS_Y, AXIS_Z]) nearV(rotate(sw, v), turn(AXIS_X, phi, turn(AXIS_Y, psi - twistUsed, v)));
    }
  });

  it('a pod tipping through upside down with 0.02° rms noise: the axis lock, the swing and the twist value stay within 1°', () => {
    // Tipping about +X through 180°; the twist about +Y is 0 throughout. The noise (σ = 0.02°/√3 per axis) moves
    // (v·Y, w) by σ/2 in each part, which turns the twist by about 2σ/d at a distance d from the half turn, and at d = 0
    // makes it arbitrary (without the band: jumps of 180°). Largest at the edge of the band, d = TWIST_EPSILON_RAD: a jump
    // between two samples has σ = 2√2·σ_ν/d = 0.163° per axis, and 1° is 6.1 of those (measured: 0.50° here, 0.60°
    // over ten times the seeds).
    const lock = spec({ part: TWIST_Y });
    const swing = spec({ part: SWING_Y });
    const value = spec({ value: defaultValueSpec('twist', cfg) }); // the twist value of the full rotation
    const run = (anglesDeg: number[], rng: Rng): number => {
      const sl = newMappingState();
      const ss = newMappingState();
      const sv = newMappingState();
      let bad = 0;
      let prev: { lock: Quat; swing: Quat; truth: Quat } | undefined;
      for (const a of anglesDeg) {
        const truth = fromAxisAngle(AXIS_X, a * DEG);
        const q = mul(truth, noise(rng, 0.02));
        const l = map(lock, q, sl);
        const s = map(swing, q, ss).q;
        const v = map(value, q, sv).value!;
        // The axis lock's output is a twist about +Y: its angle is its error. The value 0.5 is a twist of 0. The swing
        // is the tip itself.
        bad = Math.max(bad, angleOf(l.q), Math.abs(v - 0.5) * 2 * Math.PI, angleBetween(s, truth));
        if (prev) {
          bad = Math.max(bad, angleBetween(l.q, prev.lock), Math.abs(angleBetween(s, prev.swing) - angleBetween(truth, prev.truth)));
        }
        prev = { lock: l.q, swing: s, truth };
      }
      return bad / DEG;
    };
    let worstDeg = 0;
    for (const rate of [0.05, 0.3, 1, 2.8125]) {
      for (const phase of [0, 0.013, 0.4, 1.3]) {
        for (let seed = 1; seed <= 12; seed++) worstDeg = Math.max(worstDeg, run(range(150 + phase, 210, rate), makeRng(seed)));
      }
    }
    // At rest exactly upside down for 2 s.
    for (let seed = 1; seed <= 20; seed++) worstDeg = Math.max(worstDeg, run([...range(150, 180, 2.8125), ...new Array<number>(64).fill(180)], makeRng(seed)));
    expect(worstDeg).toBeLessThan(1);
  });
});

describe('mapping: the state', () => {
  it('a reset forgets the branch, the unwrapped twist, the kept twist and the kept twist value', () => {
    const s = spec({ gain: 0.5 });
    const state = newMappingState();
    windY(s, state, 270);
    expectImages(map(s, fromAxisAngle(AXIS_Y, 270 * DEG), state).q, aboutY(135 * DEG)); // the continued branch
    resetMappingState(state);
    expectImages(map(s, fromAxisAngle(AXIS_Y, 270 * DEG), state).q, aboutY(-45 * DEG)); // principal: −90°, halved

    const t = spec({ part: TWIST_Y, gain: 0.5 });
    const state2 = newMappingState();
    windY(t, state2, 400);
    expectImages(map(t, fromAxisAngle(AXIS_Y, 400 * DEG), state2).q, aboutY(200 * DEG));
    resetMappingState(state2);
    expectImages(map(t, quat(1, 0, 0, 0), state2).q, aboutY(0)); // no kept twist any more: identity
    expectImages(map(t, fromAxisAngle(AXIS_Y, 400 * DEG), state2).q, aboutY(20 * DEG)); // principal: 40°, halved

    const v = spec({ value: defaultValueSpec('twist', cfg) });
    const state3 = newMappingState();
    expect(map(v, fromAxisAngle(AXIS_Y, 90 * DEG), state3).value).toBeCloseTo(0.75, 15);
    expect(map(v, quat(1, 0, 0, 0), state3).value).toBeCloseTo(0.75, 15); // no twist: the last one again
    resetMappingState(state3);
    expect(map(v, quat(1, 0, 0, 0), state3).value).toBe(0.5); // forgotten: 0
  });

  it('the state shares no object with an input or an output: overwriting both after every sample changes nothing', () => {
    // Every rotation the state remembers: the kept twist (the axis lock hands the twist it keeps on as its output, also
    // at the singularity), the branch of the log, and the speed baseline (the mapping that changes nothing hands the
    // input itself on as its output).
    const specs: MappingSpec[] = [
      spec({ value: defaultValueSpec('speed', cfg) }),
      spec({ part: TWIST_Y, value: defaultValueSpec('energy', cfg) }),
      spec({ part: TWIST_Y, gain: 0.5, value: defaultValueSpec('twist', cfg) }),
      spec({ part: SWING_Y, clampRad: 1, value: defaultValueSpec('speed', cfg) }),
      spec({ gain: 0.5, value: defaultValueSpec('energy', cfg) }),
      spec({ gain: 0, value: defaultValueSpec('tilt', cfg) }),
    ];
    const poses: Quat[] = [];
    for (let i = 0; i < 24; i++) poses.push(mul(fromAxisAngle(AXIS_X, 0.1 * i), fromAxisAngle(AXIS_Y, 0.4 * i)));
    poses.push(quat(1, 0, 0, 0), quat(H, 0, H, 0), quat(1, 0, 0, 0), fromAxisAngle(AXIS_Y, 1), quat(0, 0, 1, 0), quat(0, 0, 1, 0));
    const bitsOf = (o: MappingOutput): string[] => [o.q.x, o.q.y, o.q.z, o.q.w, o.value].map(bits);
    for (const s of specs) {
      const run = (overwrite: boolean): string[][] => {
        const state = newMappingState();
        return poses.map((p, i) => {
          const input: MappingInput = { q: { ...p }, fresh: i % 5 !== 4, dtS: 1 / 32 };
          const out = applyMapping(s, input, state, cfg);
          const row = bitsOf(out);
          if (overwrite) {
            Object.assign(out.q, { x: 0.5, y: 0.5, z: 0.5, w: 0.5 });
            Object.assign(input.q, { x: 0, y: 0, z: 0.6, w: 0.8 });
          }
          return row;
        });
      };
      expect(run(true)).toEqual(run(false));
    }
  });
});

/**
 * The values fixture: M_k = Exp(ψ_k·Y) ⊗ Exp(β·X), a turn about +Y at ω while tilted by β = 40°. Its twist about +Y is
 * ψ_k, its tilt of +Y is β, and M_k ⊗ M_{k−1}⁻¹ = Exp((ψ_k − ψ_{k−1})·Y), so its speed is ω: π rad/s up to sample
 * STEP_K, then 2π rad/s.
 */
interface Row {
  input: MappingInput;
  /** The twist angle about +Y, unwrapped, rad. */
  psi: number;
  /** The speed of the newest interval, rad/s; null before the first interval. */
  omega: number | null;
  /** The sample time of the newest fresh sample, s. */
  t: number;
}
const BETA = 40 * DEG;
const FIXTURE: MappingDefaults = { speedMaxRadS: 8, energyTauS: 0.25, energyMaxRad2S2: 64 };
const STEP_K = 12;

function fixture(): { rows: Row[]; tStep: number } {
  const pose = (psi: number): Quat => mul(fromAxisAngle(AXIS_Y, psi), fromAxisAngle(AXIS_X, BETA));
  const dts = [1 / 32, 1 / 64, 3 / 64, 1 / 32]; // irregular intervals on the sample timeline, s
  let psi = 150 * DEG; // never exactly on ±π: 150° + n·2.8125°
  let t = 0;
  let tStep = NaN;
  const rows: Row[] = [{ input: { q: pose(psi), fresh: true, dtS: null }, psi, omega: null, t }];
  for (let k = 1; k <= 40; k++) {
    const dt = dts[k % 4];
    const omega = k <= STEP_K ? Math.PI : 2 * Math.PI;
    psi += omega * dt;
    t += dt;
    if (k === STEP_K) tStep = t;
    const row: Row = { input: { q: pose(psi), fresh: true, dtS: dt }, psi, omega, t };
    rows.push(row);
    // A held frame every fifth sample: the radio repeats the sample (Δt 0).
    if (k % 5 === 0) rows.push({ ...row, input: { q: row.input.q, fresh: false, dtS: 0 } });
  }
  return { rows, tStep };
}

/** The principal value in (−π, π]. */
function wrapPi(a: number): number {
  return a - 2 * Math.PI * Math.ceil((a - Math.PI) / (2 * Math.PI));
}

/**
 * The fixture's energy, closed form: π² from the first speed on (the first speed², assumption D-29), and after the step
 * E − 4π² shrinks by exp(−Δt/τ) at each sample (α = 1 − exp(−Δt/τ)): 4π² + (π² − 4π²)·exp(−(t − t_step)/τ).
 */
function fixtureEnergy(t: number, tStep: number): number {
  const w1 = Math.PI ** 2;
  const w2 = 4 * Math.PI ** 2;
  return t <= tStep ? w1 : w2 + (w1 - w2) * Math.exp(-(t - tStep) / FIXTURE.energyTauS);
}

function runValues(value: ValueSpec, rows: Row[], s: Partial<MappingSpec> = {}): (number | undefined)[] {
  const state = newMappingState();
  return rows.map((r) => applyMapping(spec({ ...s, value }), r.input, state, FIXTURE).value);
}

describe('mapping: values (D-29)', () => {
  it('defaultValueSpec: axis +Y, scale 1; twist −π..π, tilt 0..π, speed and energy 0 to the configured top', () => {
    expect(defaultValueSpec('twist', cfg)).toEqual({ kind: 'twist', axis: [0, 1, 0], min: -Math.PI, max: Math.PI, scale: 1 });
    expect(defaultValueSpec('tilt', cfg)).toEqual({ kind: 'tilt', axis: [0, 1, 0], min: 0, max: Math.PI, scale: 1 });
    expect(defaultValueSpec('speed', FIXTURE)).toEqual({ kind: 'speed', axis: [0, 1, 0], min: 0, max: 8, scale: 1 });
    expect(defaultValueSpec('energy', FIXTURE)).toEqual({ kind: 'energy', axis: [0, 1, 0], min: 0, max: 64, scale: 1 });
    expect(defaultValueSpec('speed', cfg).max).toBe(cfg.speedMaxRadS);
    expect(defaultValueSpec('energy', cfg).max).toBe(cfg.energyMaxRad2S2);
    // Each call gives its own axis.
    const a = defaultValueSpec('tilt', cfg);
    a.axis[0] = 5;
    expect(defaultValueSpec('tilt', cfg).axis).toEqual([0, 1, 0]);
  });

  it('a deterministic fixture: a known motion gives known twist, tilt, speed and energy, in 0–1 and 0–127', () => {
    const { rows, tStep } = fixture();
    // twist about +Y: ψ, wrapped; the default range −π..π gives (ψ + π)/2π.
    const twist = runValues(defaultValueSpec('twist', FIXTURE), rows);
    // tilt of +Y: β = 40°, on 0..60° and 0–127: 40/60 · 127.
    const tilt = runValues({ kind: 'tilt', axis: [0, 1, 0], min: 0, max: 60 * DEG, scale: 127 }, rows);
    // speed on 0..8 rad/s and 0–127: ω/8 · 127.
    const speed = runValues({ kind: 'speed', axis: [0, 1, 0], min: 0, max: 8, scale: 127 }, rows);
    // speed on 0..4 rad/s: π/4, then 2π saturates at 1.
    const fast = runValues({ kind: 'speed', axis: [0, 1, 0], min: 0, max: 4, scale: 1 }, rows);
    // energy on 0..64 (rad/s)²: E/64.
    const energy = runValues(defaultValueSpec('energy', FIXTURE), rows);
    rows.forEach((row, i) => {
      expect(Math.abs(twist[i]! - (wrapPi(row.psi) + Math.PI) / (2 * Math.PI))).toBeLessThan(1e-12);
      expect(Math.abs(tilt[i]! - (40 / 60) * 127)).toBeLessThan(1e-10);
      if (row.omega === null) {
        // the first sample: no interval yet
        expect([speed[i], fast[i], energy[i]]).toEqual([undefined, undefined, undefined]);
        return;
      }
      expect(Math.abs(speed[i]! - (row.omega / 8) * 127)).toBeLessThan(1e-10);
      expect(Math.abs(fast[i]! - Math.min(row.omega / 4, 1))).toBeLessThan(1e-12);
      expect(Math.abs(energy[i]! - fixtureEnergy(row.t, tStep) / 64)).toBeLessThan(1e-12);
      if (!row.input.fresh) {
        // a held frame: the last value again, exactly
        expect([speed[i], energy[i]]).toEqual([speed[i - 1], energy[i - 1]]);
      }
    });
    // The fixture really did wrap the twist, saturate, and move the energy most of the way to (2π)².
    expect(Math.min(...twist.map(Number))).toBeLessThan(0.1);
    expect(Math.max(...twist.map(Number))).toBeGreaterThan(0.9);
    expect(fast[rows.length - 1]).toBe(1);
    expect(energy[rows.length - 1]! * 64).toBeGreaterThan(0.95 * 4 * Math.PI ** 2);
  });

  it('twist wraps at ±π: the principal value in (−π, π], the same for q and −q', () => {
    const s = spec({ value: defaultValueSpec('twist', cfg) });
    for (const q of [quat(0, 1, 0, 0), quat(0, -1, 0, 0), neg(quat(0, 1, 0, 0))]) expect(map(s, q).value).toBe(1); // +π
    expect(map(s, IDENTITY).value).toBe(0.5);
    expect(map(s, fromAxisAngle(AXIS_Y, 181 * DEG)).value).toBeCloseTo(1 / 360, 12); // −179°
    expect(map(s, neg(fromAxisAngle(AXIS_Y, 181 * DEG))).value).toBeCloseTo(1 / 360, 12);
    expect(map(s, fromAxisAngle(AXIS_Y, 179 * DEG)).value).toBeCloseTo(359 / 360, 12);
    // about another axis: only the turn about it counts
    const sx = spec({ value: { kind: 'twist', axis: [1, 0, 0], min: -Math.PI, max: Math.PI, scale: 127 } });
    const r = mul(fromAxisAngle(AXIS_Z, 25 * DEG), fromAxisAngle(AXIS_X, -90 * DEG)); // a swing ⊗ a twist of −90° about +X
    expect(map(sx, r).value).toBeCloseTo((90 / 360) * 127, 10);
  });

  it('where M has no twist about the value axis, the last twist is sent again; with none, 0', () => {
    const s = spec({ value: defaultValueSpec('twist', cfg) });
    const state = newMappingState();
    expect(map(s, quat(1, 0, 0, 0), state).value).toBe(0.5); // a half turn about +X, nothing before: twist 0
    expect(map(s, fromAxisAngle(AXIS_Y, 90 * DEG), state).value).toBeCloseTo(0.75, 15);
    expect(map(s, quat(H, 0, H, 0), state).value).toBeCloseTo(0.75, 15);
  });

  it('tilt is the angle between the axis and its image: 0..π', () => {
    const s = spec({ value: defaultValueSpec('tilt', cfg) });
    expect(map(s, IDENTITY).value).toBe(0);
    expect(map(s, fromAxisAngle(AXIS_Y, 2)).value).toBeLessThan(1e-15); // a turn about the axis does not tilt it
    expect(map(s, quat(1, 0, 0, 0)).value).toBe(1); // +Y upside down: π
    expect(map(s, fromAxisAngle(AXIS_X, 90 * DEG)).value).toBeCloseTo(0.5, 15);
    expect(map(s, fromAxisAngle([1, 0, 1], 60 * DEG)).value).toBeCloseTo(1 / 3, 15);
    const sx = spec({ value: { kind: 'tilt', axis: [1, 0, 0], min: 0, max: Math.PI, scale: 127 } });
    expect(map(sx, fromAxisAngle(AXIS_Z, -30 * DEG)).value).toBeCloseTo(127 / 6, 12);
  });

  it('speed and energy are unavailable until two fresh samples exist after a reset; a held frame sends the last value again', () => {
    for (const kind of ['speed', 'energy'] as const) {
      const s = spec({ value: defaultValueSpec(kind, FIXTURE) });
      const state = newMappingState();
      const q1 = fromAxisAngle(AXIS_Y, 0.1);
      expect(map(s, IDENTITY, state, false, 0).value).toBeUndefined(); // a held frame before any sample
      expect(map(s, IDENTITY, state, true, null).value).toBeUndefined(); // the first: a baseline only
      expect(map(s, IDENTITY, state, false, 0).value).toBeUndefined(); // held: still one sample
      const v = map(s, q1, state, true, 0.05).value; // the second: 0.1 rad in 0.05 s, 2 rad/s
      expect(v).toBeCloseTo(kind === 'speed' ? 2 / 8 : 4 / 64, 12);
      // A held frame sends the last value again, whatever its q and Δt, and moves no baseline.
      for (const dtS of [0, 0.05, null]) expect(map(s, fromAxisAngle(AXIS_Y, 1), state, false, dtS).value).toBe(v);
      expect(map(s, fromAxisAngle(AXIS_Y, 0.2), state, true, 0.05).value).toBeCloseTo(v!, 12); // from q1: 2 rad/s again
      resetMappingState(state);
      expect(map(s, q1, state, true, 0.05).value).toBeUndefined(); // forgotten: a baseline again
      expect(map(s, fromAxisAngle(AXIS_Y, 0.2), state, true, 0.05).value).toBeCloseTo(v!, 12);
    }
    // Twist and tilt need no history: defined from the first sample.
    for (const kind of ['twist', 'tilt'] as const) {
      expect(map(spec({ value: defaultValueSpec(kind, cfg) }), IDENTITY, newMappingState(), true, null).value).toBeDefined();
    }
  });

  it('a fresh sample with no interval (Δt null) moves only the baseline; one with no time passed (Δt 0) is measured with the next', () => {
    const s = spec({ value: { kind: 'speed', axis: [0, 1, 0], min: 0, max: 10, scale: 1 } });
    const state = newMappingState();
    const at = (deg: number): Quat => fromAxisAngle(AXIS_Y, deg * DEG);
    expect(map(s, at(0), state, true, null).value).toBeUndefined();
    expect(map(s, at(10), state, true, 0.1).value).toBeCloseTo((10 * DEG) / 0.1 / 10, 12);
    const last = map(s, at(30), state, true, null).value; // a new baseline at 30°, the speed unchanged
    expect(last).toBeCloseTo((10 * DEG) / 0.1 / 10, 12);
    expect(map(s, at(50), state, true, 0).value).toBe(last); // the same instant: nothing yet
    // 0.1 s after that instant: from the baseline at 30° to 80°, 50° in 0.1 s.
    expect(map(s, at(80), state, true, 0.1).value).toBeCloseTo((50 * DEG) / 0.1 / 10, 12);
  });

  it('an interval too short to divide by counts as no time passed: the energy is never poisoned', () => {
    const s = spec({ value: { kind: 'energy', axis: [0, 1, 0], min: 0, max: 100, scale: 1 } });
    const state = newMappingState();
    map(s, IDENTITY, state, true, null);
    expect(map(s, fromAxisAngle(AXIS_Y, 0.1), state, true, 0.05).value).toBeCloseTo(4 / 100, 12); // 2 rad/s: E = 4
    // 0.1 rad in 5e−324 s is an infinite speed: skipped, the baseline stays at 0.1 rad.
    expect(map(s, fromAxisAngle(AXIS_Y, 0.2), state, true, 5e-324).value).toBeCloseTo(4 / 100, 12);
    // From the baseline at 0.1 rad: 0.2 rad in 0.1 s, 2 rad/s again, and E stays 4.
    expect(map(s, fromAxisAngle(AXIS_Y, 0.3), state, true, 0.1).value).toBeCloseTo(4 / 100, 12);
  });

  it('values saturate: below min gives 0, above max the scale, always finite', () => {
    const speed = spec({ value: { kind: 'speed', axis: [0, 1, 0], min: 1, max: 2, scale: 127 } });
    for (const [radS, expected] of [
      [0.5, 0],
      [1.5, 63.5],
      [3, 127],
    ]) {
      const state = newMappingState();
      map(speed, IDENTITY, state, true, null);
      expect(map(speed, fromAxisAngle(AXIS_Y, radS * 0.1), state, true, 0.1).value).toBeCloseTo(expected, 10);
    }
    const tilt = spec({ value: { kind: 'tilt', axis: [0, 1, 0], min: 30 * DEG, max: 60 * DEG, scale: 1 } });
    expect(map(tilt, IDENTITY).value).toBe(0);
    expect(map(tilt, fromAxisAngle(AXIS_X, 45 * DEG)).value).toBeCloseTo(0.5, 12);
    expect(map(tilt, fromAxisAngle(AXIS_X, 90 * DEG)).value).toBe(1);
  });

  it('values read the rotation after the gain and the clamp, before the offset, and ignore the filter’s ω', () => {
    const offset = fromAxisAngle(AXIS_Z, 90 * DEG); // would tilt +Y by 90° if it were read
    // tilt: 60° about +X clamped to 30°.
    const tilt = spec({ clampRad: 30 * DEG, offset, value: defaultValueSpec('tilt', cfg) });
    expect(map(tilt, fromAxisAngle(AXIS_X, 60 * DEG)).value).toBeCloseTo(30 / 180, 14);
    // twist: axis lock about +Y and gain ½ of a 100° twist under a swing: 50°.
    const twist = spec({ part: TWIST_Y, gain: 0.5, offset, value: defaultValueSpec('twist', cfg) });
    const r = mul(fromAxisAngle(AXIS_X, 20 * DEG), fromAxisAngle(AXIS_Y, 100 * DEG));
    expect(map(twist, r).value).toBeCloseTo(230 / 360, 14);
    // speed: gain ½ halves it; ω from the filter is not used.
    const speed = spec({ gain: 0.5, offset, value: { kind: 'speed', axis: [0, 1, 0], min: 0, max: 1, scale: 1 } });
    const state = newMappingState();
    applyMapping(speed, { q: IDENTITY, fresh: true, dtS: null, omega: [100, 0, 0] }, state, cfg);
    const out = applyMapping(speed, { q: fromAxisAngle(AXIS_Y, 0.1), fresh: true, dtS: 0.1, omega: [100, 0, 0] }, state, cfg);
    expect(out.value).toBeCloseTo(0.5, 12);
  });
});

/** The bits of a number, so that a comparison sees −0, +0 and every last digit. */
function bits(x: number | undefined): string {
  return x === undefined ? 'undefined' : new BigUint64Array(new Float64Array([x]).buffer)[0].toString(16);
}

describe('mapping: every input', () => {
  it('never throws, never changes its inputs, and returns unit quaternions and finite values in 0..scale', () => {
    const rng = makeRng(3);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng.next() * xs.length)];
    const randUnit = (): Vec3 => unit([rng.gauss(), rng.gauss(), rng.gauss()]);
    const randQ = (): Quat => normalize(quat(rng.gauss(), rng.gauss(), rng.gauss(), rng.gauss()));
    const special: Quat[] = [
      IDENTITY,
      quat(0, 0, 0, -1),
      quat(1, 0, 0, 0),
      quat(0, 1, 0, 0),
      quat(0, 0, 1, 0),
      quat(H, 0, H, 0),
      quat(0.6, 0.8, 0, 0),
      neg(quat(0, 1, 0, 0)),
      fromAxisAngle(AXIS_Y, 2 * Math.PI - 1e-3),
      fromAxisAngle(AXIS_Y, 1e-9),
      exp([1e-300, 0, 0]),
      quat(-0.6e-308, -0.8e-308, 0, 1),
    ];
    const problems: string[] = [];
    let worstNorm = 0;
    for (let trial = 0; trial < 300; trial++) {
      const axis = rng.next() < 0.5 ? ([0, 1, 0] as Vec3) : randUnit();
      const lo = rng.gauss() * 3;
      const value: ValueSpec | null =
        rng.next() < 0.2 ? null : { kind: pick(VALUE_KINDS), axis: randUnit(), min: lo, max: lo + 1e-6 + rng.next() * 10, scale: pick([1, 127] as const) };
      const s: MappingSpec = Object.freeze({
        invert: rng.next() < 0.5,
        part: pick([{ kind: 'full' }, { kind: 'twist', axis }, { kind: 'swing', axis }] as const),
        gain: pick([0, 0.37, 0.5, 1, 1.5, 2, 3, 15.9, 16]),
        clampRad: pick([null, 1e-3, 0.5, Math.PI / 2, Math.PI]),
        offset: rng.next() < 0.5 ? quat(0, 0, 0, 1) : randQ(),
        value,
      });
      const state = newMappingState();
      let q = randQ();
      for (let i = 0; i < 40; i++) {
        const how = rng.next();
        // a special pose, a random one, a step of continuous motion (several turns in all), or the other sign
        q = how < 0.15 ? pick(special) : how < 0.3 ? randQ() : how < 0.9 ? normalize(mul(exp([rng.gauss() * 0.4, rng.gauss() * 0.4, rng.gauss() * 0.4]), q)) : neg(q);
        const fresh = rng.next() < 0.8;
        const dtS = fresh ? pick([null, 0, 1 / 32, 1e-9, 0.5, 5e-324]) : 0;
        const input: MappingInput = Object.freeze({ q: Object.freeze({ ...q }), fresh, dtS });
        const out = applyMapping(s, input, state, cfg);
        worstNorm = Math.max(worstNorm, Math.abs(norm(out.q) - 1));
        if (!(Math.abs(norm(out.q) - 1) < 1e-12)) problems.push(`output ${JSON.stringify(out.q)} at trial ${trial}`);
        if (value === null) {
          if ('value' in out) problems.push(`a value without a value spec at trial ${trial}`);
        } else if ('value' in out && !(out.value! >= 0 && out.value! <= value.scale)) {
          problems.push(`value ${out.value} outside 0..${value.scale} at trial ${trial}`);
        }
      }
    }
    expect(problems).toEqual([]);
    expect(worstNorm).toBeLessThan(1e-12);
  });

  it('a rotation too small to divide by keeps every output finite: a half turn, then 1e−308 rad the opposite way, at gain ½', () => {
    // v_prev = π·e, and the sample θ·u with u = −e. Its two nearest branches tie to rounding: θ·u is π + θ from v_prev,
    // (θ − 2π)·u is π − θ. The second scales v0 by (θ − 2π)/θ, which overflows for θ below 3.5e−308.
    for (const [first, tiny] of [
      [quat(0.6, 0.8, 0, 0), quat(-0.6e-308, -0.8e-308, 0, 1)],
      [quat(0.6, 0.8, 0, 0), quat(-0.6e-320, -0.8e-320, 0, 1)],
      [quat(H, H, 0, 0), quat(-1e-315, -1e-315, 0, 1)],
    ]) {
      const s = spec({ gain: 0.5 });
      const state = newMappingState();
      map(s, first, state);
      let prev = map(s, tiny, state).q;
      expect(Math.abs(norm(prev) - 1)).toBeLessThan(1e-15);
      // The sample's own axis u: a subnormal keeps only a few bits of its direction (0.6e−320 is 1214 steps of 5e−324,
      // 2e−4 rad from e), so it is read from its vector part scaled by 2¹⁰⁰⁰, which is exact.
      const own = unit([tiny.x * 2 ** 1000, tiny.y * 2 ** 1000, tiny.z * 2 ** 1000]);
      // Either tie: identity (k = 0), or (θ − 2π)·u halved, a half turn about u (k = −1).
      expect(Math.min(angleOf(prev), angleBetween(prev, quat(own[0], own[1], own[2], 0)))).toBeLessThan(1e-12);
      // Nothing is carried on: a turn about +Y of ε/10 a sample moves the output by ε/20 a sample, on either branch
      // (on the first winding, or inside ε of the full turn about e, where the kept axis takes the turn's angle).
      const step = GAIN_EPSILON_RAD / 10;
      for (let i = 1; i <= 5; i++) {
        const out = map(s, fromAxisAngle(AXIS_Y, i * step), state).q;
        expect(Math.abs(norm(out) - 1)).toBeLessThan(1e-15);
        expect(Math.abs(angleBetween(out, prev) - 0.5 * step)).toBeLessThan(1e-12);
        prev = out;
      }
    }
  });

  it('the same samples give the same outputs, bit for bit, and two states never interfere', () => {
    const rng = makeRng(29);
    let q = IDENTITY;
    const inputs: MappingInput[] = [];
    for (let i = 0; i < 400; i++) {
      q = normalize(mul(exp([rng.gauss() * 0.05, 0.15 + rng.gauss() * 0.05, rng.gauss() * 0.05]), q)); // turning about +Y
      const fresh = rng.next() < 0.85;
      inputs.push({ q, fresh, dtS: fresh ? 1 / 32 : 0 });
    }
    const a = spec({ gain: 0.5, value: defaultValueSpec('energy', cfg) });
    const b = spec({ part: TWIST_Y, gain: 1.5, clampRad: 3, value: defaultValueSpec('twist', cfg) });
    const flat = (o: MappingOutput): string[] => [o.q.x, o.q.y, o.q.z, o.q.w, o.value].map(bits);
    const runA = (): string[][] => {
      const state = newMappingState();
      return inputs.map((x) => flat(applyMapping(a, x, state, cfg)));
    };
    const alone = runA();
    expect(runA()).toEqual(alone);
    const sa = newMappingState();
    const sb = newMappingState();
    const interleaved = inputs.map((x) => {
      applyMapping(b, x, sb, cfg);
      return flat(applyMapping(a, x, sa, cfg));
    });
    expect(interleaved).toEqual(alone);
  });
});
