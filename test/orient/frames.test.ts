import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/core/config.js';
import { AXIS_X, AXIS_Y, AXIS_Z, DEG, angleBetween, conj, fromAxisAngle, mul, norm, rotate } from '../../src/core/quat.js';
import { makeRng } from '../../src/core/rng.js';
import type { PodRec, PodSample, Quat, Vec3 } from '../../src/core/types.js';
import { FrameMapper, POD_TO_APP, applyMap, checkMap, det3 } from '../../src/orient/frames.js';
import { createRegistration } from '../../src/orient/register.js';
import { createZero } from '../../src/orient/zero.js';

const base = loadConfig().config.orient;

function sample(q: Quat, name = 'LeftHand', id = 5): PodSample {
  const rec: PodRec = { kind: 'pod', id, name, batt: 1, q, count: 0, ms: 0, tArrivalNs: 42n };
  return { rec, held: false, gap: 0, restart: false, status: 'fresh' };
}
const mapVec = (m: number[][], v: Vec3): Vec3 => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
];

describe('the app-frame map (brief §2.7)', () => {
  it('is (x, y, z, w)_pod → (y, z, x, w)_app', () => {
    expect(applyMap(POD_TO_APP, { x: 1, y: 2, z: 3, w: 4 })).toEqual({ x: 2, y: 3, z: 1, w: 4 });
    expect(base.podToApp).toEqual(POD_TO_APP);
  });

  it('has determinant +1, and takes pod +Z (up) to app +Y (up)', () => {
    expect(det3(POD_TO_APP)).toBe(1);
    expect(mapVec(POD_TO_APP, AXIS_Z)).toEqual(AXIS_Y);
    expect(mapVec(POD_TO_APP, AXIS_X)).toEqual(AXIS_Z);
    expect(mapVec(POD_TO_APP, AXIS_Y)).toEqual(AXIS_X);
  });

  it('a turn about pod up becomes the same turn about app up', () => {
    const q = applyMap(POD_TO_APP, fromAxisAngle(AXIS_Z, 30 * DEG));
    expect(angleBetween(q, fromAxisAngle(AXIS_Y, 30 * DEG))).toBeLessThan(1e-12);
  });

  it('is a change of basis: mapping the quaternion equals mapping the vectors it rotates', () => {
    const r = makeRng(5);
    for (let i = 0; i < 100; i++) {
      const q = fromAxisAngle([r.gauss(), r.gauss(), r.gauss()], r.next() * 3);
      const v: Vec3 = [r.gauss(), r.gauss(), r.gauss()];
      const a = rotate(applyMap(POD_TO_APP, q), mapVec(POD_TO_APP, v));
      const b = mapVec(POD_TO_APP, rotate(q, v));
      for (let k = 0; k < 3; k++) expect(a[k]).toBeCloseTo(b[k], 12);
    }
  });

  it('keeps products: map(a ⊗ b) = map(a) ⊗ map(b)', () => {
    const a = fromAxisAngle([1, 2, 3], 0.7);
    const b = fromAxisAngle([-2, 1, 0.5], 1.9);
    expect(angleBetween(applyMap(POD_TO_APP, mul(a, b)), mul(applyMap(POD_TO_APP, a), applyMap(POD_TO_APP, b)))).toBeLessThan(1e-12);
  });

  it('rejects mirrors and anything that is not a rotation', () => {
    expect(() => checkMap([[1, 0, 0], [0, 1, 0], [0, 0, -1]], 'm')).toThrow(/determinant \+1/);
    expect(() => checkMap([[0, 1, 0], [1, 0, 0], [0, 0, 1]], 'm')).toThrow(/mirror/);
    expect(() => checkMap([[2, 0, 0], [0, 1, 0], [0, 0, 1]], 'm')).toThrow(/orthonormal/);
    expect(() => checkMap([[1, 0], [0, 1]], 'm')).toThrow(/three rows/);
    expect(() => checkMap('nope', 'm')).toThrow();
    expect(checkMap([[1, 0, 0], [0, 0, -1], [0, 1, 0]], 'm')).toBeTruthy();
  });

  it('every signed permutation with determinant +1 is accepted, every one with −1 rejected', () => {
    const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    let ok = 0;
    for (const p of perms) {
      for (let signs = 0; signs < 8; signs++) {
        const m = [0, 1, 2].map((row) => [0, 1, 2].map((col) => (p[row] === col ? (signs & (1 << row) ? -1 : 1) : 0)));
        if (Math.abs(det3(m) - 1) < 1e-9) {
          checkMap(m, 'm');
          ok++;
        } else {
          expect(() => checkMap(m, 'm')).toThrow();
        }
      }
    }
    expect(ok).toBe(24);
  });
});

describe('FrameMapper', () => {
  it('normalises, maps, and keeps the name and the arrival time', () => {
    const fm = new FrameMapper(base);
    const o = fm.toApp(sample({ x: 0, y: 0, z: 2, w: 2 }))!;
    expect(o.name).toBe('LeftHand');
    expect(o.tArrivalNs).toBe(42n);
    expect(norm(o.qApp)).toBeCloseTo(1, 12);
    expect(angleBetween(o.qApp, fromAxisAngle(AXIS_Y, 90 * DEG))).toBeLessThan(1e-12);
  });

  it('drops a quaternion that cannot be normalised, and counts it', () => {
    const fm = new FrameMapper(base);
    expect(fm.toApp(sample({ x: 0, y: 0, z: 0, w: 0 }))).toBeNull();
    expect(fm.degenerate).toBe(1);
  });

  it('per-pod conjugate switch and map override', () => {
    const custom = [[1, 0, 0], [0, 0, -1], [0, 1, 0]];
    const fm = new FrameMapper({ ...base, pods: { LeftHand: { conjugate: true }, Head: { map: custom } } });
    const q = fromAxisAngle([1, 2, 3], 0.8);
    expect(angleBetween(fm.toApp(sample(q))!.qApp, applyMap(POD_TO_APP, conj(q)))).toBeLessThan(1e-12);
    expect(fm.toApp(sample(q, 'Head', 0))!.qApp).toEqual(applyMap(checkMap(custom, 'c'), q));
    expect(fm.toApp(sample(q, 'Spine', 1))!.qApp).toEqual(applyMap(POD_TO_APP, q));
  });

  it('rejects a mirror override and an unknown pod name', () => {
    expect(() => new FrameMapper({ ...base, pods: { Head: { map: [[1, 0, 0], [0, 1, 0], [0, 0, -1]] } } })).toThrow(/determinant/);
    expect(() => new FrameMapper({ ...base, pods: { Tail: {} } })).toThrow(/unknown pod/);
    expect(() => new FrameMapper({ ...base, podToApp: [[0, 1, 0], [1, 0, 0], [0, 0, 1]] })).toThrow(/mirror/);
  });

  it('the phone passes through, or takes the half turn about +Y: (x, y, z) → (−x, y, −z)', () => {
    const rec = { kind: 'phone' as const, q: { x: 0.1, y: 0.2, z: 0.3, w: 0.9273618495495703 }, pos: [1, 2, 3] as Vec3, tArrivalNs: 1n };
    const plain = new FrameMapper(base).phoneToApp(rec)!;
    expect(plain.q.x).toBeCloseTo(0.1, 12);
    expect(plain.pos).toEqual([1, 2, 3]);
    const turned = new FrameMapper({ ...base, phone: { halfTurnY: true } }).phoneToApp(rec)!;
    expect(turned.q.x).toBeCloseTo(-0.1, 12);
    expect(turned.q.y).toBeCloseTo(0.2, 12);
    expect(turned.q.z).toBeCloseTo(-0.3, 12);
    expect(turned.pos).toEqual([-1, 2, -3]);
    // the half turn is the conjugation by a rotation of π about +Y
    const half = fromAxisAngle(AXIS_Y, Math.PI);
    expect(angleBetween(turned.q, mul(mul(half, plain.q), conj(half)))).toBeLessThan(1e-12);
  });

  it('zero and registration are interfaces only, until M3', () => {
    expect(() => createZero()).toThrow(/M3/);
    expect(() => createRegistration()).toThrow(/M3/);
  });
});
