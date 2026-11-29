import { describe, expect, it } from 'vitest';
import {
  AXIS_X,
  AXIS_Y,
  AXIS_Z,
  DEG,
  IDENTITY,
  angleBetween,
  angleOf,
  conj,
  exp,
  fromAxisAngle,
  log,
  mul,
  neg,
  norm,
  normalize,
  pow,
  rotate,
  shortestArc,
  slerp,
  swingTwist,
  tryNormalize,
  twist,
  twistAngle,
} from '../../src/core/quat.js';
import { makeRng } from '../../src/core/rng.js';
import type { Quat, Vec3 } from '../../src/core/types.js';

function near(a: Quat, b: Quat, eps = 1e-12): void {
  expect(Math.abs(a.x - b.x)).toBeLessThan(eps);
  expect(Math.abs(a.y - b.y)).toBeLessThan(eps);
  expect(Math.abs(a.z - b.z)).toBeLessThan(eps);
  expect(Math.abs(a.w - b.w)).toBeLessThan(eps);
}
function nearV(a: Vec3, b: Vec3, eps = 1e-12): void {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(eps);
}
function randomUnit(r: ReturnType<typeof makeRng>): Quat {
  return normalize({ x: r.gauss(), y: r.gauss(), z: r.gauss(), w: r.gauss() });
}

describe('quaternion conventions (brief §4)', () => {
  it('is Hamilton: i ⊗ j = k', () => {
    near(mul({ x: 1, y: 0, z: 0, w: 0 }, { x: 0, y: 1, z: 0, w: 0 }), { x: 0, y: 0, z: 1, w: 0 });
  });

  it('is right-handed: a quarter turn about +Z takes +X to +Y', () => {
    nearV(rotate(fromAxisAngle(AXIS_Z, 90 * DEG), AXIS_X), AXIS_Y);
    nearV(rotate(fromAxisAngle(AXIS_X, 90 * DEG), AXIS_Y), AXIS_Z);
    nearV(rotate(fromAxisAngle(AXIS_Y, 90 * DEG), AXIS_Z), AXIS_X);
  });

  it('a ⊗ b applies b first, then a', () => {
    const a = fromAxisAngle(AXIS_Z, 90 * DEG);
    const b = fromAxisAngle(AXIS_X, 90 * DEG);
    // b takes +Y to +Z; a leaves +Z alone. The other order would take +Y to −X, then to −X.
    nearV(rotate(mul(a, b), AXIS_Y), AXIS_Z);
    nearV(rotate(mul(a, b), AXIS_Y), rotate(a, rotate(b, AXIS_Y)));
    const r = makeRng(7);
    for (let i = 0; i < 100; i++) {
      const p = randomUnit(r);
      const q = randomUnit(r);
      const v: Vec3 = [r.gauss(), r.gauss(), r.gauss()];
      nearV(rotate(mul(p, q), v), rotate(p, rotate(q, v)), 1e-10);
    }
  });

  it('the inverse of a unit quaternion is its conjugate', () => {
    const r = makeRng(3);
    for (let i = 0; i < 100; i++) {
      const q = randomUnit(r);
      near(mul(q, conj(q)), IDENTITY, 1e-12);
    }
  });

  it('normalises, and refuses zero', () => {
    expect(norm(normalize({ x: 0, y: 0, z: 0, w: 2 }))).toBe(1);
    expect(tryNormalize({ x: 0, y: 0, z: 0, w: 0 })).toBeNull();
    expect(tryNormalize({ x: NaN, y: 0, z: 0, w: 1 })).toBeNull();
    expect(() => normalize({ x: 0, y: 0, z: 0, w: 0 })).toThrow();
  });

  it('q and −q are the same rotation; shortestArc picks the nearer sign', () => {
    const q = fromAxisAngle(AXIS_Y, 100 * DEG);
    expect(angleBetween(q, neg(q))).toBeLessThan(1e-12);
    expect(shortestArc(neg(q), q)).toEqual(q);
    expect(shortestArc(q, q)).toBe(q);
  });

  it('slerp takes the shortest arc and is uniform in angle', () => {
    const a = IDENTITY;
    const b = fromAxisAngle(AXIS_Z, 90 * DEG);
    near(slerp(a, b, 0.5), fromAxisAngle(AXIS_Z, 45 * DEG));
    near(slerp(a, neg(b), 0.5), fromAxisAngle(AXIS_Z, 45 * DEG));
    near(slerp(a, b, 0), a);
    near(slerp(a, b, 1), b);
    // nearly equal inputs do not divide by zero
    const c = fromAxisAngle(AXIS_Z, 1e-9);
    expect(norm(slerp(a, c, 0.3))).toBeCloseTo(1, 12);
  });

  it('log and exp are inverses, including near zero', () => {
    const r = makeRng(11);
    for (let i = 0; i < 200; i++) {
      const q = randomUnit(r);
      const back = exp(log(q));
      near(shortestArc(back, q), q, 1e-12);
    }
    nearV(log(IDENTITY), [0, 0, 0]);
    near(exp([0, 0, 0]), IDENTITY);
    for (const angle of [1e-12, 1e-9, 1e-7, 1e-5]) {
      const v = log(fromAxisAngle([1, 2, 3], angle));
      expect(Math.hypot(...v)).toBeCloseTo(angle, 15);
    }
    nearV(log(fromAxisAngle(AXIS_X, 0.5)), [0.5, 0, 0]);
  });

  it('log takes the shortest arc: 270° about Z is −90° about Z', () => {
    nearV(log(fromAxisAngle(AXIS_Z, 270 * DEG)), [0, 0, -90 * DEG], 1e-12);
  });

  it('pow scales the angle', () => {
    near(pow(fromAxisAngle(AXIS_Y, 60 * DEG), 0.5), fromAxisAngle(AXIS_Y, 30 * DEG));
    near(pow(fromAxisAngle(AXIS_Y, 60 * DEG), 2), fromAxisAngle(AXIS_Y, 120 * DEG));
    near(pow(fromAxisAngle(AXIS_Y, 60 * DEG), 0), IDENTITY);
  });

  it('angleOf is the rotation angle, 0..π', () => {
    expect(angleOf(fromAxisAngle(AXIS_X, 30 * DEG))).toBeCloseTo(30 * DEG, 12);
    expect(angleOf(fromAxisAngle(AXIS_X, 330 * DEG))).toBeCloseTo(30 * DEG, 12);
    expect(angleOf(IDENTITY)).toBe(0);
  });

  it('twist about an axis: normalise (w, (v·u)u); swing ⊗ twist rebuilds q', () => {
    const tw = fromAxisAngle(AXIS_Z, 40 * DEG);
    const sw = fromAxisAngle([1, 1, 0], 25 * DEG);
    const q = mul(sw, tw);
    const d = swingTwist(q, AXIS_Z);
    near(d.twist, tw, 1e-12);
    near(d.swing, sw, 1e-12);
    near(mul(d.swing, d.twist), q, 1e-12);
    expect(twistAngle(q, AXIS_Z)).toBeCloseTo(40 * DEG, 12);
    expect(twistAngle(neg(q), AXIS_Z)).toBeCloseTo(40 * DEG, 12);
    // the swing axis is at right angles to the twist axis
    expect(Math.abs(d.swing.z)).toBeLessThan(1e-12);
  });

  it('twist is identity when it is undefined (a half turn about a perpendicular axis)', () => {
    near(twist(fromAxisAngle(AXIS_X, Math.PI), AXIS_Z), IDENTITY);
  });

  it('heading in the pod frame: ψ = 2·atan2(qz, qw)', () => {
    const q = fromAxisAngle(AXIS_Z, 33 * DEG);
    expect(2 * Math.atan2(q.z, q.w)).toBeCloseTo(twistAngle(q, AXIS_Z), 12);
  });
});
