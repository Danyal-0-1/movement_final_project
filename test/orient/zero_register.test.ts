import { describe, expect, it } from 'vitest';
import { AXIS_X, AXIS_Y, AXIS_Z, DEG, IDENTITY, angleBetween, conj, exp, fromAxisAngle, mul, neg, norm, normalize, rotate } from '../../src/core/quat.js';
import { type Rng, makeRng } from '../../src/core/rng.js';
import type { Quat, Vec3 } from '../../src/core/types.js';
import { headingCorrection, headingDefined, twistAboutUp } from '../../src/orient/register.js';
import { deltaFrom } from '../../src/orient/zero.js';

function nearV(a: Vec3, b: Vec3, eps = 1e-12): void {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(eps);
}
function randomUnit(r: Rng): Quat {
  return normalize({ x: r.gauss(), y: r.gauss(), z: r.gauss(), w: r.gauss() });
}
/** A turn of `deg` degrees about +Y, the app frame's up. It takes +Z to (sin, 0, cos) and leaves +Y. */
const yaw = (deg: number): Quat => fromAxisAngle(AXIS_Y, deg * DEG);
/** The angle between two vectors, radians, 0..π. */
function angleV(a: Vec3, b: Vec3): number {
  const cross = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
  return Math.atan2(cross, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
}
/** R(q)ᵀ·ŷ: the world's up in the pod's own axes. It is the tilt the pod measures, and it holds no heading. */
const upInPod = (q: Quat): Vec3 => rotate(conj(q), AXIS_Y);
/** a − b as an angle, wrapped to −π..π. */
const angleDiff = (a: number, b: number): number => Math.atan2(Math.sin(a - b), Math.cos(a - b));
/** A tilted pose with nothing special about it, for pods that lie in a common orientation. */
const BOX_POSE = mul(fromAxisAngle(AXIS_Z, 20 * DEG), fromAxisAngle(AXIS_X, -35 * DEG));

describe('zero: deltaFrom, D = q ⊗ q_zero⁻¹ (brief §3.4 item 2)', () => {
  // The pod at the zero: a quarter turn about +X, so its own +Y points along world +Z. Any pose that is not
  // identity will do; with identity the two multiplication orders could not be told apart.
  const qZero = fromAxisAngle(AXIS_X, 90 * DEG);
  // Then the pod is turned a quarter turn about world +Z.
  const M = fromAxisAngle(AXIS_Z, 90 * DEG);
  const q = mul(M, qZero);

  it('a pod turned by M in the world frame gives D = M: a quarter turn about +Z, on the basis vectors', () => {
    const D = deltaFrom(q, qZero);
    nearV(rotate(D, AXIS_X), AXIS_Y);
    nearV(rotate(D, AXIS_Y), [-1, 0, 0]);
    nearV(rotate(D, AXIS_Z), AXIS_Z);
  });

  it('the other order, q_zero⁻¹ ⊗ q, is the turn in the pod\'s own axes: here about +Y, and not what deltaFrom gives', () => {
    // The pod's own +Y lies along world +Z, so in its own axes the same turn is about +Y: it takes +Z to +X.
    nearV(rotate(mul(conj(qZero), q), AXIS_Z), AXIS_X);
    nearV(rotate(deltaFrom(q, qZero), AXIS_Z), AXIS_Z);
  });

  it('D ⊗ q_rest is the orientation of an object that rested at q_rest: it turns exactly as the pod turns', () => {
    // The object at rest: a quarter turn about +Y, so its nose (its own +Z) points along world +X.
    const qRest = fromAxisAngle(AXIS_Y, 90 * DEG);
    nearV(rotate(qRest, AXIS_Z), AXIS_X);
    const object = mul(deltaFrom(q, qZero), qRest);
    // The quarter turn about world +Z takes the nose from +X to +Y, the object's +Y from +Y to −X, and leaves its
    // +X where it was, along world −Z.
    nearV(rotate(object, AXIS_Z), AXIS_Y);
    nearV(rotate(object, AXIS_Y), [-1, 0, 0]);
    nearV(rotate(object, AXIS_X), [0, 0, -1]);
    // The offset on the other side, q_rest ⊗ D, would turn the object about its own axes instead.
    expect(angleBetween(mul(qRest, deltaFrom(q, qZero)), object)).toBeGreaterThan(1);
  });

  it('is identity at the zero, with w = +1', () => {
    const r = makeRng(21);
    for (let i = 0; i < 100; i++) {
      const p = randomUnit(r);
      const D = deltaFrom(p, p);
      expect(Math.hypot(D.x, D.y, D.z)).toBeLessThan(1e-15);
      expect(D.w).toBeCloseTo(1, 15);
    }
  });

  it('gives D = M for any M and q_zero, as a unit quaternion', () => {
    const r = makeRng(22);
    for (let i = 0; i < 200; i++) {
      const zero = randomUnit(r);
      const turn = randomUnit(r);
      const D = deltaFrom(mul(turn, zero), zero);
      expect(angleBetween(D, turn)).toBeLessThan(1e-12);
      expect(Math.abs(norm(D) - 1)).toBeLessThan(1e-15);
      // D acts in the world frame: it takes every direction where the turn takes it.
      const v: Vec3 = [r.gauss(), r.gauss(), r.gauss()];
      nearV(rotate(D, v), rotate(turn, v), 1e-11);
    }
  });

  it('the sign follows the inputs: −q gives −D, the same rotation', () => {
    const zero = fromAxisAngle([1, 2, 3], 0.7);
    const now = fromAxisAngle([-2, 1, 0.5], 1.9);
    const D = deltaFrom(now, zero);
    expect(deltaFrom(neg(now), zero)).toEqual(neg(D));
    expect(deltaFrom(now, neg(zero))).toEqual(neg(D));
    expect(angleBetween(deltaFrom(neg(now), zero), D)).toBeLessThan(1e-15);
  });

  it('normalises against rounding: inputs a little off unit length give a unit D', () => {
    const zero = fromAxisAngle([1, 2, 3], 0.7);
    const now = fromAxisAngle([-2, 1, 0.5], 1.9);
    const scale = (p: Quat, k: number): Quat => ({ x: p.x * k, y: p.y * k, z: p.z * k, w: p.w * k });
    const D = deltaFrom(scale(now, 1 + 1e-6), scale(zero, 1 - 1e-6));
    expect(Math.abs(norm(D) - 1)).toBeLessThan(1e-15);
    expect(angleBetween(D, deltaFrom(now, zero))).toBeLessThan(1e-12);
  });
});

describe('heading registration: headingCorrection, K = twist_+Y(q_box,ref ⊗ q_box,i⁻¹) (brief §3.4 item 3)', () => {
  it('a pure yaw difference: K is that turn about +Y, and K ⊗ q_pod has the heading of the reference', () => {
    const qRef = yaw(30);
    const qPod = yaw(-50);
    const h = headingCorrection(qRef, qPod);
    // r = Y(30°) ⊗ Y(−50°)⁻¹ = Y(80°) = (0, sin 40°, 0, cos 40°).
    expect(h.k.x).toBe(0);
    expect(h.k.z).toBe(0);
    expect(h.k.y).toBeCloseTo(Math.sin(40 * DEG), 15);
    expect(h.k.w).toBeCloseTo(Math.cos(40 * DEG), 15);
    expect(h.headingRad).toBeCloseTo(80 * DEG, 14);
    expect(h.tiltRad).toBe(0);
    // A turn of 80° about +Y takes +Z to (sin 80°, 0, cos 80°) and leaves +Y.
    nearV(rotate(h.k, AXIS_Z), [Math.sin(80 * DEG), 0, Math.cos(80 * DEG)]);
    nearV(rotate(h.k, AXIS_Y), AXIS_Y);
    expect(angleBetween(mul(h.k, qPod), qRef)).toBeLessThan(1e-12);
  });

  it('the reference against itself gives identity', () => {
    const h = headingCorrection(yaw(30), yaw(30));
    expect(angleBetween(h.k, IDENTITY)).toBeLessThan(1e-15);
    expect(Math.abs(h.headingRad)).toBeLessThan(1e-15);
    expect(headingCorrection(IDENTITY, IDENTITY)).toEqual({ k: { x: 0, y: 0, z: 0, w: 1 }, headingRad: 0, tiltRad: 0 });
  });

  it('pods in a common orientation, whatever its tilt: the heading is the difference of their offsets, the tilt 0', () => {
    const r = makeRng(31);
    for (let i = 0; i < 200; i++) {
      const a = (r.next() * 2 - 1) * 180;
      const b = (r.next() * 2 - 1) * 180;
      // Each pod reports the common orientation in its own world frame, turned about up by its own offset.
      const box = randomUnit(r);
      const qRef = mul(yaw(a), box);
      const qPod = mul(yaw(b), box);
      const h = headingCorrection(qRef, qPod);
      expect(Math.abs(angleDiff(h.headingRad, (a - b) * DEG))).toBeLessThan(1e-12);
      expect(h.tiltRad).toBeLessThan(1e-12);
      expect(angleBetween(mul(h.k, qPod), qRef)).toBeLessThan(1e-12);
    }
  });

  it('K is canonical: x = z = 0 exactly, w ≥ 0, unit length, and headingRad in (−π, π] is its angle about +Y', () => {
    const r = makeRng(32);
    for (let i = 0; i < 500; i++) {
      const h = headingCorrection(randomUnit(r), randomUnit(r));
      expect(h.k.x).toBe(0);
      expect(h.k.z).toBe(0);
      expect(h.k.w).toBeGreaterThanOrEqual(0);
      expect(Math.abs(norm(h.k) - 1)).toBeLessThan(1e-15);
      expect(h.headingRad).toBeGreaterThan(-Math.PI);
      expect(h.headingRad).toBeLessThanOrEqual(Math.PI);
      expect(angleBetween(h.k, exp([0, h.headingRad, 0]))).toBeLessThan(1e-12);
      expect(h.tiltRad).toBeGreaterThanOrEqual(0);
      expect(h.tiltRad).toBeLessThanOrEqual(Math.PI);
    }
  });

  it('tilt insensitivity: R(q_reg)ᵀ·up = R(q_app)ᵀ·up for random tilts, while the heading turns by K', () => {
    const r = makeRng(33);
    for (let i = 0; i < 200; i++) {
      // Any two box poses, with any tilts: K is a turn about up whatever they are.
      const { k } = headingCorrection(randomUnit(r), randomUnit(r));
      const qApp = randomUnit(r);
      const qReg = mul(k, qApp);
      nearV(upInPod(qReg), upInPod(qApp));
      // The same, seen from the world: every axis of the pod keeps its height.
      for (const axis of [AXIS_X, AXIS_Y, AXIS_Z]) expect(rotate(qReg, axis)[1]).toBeCloseTo(rotate(qApp, axis)[1], 12);
      // And the heading does change: every direction is turned about up by K.
      const v: Vec3 = [r.gauss(), r.gauss(), r.gauss()];
      nearV(rotate(qReg, v), rotate(k, rotate(qApp, v)), 1e-11);
    }
  });

  it('tiltRad is the angle between the up vectors R(q_ref)ᵀ·ŷ and R(q_pod)ᵀ·ŷ', () => {
    const r = makeRng(34);
    for (let i = 0; i < 300; i++) {
      const qRef = randomUnit(r);
      const qPod = randomUnit(r);
      expect(headingCorrection(qRef, qPod).tiltRad).toBeCloseTo(angleV(upInPod(qRef), upInPod(qPod)), 12);
    }
    // Planted: the pod leans 25° from the reference's orientation about a level axis, and has another heading.
    const qRef = fromAxisAngle([1, 2, 3], 0.8);
    const qPod = mul(yaw(140), mul(fromAxisAngle([Math.cos(1), 0, Math.sin(1)], 25 * DEG), qRef));
    expect(headingCorrection(qRef, qPod).tiltRad).toBeCloseTo(25 * DEG, 12);
    expect(headingCorrection(qRef, qRef).tiltRad).toBeLessThan(1e-15);
  });

  it('known truth: q_ref = swing(φ about a level axis) ⊗ twist(ψ about +Y) ⊗ q_pod gives headingRad ψ and tiltRad φ', () => {
    const r = makeRng(35);
    for (const phiDeg of [0, 5, 30, 90, 150]) {
      for (const psiDeg of [-170, -90, 0, 45, 179]) {
        for (const axisDeg of [0, 70, 200]) {
          const qPod = randomUnit(r);
          const swing = fromAxisAngle([Math.cos(axisDeg * DEG), 0, Math.sin(axisDeg * DEG)], phiDeg * DEG);
          const h = headingCorrection(mul(swing, mul(yaw(psiDeg), qPod)), qPod);
          expect(Math.abs(angleDiff(h.headingRad, psiDeg * DEG))).toBeLessThan(1e-11);
          expect(h.tiltRad).toBeCloseTo(phiDeg * DEG, 11);
        }
      }
    }
  });

  it('q and −q are the same input, on either side', () => {
    const r = makeRng(36);
    for (let i = 0; i < 100; i++) {
      const a = randomUnit(r);
      const b = randomUnit(r);
      const h = headingCorrection(a, b);
      for (const other of [headingCorrection(neg(a), b), headingCorrection(a, neg(b)), headingCorrection(neg(a), neg(b))]) {
        expect(other).toEqual(h);
      }
    }
  });

  it('the half-turn singular case: pods whose ups are opposite define no heading; K is identity and tiltRad is π', () => {
    const level: Vec3[] = [AXIS_X, AXIS_Z, [1, 0, 1], [-3, 0, 2]];
    // Exactly: r = (u, 0) for a level axis u, so the twist (r_w, r_y) is (0, 0).
    for (const u of level) {
      const n = Math.hypot(u[0], u[2]);
      const h = headingCorrection({ x: u[0] / n, y: 0, z: u[2] / n, w: 0 }, IDENTITY);
      expect(h).toEqual({ k: { x: 0, y: 0, z: 0, w: 1 }, headingRad: 0, tiltRad: Math.PI });
    }
    // As arithmetic gives it: cos(π/2) is 6e−17, not 0, and the products add rounding of the same size.
    const r = makeRng(37);
    for (const u of level) {
      const qPod = randomUnit(r);
      const qRef = mul(fromAxisAngle(u, Math.PI), mul(yaw(77), qPod));
      const h = headingCorrection(qRef, qPod);
      expect(h.k).toEqual({ x: 0, y: 0, z: 0, w: 1 });
      expect(h.headingRad).toBe(0);
      expect(h.tiltRad).toBeCloseTo(Math.PI, 12);
      nearV(upInPod(qRef), upInPod(qPod).map((c) => 0 - c) as Vec3);
    }
  });

  it('headingDefined is false exactly where twist_+Y falls back to identity: |(r_y, r_w)| = cos(φ/2) below 1e−12', () => {
    // r = (level part, y, 0, 0): a half turn about +Y composed with a swing a hair short of 180°. Just above the bound
    // its twist is the half turn about +Y; just below, twist() gives identity, which no measurement supports.
    for (const [n, defined] of [
      [0.99e-12, false],
      [1.01e-12, true],
    ] as const) {
      const q: Quat = { x: Math.sqrt(1 - n * n), y: n, z: 0, w: 0 };
      expect(headingDefined(q, IDENTITY)).toBe(defined);
      expect(twistAboutUp(q)).toEqual(defined ? { k: { x: 0, y: 1, z: 0, w: 0 }, headingRad: Math.PI } : { k: { x: 0, y: 0, z: 0, w: 1 }, headingRad: 0 });
    }
    // Ups that are opposite: the half turn about a level axis between the poses, whatever their headings.
    const r = makeRng(39);
    for (const u of [AXIS_X, AXIS_Z, [1, 0, 1], [-3, 0, 2]] as Vec3[]) {
      const qPod = randomUnit(r);
      const qRef = mul(fromAxisAngle(u, Math.PI), mul(yaw((r.next() * 2 - 1) * 180), qPod));
      expect(headingDefined(qRef, qPod)).toBe(false);
      expect(headingDefined(neg(qRef), qPod)).toBe(false);
      expect(headingCorrection(qRef, qPod).tiltRad).toBeCloseTo(Math.PI, 11);
    }
    // Any tilt short of the half turn by more than rounding defines a heading, on either side and with either sign.
    for (let i = 0; i < 300; i++) {
      const qPod = randomUnit(r);
      const a = r.next() * 2 * Math.PI;
      const qRef = mul(fromAxisAngle([Math.cos(a), 0, Math.sin(a)], r.next() * (Math.PI - 1e-9)), mul(yaw((r.next() * 2 - 1) * 180), qPod));
      expect(headingDefined(qRef, qPod)).toBe(true);
      expect(headingDefined(qPod, neg(qRef))).toBe(true);
    }
  });

  it('near the half turn K is still a unit turn about +Y', () => {
    const r = makeRng(38);
    for (const short of [1e-3, 1e-6, 1e-9, 1e-11]) {
      const qPod = randomUnit(r);
      const h = headingCorrection(mul(fromAxisAngle(AXIS_X, Math.PI - short), mul(yaw(40), qPod)), qPod);
      expect(h.k.x).toBe(0);
      expect(h.k.z).toBe(0);
      expect(Math.abs(norm(h.k) - 1)).toBeLessThan(1e-15);
      expect(Number.isFinite(h.headingRad)).toBe(true);
      expect(h.tiltRad).toBeCloseTo(Math.PI - short, 9);
    }
  });

  it('a half turn about +Y is +π in either direction, never −π', () => {
    const half = yaw(180); // (0, 1, 0, 6e−17): cos(π/2) is not exactly 0
    const exact: Quat = { x: 0, y: 1, z: 0, w: 0 };
    const pairs: [Quat, Quat][] = [
      [half, IDENTITY],
      [IDENTITY, half],
      [exact, IDENTITY],
      [IDENTITY, exact],
      [neg(exact), IDENTITY],
    ];
    for (const [qRef, qPod] of pairs) {
      const h = headingCorrection(qRef, qPod);
      expect(h.headingRad).toBe(Math.PI);
      expect(h.k.w).toBeGreaterThanOrEqual(0);
      expect(h.k.w).toBeLessThan(1e-15);
      expect(Math.abs(h.k.y)).toBe(1);
      expect(h.tiltRad).toBe(0);
      // K is the half turn: it takes +Z to −Z and +X to −X.
      nearV(rotate(h.k, AXIS_Z), [0, 0, -1]);
      nearV(rotate(h.k, AXIS_X), [-1, 0, 0]);
    }
    // A half turn that comes out of a product carries rounding of 1e−16 either way, so its sign is not defined;
    // its size is, and −π itself is never returned.
    for (const [qRef, qPod] of [[mul(half, yaw(20)), yaw(20)], [yaw(20), mul(half, yaw(20))], [mul(yaw(100), BOX_POSE), mul(yaw(-80), BOX_POSE)]]) {
      const h = headingCorrection(qRef, qPod);
      expect(Math.abs(h.headingRad)).toBeCloseTo(Math.PI, 12);
      expect(h.headingRad).toBeGreaterThan(-Math.PI);
      nearV(rotate(h.k, AXIS_Z), [0, 0, -1]);
    }
    // Just short of the half turn the sign of the heading is the side the pod is on.
    expect(headingCorrection(yaw(179.999), IDENTITY).headingRad).toBeCloseTo(179.999 * DEG, 12);
    expect(headingCorrection(IDENTITY, yaw(179.999)).headingRad).toBeCloseTo(-179.999 * DEG, 12);
  });

  it('a disturbance of ε moves the heading by at most ε / cos(φ/2): 3.5 % more at a 30° tilt, without bound near 180°', () => {
    const r = makeRng(42);
    const eps = 1e-6;
    let worst = 0;
    for (let i = 0; i < 4000; i++) {
      const phi = r.next() * 170 * DEG;
      const a = r.next() * 2 * Math.PI;
      const q = mul(fromAxisAngle([Math.cos(a), 0, Math.sin(a)], phi), yaw((r.next() * 2 - 1) * 170));
      const disturbed = mul(fromAxisAngle([r.gauss(), r.gauss(), r.gauss()], eps), q);
      const moved = Math.abs(angleDiff(headingCorrection(disturbed, IDENTITY).headingRad, headingCorrection(q, IDENTITY).headingRad));
      worst = Math.max(worst, (moved * Math.cos(phi / 2)) / eps);
    }
    expect(worst).toBeLessThanOrEqual(1.001);
    // The bound is reached, so it is the right one.
    expect(worst).toBeGreaterThan(0.99);
    expect(1 / Math.cos((30 * DEG) / 2)).toBeCloseTo(1.0353, 4);
  });
});

describe('twistAboutUp: the canonical turn about +Y', () => {
  it('the product of two turns about +Y stays canonical: 170° and then 20° more is −170°', () => {
    const t = twistAboutUp(mul(yaw(20), yaw(170)));
    expect(t.headingRad).toBeCloseTo(-170 * DEG, 12);
    expect(t.k.w).toBeGreaterThan(0);
    expect(t.k.y).toBeCloseTo(-Math.sin(85 * DEG), 12);
    expect(t.k.x).toBe(0);
    expect(t.k.z).toBe(0);
  });

  it('has no negative zero: an input with −0 components gives the identity quaternion itself', () => {
    expect(twistAboutUp({ x: -0, y: -0, z: -0, w: 1 })).toEqual({ k: { x: 0, y: 0, z: 0, w: 1 }, headingRad: 0 });
    expect(twistAboutUp({ x: 0, y: 0, z: 0, w: -1 })).toEqual({ k: { x: 0, y: 0, z: 0, w: 1 }, headingRad: 0 });
  });

  it('twist_+Y(K ⊗ X) = K ⊗ twist_+Y(X) for K about +Y: what lets a subset join an existing frame', () => {
    const r = makeRng(43);
    for (let i = 0; i < 300; i++) {
      // X with a tilt of at most 150°, so that its twist is well defined (1/cos(75°) < 4).
      const a = r.next() * 2 * Math.PI;
      const X = mul(fromAxisAngle([Math.cos(a), 0, Math.sin(a)], r.next() * 150 * DEG), yaw((r.next() * 2 - 1) * 180));
      const K = yaw((r.next() * 2 - 1) * 180);
      expect(angleBetween(twistAboutUp(mul(K, X)).k, mul(K, twistAboutUp(X).k))).toBeLessThan(1e-12);
    }
  });
});
