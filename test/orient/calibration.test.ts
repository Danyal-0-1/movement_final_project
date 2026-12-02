import { describe, expect, it } from 'vitest';
import { type CalibrationConfig, loadConfig } from '../../src/core/config.js';
import {
  AXIS_X,
  AXIS_Y,
  AXIS_Z,
  DEG,
  IDENTITY,
  angleBetween,
  angleOf,
  conj,
  dot,
  exp,
  fromAxisAngle,
  mul,
  neg,
  normalize,
  rotate,
  twistAngle,
} from '../../src/core/quat.js';
import { type Rng, makeRng } from '../../src/core/rng.js';
import type { Oriented, Quat, SampleTiming, Vec3 } from '../../src/core/types.js';
import {
  Calibration,
  type Capture,
  type PodCalState,
  type RegisterResult,
  type Representative,
  STILL_WINDOW_CAPACITY,
  signAlignedMean,
} from '../../src/orient/calibration.js';

/**
 * The still-window settings of config/default.yaml when this file was written. They are spelled out, so that a
 * retuned default does not move the fixtures: every count and angle below follows from these numbers.
 */
const CFG: CalibrationConfig = {
  windowS: 0.5,
  minSamples: 8,
  maxAgeS: 0.25,
  stillDeg: 1,
  zeroRequireStill: false,
  maxTiltDeg: 30,
  minConcentration: 0.99,
};

/** Arrival time: whole milliseconds as nanoseconds. Tests add single nanoseconds to it at the edges. */
const at = (tMs: number): bigint => BigInt(tMs) * 1_000_000n;

interface FeedOpts {
  epoch?: number;
  fresh?: boolean;
  restart?: boolean;
}

/** One mapped sample into S5, as the pipeline gives it. Calibration reads only `epoch` and `fresh` of the timing. */
function feed(cal: Calibration, name: string, q: Quat, tMs: number, o: FeedOpts = {}): Oriented {
  const fresh = o.fresh ?? true;
  const timing: SampleTiming = { epoch: o.epoch ?? 0, fresh, tSampleS: tMs / 1000, dtS: fresh ? 0.03 : 0, dtSource: fresh ? 'pod-ms' : 'none' };
  return cal.orient({ name, qApp: q, tArrivalNs: at(tMs) }, timing, o.restart ?? false);
}

/**
 * A pod at rest: one sample every 30 ms (brief §2.5: about 32 packets a second), fromMs..toMs inclusive.
 * Returns the last one. With the 0.5 s window, a capture just after 600 ms of rest reads 17 samples (120..600 ms).
 */
function rest(cal: Calibration, name: string, q: Quat, fromMs: number, toMs: number, o: FeedOpts = {}): Oriented {
  let last = feed(cal, name, q, fromMs, o);
  for (let t = fromMs + 30; t <= toMs; t += 30) last = feed(cal, name, q, t, o);
  return last;
}

/** A turn of `deg` degrees about +Y, the app frame's up. */
const yaw = (deg: number): Quat => fromAxisAngle(AXIS_Y, deg * DEG);
/**
 * What a pod reports for the true orientation `world`: each pod fixed its own heading when it booted, so its world
 * frame is the true one turned about up by its own offset.
 */
const reports = (offsetDeg: number, world: Quat): Quat => mul(yaw(offsetDeg), world);
/** The common orientation of a box moment. It is tilted, on purpose: registration must not need a level box. */
const BOX = mul(fromAxisAngle(AXIS_Z, 20 * DEG), fromAxisAngle(AXIS_X, -35 * DEG));
/** Another one, for a second box moment. */
const BOX2 = mul(fromAxisAngle(AXIS_X, 15 * DEG), yaw(-60));
/** Turns that pods make together after a box moment, in the true world frame. */
const TURNS: Quat[] = [IDENTITY, fromAxisAngle(AXIS_Z, 90 * DEG), fromAxisAngle([1, -2, 0.5], 2.2), yaw(-130)];

function nearV(a: Vec3, b: Vec3, eps = 1e-12): void {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(eps);
}
function randomUnit(r: Rng): Quat {
  return normalize({ x: r.gauss(), y: r.gauss(), z: r.gauss(), w: r.gauss() });
}
/** a − b as an angle, wrapped to −π..π. */
const angleDiff = (a: number, b: number): number => Math.atan2(Math.sin(a - b), Math.cos(a - b));

function taken(c: Capture): Extract<Capture, { ok: true }> {
  if (!c.ok) throw new Error(`the capture was refused: ${c.reason}`);
  return c;
}
function registered(r: RegisterResult): Extract<RegisterResult, { ok: true }> {
  if (!r.ok) throw new Error(`the registration was refused: ${r.reason}`);
  return r;
}
function reason(r: Capture | RegisterResult): string {
  if (r.ok) throw new Error('expected a refusal');
  return r.reason;
}
function state(cal: Calibration, name: string): PodCalState {
  const s = cal.podState(name);
  if (!s) throw new Error(`pod ${name} was never seen`);
  return s;
}
function delta(o: Oriented): Quat {
  if (!o.delta) throw new Error(`${o.name} has no delta`);
  return o.delta;
}

const PROBE = normalize({ x: 0.3, y: -0.5, z: 0.2, w: 0.7 });
/** Everything a caller can see of the calibration at `tMs`: each pod's state, its K (on a probe) and its capture. */
function snapshot(cal: Calibration, tMs: number): unknown {
  return cal.pods().map((name) => ({ name, state: cal.podState(name), k: cal.registered(name, PROBE), capture: cal.capture(name, at(tMs)) }));
}

describe('Calibration.orient: a pod that is neither registered nor zeroed', () => {
  it('keeps its mapped orientation: qReg is qApp itself, with no delta (session 1\'s bytes)', () => {
    const cal = new Calibration(CFG);
    const q = fromAxisAngle([1, 2, 3], 0.8);
    const o = feed(cal, 'LeftHand', q, 42);
    expect(o).toEqual({
      name: 'LeftHand',
      qApp: q,
      tArrivalNs: at(42),
      qReg: q,
      cal: { epoch: 0, frameGen: 0, zeroGen: 0, registration: 'none', zero: 'none' },
    });
    // The same object: no arithmetic has touched it, so not one bit can differ.
    expect(o.qReg).toBe(q);
    expect('delta' in o).toBe(false);
    expect(cal.podState('LeftHand')).toEqual({ epoch: 0, frameGen: 0, zeroGen: 0, registration: 'none', zero: 'none', headingRad: 0 });
    expect(cal.registered('LeftHand', q)).toBe(q);
  });

  it('first sight records the epoch and invalidates nothing, even with the restart flag', () => {
    const cal = new Calibration(CFG);
    const first = feed(cal, 'Spine', IDENTITY, 0, { epoch: 3, restart: true });
    expect(first.cal).toEqual({ epoch: 3, frameGen: 0, zeroGen: 0, registration: 'none', zero: 'none' });
    expect(feed(cal, 'Spine', IDENTITY, 30, { epoch: 3 }).cal).toEqual(first.cal);
  });

  it('a held frame is oriented like any other, but does not enter the still window', () => {
    const cal = new Calibration(CFG);
    const q = yaw(10);
    rest(cal, 'Head', q, 0, 300);
    expect(taken(cal.zeroPod('Head', at(300))).still).toBe(true);
    // From 330 ms on the radio repeats the last sample: packets keep arriving, none is a new measurement.
    const held = rest(cal, 'Head', q, 330, 900, { fresh: false });
    expect(angleBetween(delta(held), IDENTITY)).toBeLessThan(1e-12);
    expect(held.cal.zero).toBe('ok');
    // The newest fresh sample is still the one of 300 ms: usable up to 550 ms, stale after.
    expect(cal.capture('Head', at(550)).ok).toBe(true);
    expect(reason(cal.capture('Head', at(900)))).toMatch(/^Head: stale \(/);
  });

  it('the default configuration takes a pod at rest at 32 packets a second as still', () => {
    const cal = new Calibration(loadConfig().config.calibration);
    rest(cal, 'Head', BOX, 0, 990);
    const c = taken(cal.capture('Head', at(1000)));
    expect(c.still).toBe(true);
    expect(angleBetween(c.qApp, BOX)).toBeLessThan(1e-12);
  });
});

describe('the still window and capture', () => {
  it('reads the fresh samples with now − windowS ≤ t ≤ now, both ends included', () => {
    const cal = new Calibration(CFG);
    const A = yaw(0);
    const B = yaw(5);
    // One sample every 10 ms from 0 to 1000 ms: A up to 490 ms, B from 500 ms on.
    let last = A;
    for (let t = 0; t <= 1000; t += 10) {
      last = t < 500 ? A : yaw(5);
      feed(cal, 'Head', last, t);
    }
    // now = 1000 ms: the window is 500..1000 ms. 51 samples, all B.
    const full = taken(cal.capture('Head', at(1000)));
    expect([full.samples, full.still, full.epoch]).toEqual([51, true, 0]);
    expect(angleBetween(full.qApp, B)).toBeLessThan(1e-12);
    expect(full.spreadRad).toBeLessThan(1e-12);
    // now = 990 ms: the sample of 490 ms (A) is exactly windowS old and counts, so the window is not still.
    const edge = taken(cal.capture('Head', at(990)));
    expect([edge.samples, edge.still]).toEqual([1, false]);
    // One nanosecond later it has left: 500..990 ms, 50 samples, all B.
    const after = taken(cal.capture('Head', at(990) + 1n));
    expect([after.samples, after.still]).toEqual([50, true]);
    // A sample newer than `now` is not read: at 400 ms the window is 0..400 ms, 41 samples, all A.
    const early = taken(cal.capture('Head', at(400)));
    expect([early.samples, early.still]).toEqual([41, true]);
    expect(angleBetween(early.qApp, A)).toBeLessThan(1e-12);
    // And one nanosecond before the sample of 400 ms arrives, it is not there yet.
    expect(taken(cal.capture('Head', at(400) - 1n)).samples).toBe(40);
  });

  it('keeps the newest STILL_WINDOW_CAPACITY samples, whatever windowS is', () => {
    // An assumption (D-26): 512 samples, 16 s at 32 Hz.
    expect(STILL_WINDOW_CAPACITY).toBe(512);
    const A = yaw(0);
    const B = yaw(5);
    // A window of 100 s, far more than it can hold; one sample every 10 ms. `ofA` samples of A, then B.
    const fill = (ofA: number, ofB: number): Capture => {
      const cal = new Calibration({ ...CFG, windowS: 100 });
      for (let i = 0; i < ofA + ofB; i++) feed(cal, 'Head', i < ofA ? A : B, 10 * i);
      return cal.capture('Head', at(10 * (ofA + ofB - 1)));
    };
    // 512 of B push every A out: the window is still, and holds 512 samples.
    const full = taken(fill(89, STILL_WINDOW_CAPACITY));
    expect([full.samples, full.still]).toEqual([STILL_WINDOW_CAPACITY, true]);
    expect(angleBetween(full.qApp, B)).toBeLessThan(1e-12);
    // 511 of B leave one A in: 5° from the rest, not still.
    expect(taken(fill(90, STILL_WINDOW_CAPACITY - 1)).still).toBe(false);
    // Fewer samples than the capacity are all kept.
    expect(taken(fill(0, 300)).samples).toBe(300);
  });

  it('refuses an unknown pod, and does not create it', () => {
    const cal = new Calibration(CFG);
    expect(cal.capture('LeftHand', 0n)).toEqual({ ok: false, reason: 'unknown pod LeftHand' });
    expect(cal.zeroPod('LeftHand', 0n)).toEqual({ ok: false, reason: 'unknown pod LeftHand' });
    expect(cal.pods()).toEqual([]);
    expect(cal.podState('LeftHand')).toBeNull();
  });

  it('refuses a stale pod: its newest fresh sample is older than maxAgeS', () => {
    const cal = new Calibration(CFG);
    rest(cal, 'Head', BOX, 0, 990);
    // maxAgeS is 0.25 s: at 1240 ms the sample of 990 ms is exactly that old, and still usable.
    expect(taken(cal.capture('Head', at(1240))).still).toBe(true);
    const late = cal.capture('Head', at(1240) + 1n);
    expect(late.ok).toBe(false);
    expect(reason(late)).toMatch(/^Head: stale \(/);
    expect(reason(cal.zeroPod('Head', at(5000)))).toMatch(/^Head: stale \(/);
    expect(state(cal, 'Head')).toMatchObject({ zero: 'none', zeroGen: 0 });
    // A new sample makes the pod usable again.
    feed(cal, 'Head', BOX, 5000);
    expect(cal.capture('Head', at(5000)).ok).toBe(true);
  });

  it('refuses a pod with no fresh sample at all as stale', () => {
    const cal = new Calibration(CFG);
    feed(cal, 'Head', BOX, 0, { fresh: false });
    expect(reason(cal.capture('Head', at(0)))).toMatch(/^Head: stale \(/);
  });

  it('still needs at least minSamples fresh samples in the window', () => {
    const cal = new Calibration(CFG);
    rest(cal, 'Head', BOX, 0, 180); // seven: 0, 30, ..., 180 ms
    expect(taken(cal.capture('Head', at(180)))).toMatchObject({ still: false, samples: 1 });
    feed(cal, 'Head', BOX, 210); // the eighth
    expect(taken(cal.capture('Head', at(210)))).toMatchObject({ still: true, samples: 8 });
  });

  it('still needs every sample within stillDeg of the representative', () => {
    // 16 samples that alternate ε to either side of BOX: their mean is BOX, and the spread is ε.
    const window = (epsDeg: number): Capture => {
      const cal = new Calibration(CFG);
      for (let i = 0; i < 16; i++) feed(cal, 'Head', mul(fromAxisAngle(AXIS_Z, (i % 2 ? 1 : -1) * epsDeg * DEG), BOX), 30 * i);
      return cal.capture('Head', at(450));
    };
    const calm = taken(window(0.99));
    expect([calm.samples, calm.still]).toEqual([16, true]);
    expect(calm.spreadRad).toBeCloseTo(0.99 * DEG, 12);
    expect(angleBetween(calm.qApp, BOX)).toBeLessThan(1e-12);
    const restless = taken(window(1.01));
    expect([restless.samples, restless.still]).toEqual([1, false]);
    expect(restless.spreadRad).toBeCloseTo(1.01 * DEG, 12);
  });

  it('still needs a concentration of at least minConcentration: |Σq|/n is cos(ε/2) for samples ε to either side', () => {
    // stillDeg is opened to 60°, so that only the concentration decides.
    const window = (epsDeg: number): { capture: Capture; concentration: number } => {
      const cal = new Calibration({ ...CFG, stillDeg: 60 });
      const qs: Quat[] = [];
      for (let i = 0; i < 16; i++) {
        qs.push(mul(fromAxisAngle(AXIS_Z, (i % 2 ? 1 : -1) * epsDeg * DEG), BOX));
        feed(cal, 'Head', qs[i], 30 * i);
      }
      return { capture: cal.capture('Head', at(450)), concentration: signAlignedMean(qs).concentration };
    };
    // cos(7.5°) = 0.9914 passes the 0.99 limit; cos(10°) = 0.9848 does not.
    const tight = window(15);
    expect(tight.concentration).toBeCloseTo(Math.cos(7.5 * DEG), 12);
    expect(taken(tight.capture).still).toBe(true);
    const loose = window(20);
    expect(loose.concentration).toBeCloseTo(Math.cos(10 * DEG), 12);
    expect(taken(loose.capture).still).toBe(false);
  });

  it('a moving pod gives its newest fresh sample, with samples 1 and still false', () => {
    const cal = new Calibration(CFG);
    let last = IDENTITY;
    // Turning 2° per sample about up: 0° at 0 ms, 40° at 600 ms.
    for (let i = 0; i <= 20; i++) {
      last = yaw(2 * i);
      feed(cal, 'Head', last, 30 * i);
    }
    const c = taken(cal.capture('Head', at(600)));
    expect(c.qApp).toBe(last);
    expect([c.samples, c.still, c.epoch]).toEqual([1, false, 0]);
    // The window is 120..600 ms: 8°, 10°, ..., 40°. Its mean is 24°, and the farthest samples are 16° from it.
    expect(c.spreadRad).toBeCloseTo(16 * DEG, 12);
  });

  it('with zeroRequireStill a moving pod is refused, and the reason names the pod and the cause', () => {
    const cal = new Calibration({ ...CFG, zeroRequireStill: true });
    for (let i = 0; i <= 20; i++) feed(cal, 'Head', yaw(2 * i), 30 * i);
    expect(reason(cal.capture('Head', at(600)))).toMatch(/^Head: moving \(spread 16\.00 deg, more than 1 deg\)$/);
    expect(reason(cal.zeroPod('Head', at(600)))).toMatch(/^Head: moving \(/);
    expect(state(cal, 'Head')).toMatchObject({ zero: 'none', zeroGen: 0 });
    // Too few samples is "moving" as well: the window cannot show that the pod is at rest.
    rest(cal, 'Spine', BOX, 0, 90);
    expect(reason(cal.capture('Spine', at(90)))).toMatch(/^Spine: moving \(4 fresh samples in the last 0\.5 s, at least 8 needed\)$/);
    // A pod at rest is taken as before.
    rest(cal, 'LeftHand', BOX, 0, 600);
    expect(taken(cal.zeroPod('LeftHand', at(600))).still).toBe(true);
  });

  it('the sign-aligned mean recovers the centre of a symmetric cloud given with mixed signs', () => {
    const r = makeRng(51);
    const centre = randomUnit(r);
    // Eight pairs, each ± the same rotation vector (up to 20°) about the centre, in a shuffled order, half negated.
    const cloud: Quat[] = [];
    let cosines = 0;
    for (let i = 0; i < 8; i++) {
      const v: Vec3 = [r.gauss() * 0.1, r.gauss() * 0.1, r.gauss() * 0.1];
      cloud.push(mul(exp(v), centre), mul(exp([0 - v[0], 0 - v[1], 0 - v[2]]), centre));
      cosines += 2 * Math.cos(Math.hypot(...v) / 2);
    }
    for (let i = cloud.length - 1; i > 0; i--) {
      const j = Math.floor(r.next() * (i + 1));
      [cloud[i], cloud[j]] = [cloud[j], cloud[i]];
    }
    const mixed = cloud.map((q, i) => (i % 2 ? neg(q) : q));
    const mean = signAlignedMean(mixed);
    expect(angleBetween(mean.q, centre)).toBeLessThan(1e-12);
    // Each pair sums to 2·cos(|v|/2) times the centre.
    expect(mean.concentration).toBeCloseTo(cosines / 16, 12);
    // The result takes the sign of the newest sample; the signs of the others do not matter at all.
    const newest = mixed[mixed.length - 1];
    expect(dot(mean.q, newest)).toBeGreaterThan(0);
    const allPlus = signAlignedMean(mixed.map((q) => (dot(q, newest) < 0 ? neg(q) : q)));
    expect(allPlus).toEqual(mean);
    // A plain mean of the same quaternions is not the centre: the signs cancel.
    const plain = mixed.reduce((s, q) => ({ x: s.x + q.x, y: s.y + q.y, z: s.z + q.z, w: s.w + q.w }), { x: 0, y: 0, z: 0, w: 0 });
    expect(Math.hypot(plain.x, plain.y, plain.z, plain.w) / 16).toBeLessThan(0.5);
  });

  it('a capture takes that mean: a still window given with mixed signs gives its centre', () => {
    const r = makeRng(52);
    const cal = new Calibration(CFG);
    let widest = 0;
    // Eight pairs within 0.5° of BOX, as samples 30 ms apart; every third one negated.
    for (let i = 0; i < 8; i++) {
      const v: Vec3 = [r.gauss() * 0.003, r.gauss() * 0.003, r.gauss() * 0.003];
      widest = Math.max(widest, Math.hypot(...v));
      const pair = [mul(exp(v), BOX), mul(exp([0 - v[0], 0 - v[1], 0 - v[2]]), BOX)];
      pair.forEach((q, k) => feed(cal, 'Head', (2 * i + k) % 3 === 0 ? neg(q) : q, 30 * (2 * i + k)));
    }
    const c = taken(cal.capture('Head', at(450)));
    expect([c.samples, c.still]).toEqual([16, true]);
    expect(angleBetween(c.qApp, BOX)).toBeLessThan(1e-12);
    expect(c.spreadRad).toBeCloseTo(widest, 12);
  });

  it('capture changes nothing', () => {
    const build = (): Calibration => {
      const cal = new Calibration(CFG);
      rest(cal, 'Head', reports(0, BOX), 0, 600);
      rest(cal, 'LeftHand', reports(-70, BOX), 0, 600);
      registered(cal.registerBox('Head', null, at(600)));
      taken(cal.zeroPod('Head', at(600)));
      return cal;
    };
    const touched = build();
    const twin = build();
    // Captures of every kind: still, in the past, stale, of a pod never seen.
    for (const tMs of [300, 600, 700, 5000]) {
      for (const name of ['Head', 'LeftHand', 'RightHand']) touched.capture(name, at(tMs));
    }
    expect(touched.pods()).toEqual(['Head', 'LeftHand']);
    expect(snapshot(touched, 600)).toEqual(snapshot(twin, 600));
    // And everything that follows is the same on both.
    const next = reports(-70, mul(TURNS[1], BOX));
    expect(feed(touched, 'LeftHand', next, 630)).toEqual(feed(twin, 'LeftHand', next, 630));
    expect(touched.zeroPod('LeftHand', at(630))).toEqual(twin.zeroPod('LeftHand', at(630)));
    expect(touched.registerBox('LeftHand', ['Head', 'LeftHand'], at(630))).toEqual(twin.registerBox('LeftHand', ['Head', 'LeftHand'], at(630)));
    expect(snapshot(touched, 630)).toEqual(snapshot(twin, 630));
  });

  it('an injected representative replaces the mean: it gets the window oldest first, and its q and concentration are used', () => {
    const seen: Quat[][] = [];
    const planted = yaw(10.5);
    let concentration = 1;
    const representative: Representative = (qs) => {
      seen.push(qs);
      return { q: planted, concentration };
    };
    const cal = new Calibration(CFG, representative);
    // Ten samples, 10.0° to 10.9° about up. Their mean is 10.45°; the planted representative is 10.5°.
    const samples: Quat[] = [];
    for (let i = 0; i < 10; i++) {
      samples.push(yaw(10 + 0.1 * i));
      feed(cal, 'Head', samples[i], 30 * i);
    }
    const c = taken(cal.capture('Head', at(270)));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toHaveLength(10);
    seen[0].forEach((q, i) => expect(q).toBe(samples[i]));
    expect(angleBetween(c.qApp, planted)).toBeLessThan(1e-15);
    expect([c.samples, c.still]).toEqual([10, true]);
    // The spread is measured from the planted representative: the sample of 10.0° is 0.5° from it.
    expect(c.spreadRad).toBeCloseTo(0.5 * DEG, 12);
    // A zero and a registration take it too.
    expect(angleBetween(taken(cal.zeroPod('Head', at(270))).qApp, planted)).toBeLessThan(1e-15);
    // Its concentration is checked against minConcentration (0.99).
    concentration = 0.98;
    const loose = taken(cal.capture('Head', at(270)));
    expect([loose.samples, loose.still]).toEqual([1, false]);
    expect(loose.qApp).toBe(samples[9]);
  });

  it('a representative that is not a rotation is never taken as a reference', () => {
    const bad: { q: Quat; concentration: number }[] = [
      { q: { x: 0, y: 0, z: 0, w: 0 }, concentration: 1 },
      { q: { x: NaN, y: 0, z: 0, w: 1 }, concentration: 1 },
      { q: { x: 0, y: Infinity, z: 0, w: 1 }, concentration: 1 },
      { q: BOX, concentration: NaN },
    ];
    for (const b of bad) {
      const cal = new Calibration(CFG, () => b);
      const last = rest(cal, 'Head', BOX, 0, 600);
      rest(cal, 'Spine', BOX, 0, 600);
      // Not still: the newest sample is taken instead, as for a moving pod.
      const c = taken(cal.capture('Head', at(600)));
      expect([c.samples, c.still]).toEqual([1, false]);
      expect(c.qApp).toBe(last.qApp);
      expect(Number.isFinite(c.spreadRad)).toBe(true);
      expect(reason(cal.registerBox('Head', ['Head', 'Spine'], at(600)))).toMatch(/^Head: moving \(/);
      const strict = new Calibration({ ...CFG, zeroRequireStill: true }, () => b);
      rest(strict, 'Head', BOX, 0, 600);
      expect(reason(strict.zeroPod('Head', at(600)))).toMatch(/^Head: moving \(/);
    }
    // A representative a little off unit length is a rotation: it is normalised.
    const cal = new Calibration(CFG, () => ({ q: { x: BOX.x * 1.001, y: BOX.y * 1.001, z: BOX.z * 1.001, w: BOX.w * 1.001 }, concentration: 1 }));
    rest(cal, 'Head', BOX, 0, 600);
    const c = taken(cal.capture('Head', at(600)));
    expect(c.still).toBe(true);
    expect(Math.abs(Math.hypot(c.qApp.x, c.qApp.y, c.qApp.z, c.qApp.w) - 1)).toBeLessThan(1e-15);
  });

  it('the reference takes the sign of the newest sample, whatever sign rule the representative has: D is +identity at the zero', () => {
    // The pod streams a pose with w < 0. A representative with the sign rule of M4's average (w ≥ 0) returns −pose.
    const pose = neg(fromAxisAngle([1, 2, 3], 0.8));
    expect(pose.w).toBeLessThan(-0.9);
    const wNonNegative: Representative = (qs) => {
      const m = signAlignedMean(qs);
      return { q: m.q.w < 0 ? neg(m.q) : m.q, concentration: m.concentration };
    };
    expect(wNonNegative([pose]).q.w).toBeGreaterThan(0.9);
    const cal = new Calibration(CFG, wNonNegative);
    rest(cal, 'Head', pose, 0, 600);
    const z = taken(cal.zeroPod('Head', at(600)));
    expect([z.samples, z.still]).toEqual([17, true]);
    // The same rotation as the representative, with the sign of the stream.
    expect(dot(z.qApp, pose)).toBeCloseTo(1, 12);
    // So a delta channel with no filter publishes (0, 0, 0, +1) at the zero pose, not (0, 0, 0, −1).
    const d = delta(feed(cal, 'Head', pose, 630));
    expect(d.w).toBeCloseTo(1, 12);
    expect(Math.hypot(d.x, d.y, d.z)).toBeLessThan(1e-12);
  });

  it('a packet that is not fresh never enters the window, whatever orientation it carries', () => {
    // A suspect or contradicted packet (fresh false, docs/STEP2_INTERFACES.md §2) may carry another orientation:
    // here 40° about up, between the fresh samples of a pod at rest.
    const cal = new Calibration(CFG);
    const other = mul(yaw(40), BOX);
    for (let t = 0; t <= 600; t += 30) {
      feed(cal, 'Head', BOX, t);
      const o = feed(cal, 'Head', other, t + 15, { fresh: false });
      // It is still oriented like any other packet.
      expect(o.qReg).toBe(other);
    }
    // At 615 ms the window is 115..615 ms: the fresh samples of 120..600 ms, all at BOX.
    const c = taken(cal.capture('Head', at(615)));
    expect([c.samples, c.still]).toEqual([17, true]);
    expect(angleBetween(c.qApp, BOX)).toBeLessThan(1e-12);
    expect(c.spreadRad).toBeLessThan(1e-12);
  });

  it('a pod with a recent fresh sample but none inside a short window (windowS < maxAgeS) is not still', () => {
    const cal = new Calibration({ ...CFG, windowS: 0.1 });
    rest(cal, 'Head', BOX, 0, 600);
    // At 800 ms the window, 700..800 ms, is empty; the newest fresh sample (600 ms) is 0.2 s old, within maxAgeS.
    expect(cal.capture('Head', at(800))).toEqual({ ok: true, qApp: BOX, samples: 1, spreadRad: 0, still: false, epoch: 0 });
    const strict = new Calibration({ ...CFG, windowS: 0.1, zeroRequireStill: true });
    rest(strict, 'Head', BOX, 0, 600);
    expect(reason(strict.capture('Head', at(800)))).toBe('Head: moving (0 fresh samples in the last 0.1 s, at least 8 needed)');
  });

  it('refuses at construction a minSamples the window could never hold; the capacity itself is reachable', () => {
    // validateConfig allows minSamples up to 10000, but a window holds at most STILL_WINDOW_CAPACITY samples: with
    // more, no window could ever be still, and no zero or registration would pass.
    expect(() => new Calibration({ ...CFG, minSamples: STILL_WINDOW_CAPACITY + 1 })).toThrow(
      'configuration: calibration.minSamples is 513; a still window holds at most 512 samples',
    );
    const fill = (n: number): Capture => {
      const cal = new Calibration({ ...CFG, windowS: 100, minSamples: STILL_WINDOW_CAPACITY });
      for (let i = 0; i < n; i++) feed(cal, 'Head', BOX, 10 * i);
      return cal.capture('Head', at(10 * (n - 1)));
    };
    expect(taken(fill(STILL_WINDOW_CAPACITY))).toMatchObject({ still: true, samples: STILL_WINDOW_CAPACITY });
    expect(taken(fill(STILL_WINDOW_CAPACITY - 1))).toMatchObject({ still: false, samples: 1 });
  });
});

describe('pod zero', () => {
  it('the delta is identity at the zero, and D = M once the pod is turned by M in the world frame', () => {
    const cal = new Calibration(CFG);
    rest(cal, 'LeftHand', BOX, 0, 600);
    const z = taken(cal.zeroPod('LeftHand', at(610)));
    expect([z.samples, z.still, z.epoch]).toEqual([17, true, 0]);
    expect(angleBetween(z.qApp, BOX)).toBeLessThan(1e-12);

    const same = feed(cal, 'LeftHand', BOX, 630);
    expect(angleBetween(delta(same), IDENTITY)).toBeLessThan(1e-12);
    expect(delta(same).w).toBeCloseTo(1, 12);
    expect(same.cal).toEqual({ epoch: 0, frameGen: 0, zeroGen: 1, registration: 'none', zero: 'ok' });

    // A quarter turn about world +Z takes +X to +Y and leaves +Z, whatever the pose at the zero was.
    const turned = feed(cal, 'LeftHand', mul(fromAxisAngle(AXIS_Z, 90 * DEG), BOX), 660);
    nearV(rotate(delta(turned), AXIS_X), AXIS_Y);
    nearV(rotate(delta(turned), AXIS_Y), [-1, 0, 0]);
    nearV(rotate(delta(turned), AXIS_Z), AXIS_Z);
    // The absolute orientation is not changed by a zero.
    expect(turned.qReg).toBe(turned.qApp);
  });

  it('zeroGen increases at each capture, the new zero replaces the old one, and a zero that fails changes nothing', () => {
    const cal = new Calibration({ ...CFG, zeroRequireStill: true });
    const A = BOX;
    const B = mul(yaw(50), BOX);
    rest(cal, 'Head', A, 0, 600);
    expect(cal.zeroPod('Head', at(600)).ok).toBe(true);
    expect(state(cal, 'Head')).toMatchObject({ zero: 'ok', zeroGen: 1, frameGen: 0 });

    // The pod turns from A to B over 630..930 ms. A zero asked for on the way is refused: the old one stays.
    for (let i = 1; i <= 10; i++) feed(cal, 'Head', mul(yaw(5 * i), BOX), 600 + 30 * i);
    expect(reason(cal.zeroPod('Head', at(900)))).toMatch(/^Head: moving \(/);
    expect(reason(cal.zeroPod('Nobody', at(900)))).toBe('unknown pod Nobody');
    expect(state(cal, 'Head')).toMatchObject({ zero: 'ok', zeroGen: 1 });
    const beforeNew = rest(cal, 'Head', B, 930, 1530);
    expect(angleBetween(delta(beforeNew), yaw(50))).toBeLessThan(1e-12);
    expect(reason(cal.zeroPod('Head', at(9000)))).toMatch(/^Head: stale \(/);
    expect(state(cal, 'Head')).toMatchObject({ zero: 'ok', zeroGen: 1 });

    // At rest at B: the new zero is taken, and the delta is measured from B.
    expect(cal.zeroPod('Head', at(1530)).ok).toBe(true);
    expect(state(cal, 'Head')).toMatchObject({ zero: 'ok', zeroGen: 2, frameGen: 0 });
    expect(angleBetween(delta(feed(cal, 'Head', B, 1560)), IDENTITY)).toBeLessThan(1e-12);
    expect(angleBetween(delta(feed(cal, 'Head', A, 1590)), yaw(-50))).toBeLessThan(1e-12);
  });

  it('a zero taken while the pod moves uses its newest fresh sample, and says so', () => {
    const cal = new Calibration(CFG);
    let last = IDENTITY;
    for (let i = 0; i <= 20; i++) {
      last = mul(yaw(2 * i), BOX);
      feed(cal, 'Head', last, 30 * i);
    }
    const z = taken(cal.zeroPod('Head', at(600)));
    expect([z.samples, z.still]).toEqual([1, false]);
    expect(z.qApp).toBe(last);
    expect(state(cal, 'Head')).toMatchObject({ zero: 'ok', zeroGen: 1 });
    // The next sample is 2° further about up: that is the delta.
    expect(angleBetween(delta(feed(cal, 'Head', mul(yaw(42), BOX), 630)), yaw(2))).toBeLessThan(1e-12);
  });

  it('the zero of one pod does not touch another pod', () => {
    const cal = new Calibration(CFG);
    rest(cal, 'Head', BOX, 0, 600);
    rest(cal, 'Spine', BOX, 0, 600);
    const before = state(cal, 'Spine');
    expect(cal.zeroPod('Head', at(600)).ok).toBe(true);
    expect(state(cal, 'Spine')).toEqual(before);
    expect(feed(cal, 'Spine', BOX, 630).delta).toBeUndefined();
    expect(feed(cal, 'Head', BOX, 630).delta).toBeDefined();
  });
});

describe('box registration', () => {
  it('two pods with planted heading offsets and a common tilt agree after registerBox within 1e−9', () => {
    const cal = new Calibration(CFG);
    // Head booted facing 25° off the true frame, LeftHand −110° off. Both lie in the box, in the same orientation.
    const head = rest(cal, 'Head', reports(25, BOX), 0, 600);
    const hand = rest(cal, 'LeftHand', reports(-110, BOX), 0, 600);
    // Before: the same orientation is reported 135° apart.
    expect(angleBetween(head.qReg, hand.qReg)).toBeCloseTo(135 * DEG, 12);

    const r = registered(cal.registerBox('Head', ['Head', 'LeftHand'], at(610)));
    expect(r.reference).toBe('Head');
    expect(r.pods.map((p) => p.name)).toEqual(['Head', 'LeftHand']);
    // The reference keeps identity; LeftHand is turned by the difference of the offsets, 25° − (−110°).
    expect(r.pods[0]).toEqual({ name: 'Head', headingRad: 0, tiltRad: 0, samples: 17 });
    expect(r.pods[1].headingRad).toBeCloseTo(135 * DEG, 12);
    expect(r.pods[1].tiltRad).toBeLessThan(1e-12);
    expect(r.pods[1].samples).toBe(17);

    // Then they move together: whatever the turn, the registered orientations agree.
    TURNS.forEach((turn, i) => {
      const world = mul(turn, BOX);
      const a = feed(cal, 'Head', reports(25, world), 630 + 30 * i);
      const b = feed(cal, 'LeftHand', reports(-110, world), 630 + 30 * i);
      expect(angleBetween(a.qReg, b.qReg)).toBeLessThan(1e-9);
      for (const axis of [AXIS_X, AXIS_Y, AXIS_Z]) nearV(rotate(a.qReg, axis), rotate(b.qReg, axis), 1e-9);
      // The shared frame is the reference's own: its stream is unchanged, to the last bit.
      expect(a.qReg).toEqual(a.qApp);
      expect(a.cal).toEqual({ epoch: 0, frameGen: 1, zeroGen: 0, registration: 'ok', zero: 'none' });
      expect(b.cal).toEqual({ epoch: 0, frameGen: 1, zeroGen: 0, registration: 'ok', zero: 'none' });
      // Registration turns LeftHand about up only: the tilt it measures is as before.
      nearV(rotate(conj(b.qReg), AXIS_Y), rotate(conj(b.qApp), AXIS_Y));
    });
    expect(state(cal, 'LeftHand').headingRad).toBeCloseTo(135 * DEG, 12);
    expect(angleBetween(cal.registered('LeftHand', PROBE), mul(yaw(135), PROBE))).toBeLessThan(1e-12);
  });

  it('the reference of a first registration keeps its stream to the last bit, −0 included', () => {
    const cal = new Calibration(CFG);
    // −0 components: the frame map can give them for a JSON pod that sends -0.0 (the parser keeps the value, and
    // 0·x + 1·(−0) + 0·z is −0 when x and z are negative). K ⊗ q with K the identity would turn them into +0, and the
    // float32 sent over OSC would change.
    const pose: Quat = { x: -0, y: 0.6, z: -0, w: 0.8 };
    expect(Object.is(mul(IDENTITY, pose).x, -0)).toBe(false);
    rest(cal, 'Head', pose, 0, 600);
    rest(cal, 'Spine', mul(yaw(40), pose), 0, 600);
    const r = registered(cal.registerBox('Head', null, at(610)));
    expect(r.pods.map((p) => [p.name, p.headingRad])).toEqual([
      ['Head', 0],
      ['Spine', expect.closeTo(-40 * DEG, 12)],
    ]);
    const o = feed(cal, 'Head', pose, 630);
    expect(o.cal).toMatchObject({ registration: 'ok', frameGen: 1 });
    expect(o.qReg).toBe(pose);
    expect(Object.is(o.qReg.x, -0) && Object.is(o.qReg.z, -0)).toBe(true);
    expect(cal.registered('Head', pose)).toBe(pose);
    // Spine is turned by its K, −40° about up, into the reference's frame.
    expect(angleBetween(feed(cal, 'Spine', mul(yaw(40), pose), 630).qReg, pose)).toBeLessThan(1e-12);
  });

  it('a pod that leans φ ≤ maxTiltDeg from the reference agrees with it in heading after registration, and differs by the lean only', () => {
    // The lean is about a level axis u of the true world frame; Head reports with offset 25°, so in the registered
    // frame (Head's) the lean is about Y(25°)·u. What remains between the two registered poses is that lean: a
    // rotation about a level axis, with no twist about up.
    const u: Vec3 = [Math.cos(2), 0, Math.sin(2)];
    const axis = rotate(yaw(25), u);
    for (const leanDeg of [5, 20, 29.9]) {
      const lean = fromAxisAngle(u, leanDeg * DEG);
      const cal = new Calibration(CFG);
      rest(cal, 'Head', reports(25, BOX), 0, 600);
      rest(cal, 'LeftHand', reports(-110, mul(lean, BOX)), 0, 600);
      registered(cal.registerBox('Head', null, at(610)));
      // In the box: the same heading, and between them only the lean about the level axis.
      const a0 = feed(cal, 'Head', reports(25, BOX), 630);
      const b0 = feed(cal, 'LeftHand', reports(-110, mul(lean, BOX)), 630);
      const d0 = mul(b0.qReg, conj(a0.qReg));
      expect(Math.abs(twistAngle(d0, AXIS_Y))).toBeLessThan(1e-12);
      nearV(rotate(d0, axis), axis, 1e-12);
      expect(angleOf(d0)).toBeCloseTo(leanDeg * DEG, 12);
      TURNS.forEach((turn, i) => {
        // They move together, the lean between them kept. With M the shared turn in the true frame, the registered
        // poses differ by the lean about the turned axis Y(25°)·M·u.
        const a = feed(cal, 'Head', reports(25, mul(turn, BOX)), 660 + 30 * i);
        const b = feed(cal, 'LeftHand', reports(-110, mul(turn, mul(lean, BOX))), 660 + 30 * i);
        const diff = mul(b.qReg, conj(a.qReg));
        const turnedAxis = rotate(mul(yaw(25), mul(turn, yaw(-25))), axis);
        nearV(rotate(diff, turnedAxis), turnedAxis, 1e-12);
        expect(angleOf(diff)).toBeCloseTo(leanDeg * DEG, 12);
      });
    }
  });

  it('registration makes the deltas of two pods the same rotation for the same physical turn', () => {
    const cal = new Calibration(CFG);
    const feedBoth = (world: Quat, tMs: number): [Oriented, Oriented] => [
      feed(cal, 'Head', reports(25, world), tMs),
      feed(cal, 'LeftHand', reports(-110, world), tMs),
    ];
    for (let t = 0; t <= 600; t += 30) feedBoth(BOX, t);
    expect(cal.zeroPod('Head', at(600)).ok).toBe(true);
    expect(cal.zeroPod('LeftHand', at(600)).ok).toBe(true);
    const turn = fromAxisAngle([1, -2, 0.5], 1.3);
    // Unregistered, each pod states the turn in its own world frame: Y(offset)·M·Y(offset)⁻¹.
    const [a0, b0] = feedBoth(mul(turn, BOX), 630);
    expect(angleBetween(delta(a0), mul(yaw(25), mul(turn, yaw(-25))))).toBeLessThan(1e-12);
    expect(angleBetween(delta(b0), mul(yaw(-110), mul(turn, yaw(110))))).toBeLessThan(1e-12);
    expect(angleBetween(delta(a0), delta(b0))).toBeGreaterThan(0.5);
    // Back in the box, registered: both state it in the reference's frame.
    for (let t = 660; t <= 1260; t += 30) feedBoth(BOX, t);
    registered(cal.registerBox('Head', null, at(1260)));
    const [a1, b1] = feedBoth(mul(turn, BOX), 1290);
    expect(angleBetween(delta(a1), delta(b1))).toBeLessThan(1e-9);
    expect(angleBetween(delta(a1), delta(a0))).toBeLessThan(1e-12);
  });

  it('no names: every pod with a fresh sample, the reference the first in id order; a stale pod is left out', () => {
    const cal = new Calibration(CFG);
    rest(cal, 'RightFoot', reports(80, BOX), 0, 600);
    rest(cal, 'LeftHand', reports(-110, BOX), 0, 600);
    rest(cal, 'Spine', reports(25, BOX), 0, 600);
    rest(cal, 'Head', reports(7, BOX), 0, 300); // silent since 300 ms: 0.31 s old at 610 ms
    const r = registered(cal.registerBox(null, null, at(610)));
    expect(r.reference).toBe('Spine');
    expect(r.pods.map((p) => p.name)).toEqual(['Spine', 'LeftHand', 'RightFoot']);
    expect(r.pods[0].headingRad).toBe(0);
    expect(r.pods[1].headingRad).toBeCloseTo(135 * DEG, 12);
    expect(r.pods[2].headingRad).toBeCloseTo(-55 * DEG, 12);
    expect(state(cal, 'Head')).toEqual({ epoch: 0, frameGen: 0, zeroGen: 0, registration: 'none', zero: 'none', headingRad: 0 });
  });

  it('a reference alone: every pod with a fresh sample is registered to it', () => {
    const cal = new Calibration(CFG);
    rest(cal, 'RightFoot', reports(80, BOX), 0, 600);
    rest(cal, 'LeftHand', reports(-110, BOX), 0, 600);
    rest(cal, 'Spine', reports(25, BOX), 0, 600);
    const r = registered(cal.registerBox('LeftHand', null, at(610)));
    expect(r.reference).toBe('LeftHand');
    expect(r.pods.map((p) => p.name)).toEqual(['Spine', 'LeftHand', 'RightFoot']);
    expect(r.pods[0].headingRad).toBeCloseTo(-135 * DEG, 12);
    expect(r.pods[1]).toEqual({ name: 'LeftHand', headingRad: 0, tiltRad: 0, samples: 17 });
    expect(r.pods[2].headingRad).toBeCloseTo(170 * DEG, 12);
    // A reference that is not fresh is not skipped: the registration fails on it.
    expect(reason(cal.registerBox('LeftHand', null, at(5000)))).toMatch(/^LeftHand: stale \(/);
    expect(reason(cal.registerBox('Head', null, at(610)))).toMatch(/^Head: missing \(/);
  });

  it('no names: a fresh pod that is moving is not skipped, it fails the whole request, and nothing changes', () => {
    const cal = new Calibration(CFG);
    rest(cal, 'Head', reports(25, BOX), 0, 600);
    rest(cal, 'Spine', reports(-110, BOX), 0, 600);
    // LeftHand is heard all along, turning 2° per sample about up: fresh, and moving.
    for (let i = 0; i <= 20; i++) feed(cal, 'LeftHand', reports(2 * i, BOX), 30 * i);
    const before = snapshot(cal, 610);
    expect(reason(cal.registerBox(null, null, at(610)))).toBe('LeftHand: moving (spread 16.00 deg, more than 1 deg)');
    expect(snapshot(cal, 610)).toEqual(before);
    for (const name of cal.pods()) expect(state(cal, name)).toMatchObject({ registration: 'none', frameGen: 0 });
    // Named without it, the others are registered.
    expect(registered(cal.registerBox(null, ['Head', 'Spine'], at(610))).pods.map((p) => p.name)).toEqual(['Head', 'Spine']);
  });

  it('refuses a request with no pod in it', () => {
    const cal = new Calibration(CFG);
    expect(cal.registerBox(null, null, 0n)).toEqual({ ok: false, reason: 'no pod has a fresh sample' });
    expect(cal.registerBox(null, [], 0n)).toEqual({ ok: false, reason: 'no pods given' });
    rest(cal, 'Head', BOX, 0, 600);
    expect(cal.registerBox(null, null, at(5000))).toEqual({ ok: false, reason: 'no pod has a fresh sample' });
  });

  it('the pods of a request are a set: a name given twice, or the reference left out of the list, changes nothing', () => {
    const run = (reference: string | null, pods: string[] | null): unknown => {
      const cal = new Calibration(CFG);
      rest(cal, 'Head', reports(25, BOX), 0, 600);
      rest(cal, 'LeftHand', reports(-110, BOX), 0, 600);
      return [cal.registerBox(reference, pods, at(610)), snapshot(cal, 610)];
    };
    const plain = run('Head', ['Head', 'LeftHand']);
    expect(run('Head', ['LeftHand'])).toEqual(plain);
    expect(run('Head', ['LeftHand', 'Head', 'LeftHand'])).toEqual(plain);
    expect(run(null, ['LeftHand', 'Head'])).toEqual(plain);
  });

  /**
   * The start of every failure case: Head, Spine and LeftHand are registered (reference Head) and Spine is zeroed.
   * Then a second box moment, 1000..1600 ms, with other headings, as if every pod had drifted: a registration that
   * was applied, even in part, would show.
   */
  function registeredTrio(): Calibration {
    const cal = new Calibration(CFG);
    rest(cal, 'Head', reports(0, BOX), 0, 600);
    rest(cal, 'Spine', reports(40, BOX), 0, 600);
    rest(cal, 'LeftHand', reports(-70, BOX), 0, 600);
    registered(cal.registerBox('Head', ['Head', 'Spine', 'LeftHand'], at(610)));
    taken(cal.zeroPod('Spine', at(610)));
    rest(cal, 'Head', reports(10, BOX2), 1000, 1600);
    rest(cal, 'Spine', reports(5, BOX2), 1000, 1600);
    return cal;
  }

  const failures: { cause: string; pod: string; pods: string[]; leftHand: (cal: Calibration) => void }[] = [
    {
      cause: 'missing',
      pod: 'RightHand',
      pods: ['Head', 'Spine', 'LeftHand', 'RightHand'],
      leftHand: (cal) => rest(cal, 'LeftHand', reports(100, BOX2), 1000, 1600),
    },
    {
      cause: 'stale',
      pod: 'LeftHand',
      pods: ['Head', 'Spine', 'LeftHand'],
      // Silent since 1300 ms: 0.31 s at the registration, more than maxAgeS.
      leftHand: (cal) => rest(cal, 'LeftHand', reports(100, BOX2), 1000, 1300),
    },
    {
      cause: 'moving',
      pod: 'LeftHand',
      pods: ['Head', 'Spine', 'LeftHand'],
      // Still turning, 0.5° per sample.
      leftHand: (cal) => {
        for (let i = 0; i <= 20; i++) feed(cal, 'LeftHand', reports(100 + 0.5 * i, BOX2), 1000 + 30 * i);
      },
    },
    {
      cause: 'moving',
      pod: 'LeftHand',
      pods: ['Head', 'Spine', 'LeftHand'],
      // At rest, but heard only three times in the window.
      leftHand: (cal) => rest(cal, 'LeftHand', reports(100, BOX2), 1540, 1600),
    },
    {
      cause: 'ambiguous',
      pod: 'LeftHand',
      pods: ['Head', 'Spine', 'LeftHand'],
      // At rest, but leaning 45° away from the others about a level axis.
      leftHand: (cal) => rest(cal, 'LeftHand', reports(100, mul(fromAxisAngle(AXIS_X, 45 * DEG), BOX2)), 1000, 1600),
    },
  ];

  it.each(failures)('is atomic: a $cause pod ($pod) fails the whole request, and nothing changes', ({ cause, pod, pods, leftHand }) => {
    const cal = registeredTrio();
    leftHand(cal);
    const before = snapshot(cal, 1610);
    const r = cal.registerBox('Head', pods, at(1610));
    expect(r.ok).toBe(false);
    // The reason names the pod that failed and the cause. Head and Spine had passed their checks before it.
    expect(reason(r)).toMatch(new RegExp(`^${pod}: ${cause} \\(`));
    expect(reason(r)).toMatch(/^[\x20-\x7e]+$/);
    expect(snapshot(cal, 1610)).toEqual(before);
    expect(state(cal, 'Head')).toEqual({ epoch: 0, frameGen: 1, zeroGen: 0, registration: 'ok', zero: 'none', headingRad: 0 });
    expect(state(cal, 'Spine')).toMatchObject({ frameGen: 1, zeroGen: 1, registration: 'ok', zero: 'ok' });
    expect(state(cal, 'Spine').headingRad).toBeCloseTo(-40 * DEG, 12);
    expect(state(cal, 'LeftHand').headingRad).toBeCloseTo(70 * DEG, 12);
    // The same request without the failing pod is applied: the fixture would have shown a partial registration.
    registered(cal.registerBox('Head', ['Head', 'Spine'], at(1610)));
    expect(state(cal, 'Spine').headingRad).toBeCloseTo(5 * DEG, 12);
    expect(state(cal, 'Spine').frameGen).toBe(2);
  });

  it('names the first pod that failed: the reference first, then the others in id order', () => {
    const cal = new Calibration(CFG);
    rest(cal, 'RightFoot', reports(80, BOX), 0, 600);
    rest(cal, 'Spine', reports(25, BOX), 0, 300); // stale at 610 ms
    for (let i = 0; i <= 20; i++) feed(cal, 'LeftHand', reports(2 * i, BOX), 30 * i); // moving
    // Spine (id 1) comes before LeftHand (id 5), in whatever order they were asked for.
    expect(reason(cal.registerBox('RightFoot', ['LeftHand', 'Spine', 'RightFoot'], at(610)))).toMatch(/^Spine: stale \(/);
    // The reference is checked before both.
    expect(reason(cal.registerBox('LeftHand', ['LeftHand', 'Spine', 'RightFoot'], at(610)))).toMatch(/^LeftHand: moving \(/);
    // A pod never seen.
    expect(reason(cal.registerBox('RightFoot', ['Head', 'RightFoot'], at(610)))).toBe('Head: missing (never seen)');
    for (const name of cal.pods()) expect(state(cal, name)).toMatchObject({ registration: 'none', frameGen: 0, headingRad: 0 });
  });

  it('up to maxTiltDeg between the ups a pod registers, and the reply gives the tilt; beyond it the pod is ambiguous', () => {
    const lean = (deg: number): RegisterResult => {
      const cal = new Calibration(CFG);
      rest(cal, 'Head', reports(25, BOX), 0, 600);
      // LeftHand leans `deg` from the box orientation about a level axis, and has its own heading offset.
      rest(cal, 'LeftHand', reports(-110, mul(fromAxisAngle([Math.cos(2), 0, Math.sin(2)], deg * DEG), BOX)), 0, 600);
      return cal.registerBox('Head', ['Head', 'LeftHand'], at(610));
    };
    const inside = registered(lean(29.9));
    expect(inside.pods[1].tiltRad).toBeCloseTo(29.9 * DEG, 12);
    expect(inside.pods[1].headingRad).toBeCloseTo(135 * DEG, 12);
    expect(reason(lean(30.1))).toBe("LeftHand: ambiguous (its up differs from Head's by 30.1 deg, more than 30 deg)");
    expect(reason(lean(180))).toMatch(/^LeftHand: ambiguous \(/);
  });

  it('a subset joins an existing frame: K_i = K_ref ⊗ twist_+Y(q_box,ref ⊗ q_box,i⁻¹), and the reference keeps its K', () => {
    const cal = new Calibration(CFG);
    rest(cal, 'Head', reports(15, BOX), 0, 600);
    rest(cal, 'Spine', reports(40, BOX), 0, 600);
    rest(cal, 'LeftHand', reports(-70, BOX), 0, 600);
    registered(cal.registerBox('Head', null, at(610)));
    expect(state(cal, 'Spine').headingRad).toBeCloseTo(-25 * DEG, 12);
    expect(state(cal, 'LeftHand').headingRad).toBeCloseTo(85 * DEG, 12);

    // LeftHand restarts: it comes back in epoch 1 with another heading, 130° off the true frame.
    // Spine and LeftHand are put in a common orientation again; Head is elsewhere and is not asked for.
    rest(cal, 'Head', reports(15, mul(TURNS[2], BOX2)), 1000, 1600);
    rest(cal, 'Spine', reports(40, BOX2), 1000, 1600);
    const back = rest(cal, 'LeftHand', reports(130, BOX2), 1000, 1600, { epoch: 1 });
    expect(back.cal).toEqual({ epoch: 1, frameGen: 2, zeroGen: 1, registration: 'recal', zero: 'none' });
    expect(back.qReg).toBe(back.qApp);

    const r = registered(cal.registerBox('Spine', ['Spine', 'LeftHand'], at(1610)));
    expect(r.reference).toBe('Spine');
    // The reference keeps the K it has: −25°. LeftHand gets K_ref ⊗ Y(40° − 130°): −115°, which is 15° − 130°,
    // what a registration against Head itself would give.
    expect(r.pods[0].name).toBe('Spine');
    expect(r.pods[0].headingRad).toBeCloseTo(-25 * DEG, 12);
    expect(r.pods[1].name).toBe('LeftHand');
    expect(r.pods[1].headingRad).toBeCloseTo(-115 * DEG, 12);
    expect(state(cal, 'Spine')).toMatchObject({ registration: 'ok', frameGen: 2 });
    expect(state(cal, 'LeftHand')).toMatchObject({ registration: 'ok', frameGen: 3, epoch: 1 });
    // Head was not in the set: untouched.
    expect(state(cal, 'Head')).toEqual({ epoch: 0, frameGen: 1, zeroGen: 0, registration: 'ok', zero: 'none', headingRad: 0 });

    // All three move together: LeftHand agrees with Head, though Head took no part in its registration.
    TURNS.forEach((turn, i) => {
      const world = mul(turn, BOX2);
      const t = 1630 + 30 * i;
      const head = feed(cal, 'Head', reports(15, world), t);
      const spine = feed(cal, 'Spine', reports(40, world), t);
      const hand = feed(cal, 'LeftHand', reports(130, world), t, { epoch: 1 });
      expect(angleBetween(hand.qReg, head.qReg)).toBeLessThan(1e-9);
      expect(angleBetween(spine.qReg, head.qReg)).toBeLessThan(1e-9);
      expect(head.qReg).toEqual(head.qApp);
    });
  });

  it('a reference in recal is accepted only when every registered pod is in the requested set', () => {
    const build = (): Calibration => {
      const cal = new Calibration(CFG);
      rest(cal, 'Head', reports(15, BOX), 0, 600);
      rest(cal, 'Spine', reports(40, BOX), 0, 600);
      rest(cal, 'LeftHand', reports(-70, BOX), 0, 600);
      registered(cal.registerBox('Head', null, at(610)));
      // Head restarts and comes back facing 95° off the true frame. Its K is identity again.
      rest(cal, 'Head', reports(95, BOX2), 1000, 1600, { epoch: 1 });
      rest(cal, 'Spine', reports(40, BOX2), 1000, 1600);
      rest(cal, 'LeftHand', reports(-70, BOX2), 1000, 1600);
      return cal;
    };
    const together = (cal: Calibration): void => {
      TURNS.forEach((turn, i) => {
        const world = mul(turn, BOX2);
        const t = 1630 + 30 * i;
        const head = feed(cal, 'Head', reports(95, world), t, { epoch: 1 });
        const spine = feed(cal, 'Spine', reports(40, world), t);
        const hand = feed(cal, 'LeftHand', reports(-70, world), t);
        expect(angleBetween(spine.qReg, head.qReg)).toBeLessThan(1e-9);
        expect(angleBetween(hand.qReg, head.qReg)).toBeLessThan(1e-9);
      });
    };

    // Head as the reference of Head and Spine would start a new frame and leave LeftHand in the old one.
    const cal = build();
    expect(state(cal, 'Head')).toMatchObject({ registration: 'recal', headingRad: 0 });
    const before = snapshot(cal, 1610);
    const refused = cal.registerBox('Head', ['Head', 'Spine'], at(1610));
    expect(reason(refused)).toMatch(/^Head: recal \(.*LeftHand/);
    expect(reason(refused)).toMatch(/^[\x20-\x7e]+$/);
    expect(snapshot(cal, 1610)).toEqual(before);

    // With every registered pod in the set it is accepted: a new frame, Head's new heading, for all three.
    const all = registered(cal.registerBox('Head', ['Head', 'Spine', 'LeftHand'], at(1610)));
    expect(all.pods[0]).toEqual({ name: 'Head', headingRad: 0, tiltRad: 0, samples: 17 });
    expect(all.pods[1].headingRad).toBeCloseTo(55 * DEG, 12);
    expect(all.pods[2].headingRad).toBeCloseTo(165 * DEG, 12);
    together(cal);

    // "No names" asks for every fresh pod, which is every registered pod here: accepted too.
    const everyone = build();
    expect(registered(everyone.registerBox('Head', null, at(1610))).pods.map((p) => p.name)).toEqual(['Head', 'Spine', 'LeftHand']);
    together(everyone);

    // The other way out: a registered pod as the reference. Head then joins the old frame, and LeftHand, which is
    // not asked for, stays in it.
    const joined = build();
    const viaSpine = registered(joined.registerBox('Spine', ['Spine', 'Head'], at(1610)));
    expect(viaSpine.pods.map((p) => p.name)).toEqual(['Head', 'Spine']);
    expect(viaSpine.pods[0].headingRad).toBeCloseTo(-80 * DEG, 12);
    expect(viaSpine.pods[1].headingRad).toBeCloseTo(-25 * DEG, 12);
    expect(state(joined, 'LeftHand')).toMatchObject({ registration: 'ok', frameGen: 1 });
    together(joined);

    // A restarted pod that is not the reference needs no such care.
    const other = build();
    registered(other.registerBox('Spine', ['Spine', 'Head'], at(1610)));
    expect(state(other, 'Head')).toMatchObject({ registration: 'ok', epoch: 1 });
  });

  it('a reference that was never registered is accepted only when every registered pod is in the requested set', () => {
    // Head and Spine are registered (reference Head). LeftHand is first heard later: its registration is none and its
    // K identity, as for a restarted pod, so registering to it starts a new frame, its own.
    const build = (): Calibration => {
      const cal = new Calibration(CFG);
      rest(cal, 'Head', reports(15, BOX), 0, 600);
      rest(cal, 'Spine', reports(40, BOX), 0, 600);
      registered(cal.registerBox('Head', null, at(610)));
      rest(cal, 'Head', reports(15, BOX2), 1000, 1600);
      rest(cal, 'Spine', reports(40, BOX2), 1000, 1600);
      rest(cal, 'LeftHand', reports(-70, BOX2), 1000, 1600);
      return cal;
    };
    /** The pods given, moving together: every registered one points each axis the same way. */
    const together = (cal: Calibration, names: string[]): void => {
      const offset: Record<string, number> = { Head: 15, Spine: 40, LeftHand: -70 };
      TURNS.forEach((turn, i) => {
        const [first, ...others] = names.map((name) => feed(cal, name, reports(offset[name], mul(turn, BOX2)), 1630 + 30 * i));
        for (const o of others) for (const axis of [AXIS_X, AXIS_Y, AXIS_Z]) nearV(rotate(o.qReg, axis), rotate(first.qReg, axis), 1e-9);
      });
    };

    // Applied, this would move Head into LeftHand's frame and leave Spine in Head's old one, 15° − (−70°) = 85° away,
    // with all three saying ok.
    const cal = build();
    expect(state(cal, 'LeftHand')).toMatchObject({ registration: 'none', headingRad: 0 });
    const before = snapshot(cal, 1610);
    expect(reason(cal.registerBox('LeftHand', ['LeftHand', 'Head'], at(1610)))).toBe(
      'LeftHand: unregistered (it is not registered, so registering to it would leave Spine in the old frame; ' +
        'name it too or choose a registered reference)',
    );
    expect(snapshot(cal, 1610)).toEqual(before);
    // Every registered pod left out is named.
    expect(reason(cal.registerBox('LeftHand', ['LeftHand'], at(1610)))).toMatch(/^LeftHand: unregistered \(.* leave Head, Spine in the old frame; name them too/);
    expect(snapshot(cal, 1610)).toEqual(before);

    // With every registered pod in the set it is accepted: a new frame, LeftHand's, for all three. K = Y(−70° − offset).
    const all = registered(cal.registerBox('LeftHand', ['LeftHand', 'Head', 'Spine'], at(1610)));
    expect(all.pods.map((p) => [p.name, p.headingRad])).toEqual([
      ['Head', expect.closeTo(-85 * DEG, 12)],
      ['Spine', expect.closeTo(-110 * DEG, 12)],
      ['LeftHand', 0],
    ]);
    together(cal, ['Head', 'Spine', 'LeftHand']);

    // A reference alone asks for every fresh pod, which includes every registered pod here: accepted too.
    const alone = build();
    expect(registered(alone.registerBox('LeftHand', null, at(1610))).pods.map((p) => p.name)).toEqual(['Head', 'Spine', 'LeftHand']);
    together(alone, ['Head', 'Spine', 'LeftHand']);

    // The other way out: a registered reference. LeftHand joins the old frame and Spine, not asked for, stays in it.
    const joined = build();
    const viaHead = registered(joined.registerBox('Head', ['Head', 'LeftHand'], at(1610)));
    expect(viaHead.pods.map((p) => [p.name, p.headingRad])).toEqual([
      ['Head', 0],
      ['LeftHand', expect.closeTo(85 * DEG, 12)],
    ]);
    expect(state(joined, 'Spine')).toMatchObject({ registration: 'ok', frameGen: 1 });
    together(joined, ['Head', 'Spine', 'LeftHand']);

    // With no registered pod left, as after clearRegistration, there is no old frame to leave behind.
    const cleared = build();
    cleared.clearRegistration();
    registered(cleared.registerBox('LeftHand', ['LeftHand', 'Head'], at(1610)));
    expect(state(cleared, 'Spine')).toMatchObject({ registration: 'none' });
    together(cleared, ['Head', 'LeftHand']);
  });

  it('no names: a pod first in id order that is not registered is refused as the reference while a registered pod is silent', () => {
    // Spine and LeftHand are registered (reference Spine). Head, first heard later, is the first fresh pod in id order;
    // LeftHand is silent at the request, so it is not fresh and would not be in the set.
    const cal = new Calibration(CFG);
    rest(cal, 'Spine', reports(40, BOX), 0, 600);
    rest(cal, 'LeftHand', reports(-70, BOX), 0, 600);
    registered(cal.registerBox('Spine', null, at(610)));
    rest(cal, 'Head', reports(15, BOX2), 1000, 1600);
    rest(cal, 'Spine', reports(40, BOX2), 1000, 1600);
    rest(cal, 'LeftHand', reports(-70, BOX2), 1000, 1300); // 0.31 s old at 1610 ms
    const before = snapshot(cal, 1610);
    expect(reason(cal.registerBox(null, null, at(1610)))).toMatch(/^Head: unregistered \(.* leave LeftHand in the old frame/);
    expect(snapshot(cal, 1610)).toEqual(before);
    // Spine as the reference: Head joins the frame LeftHand is in, and the three agree once LeftHand is heard again.
    const r = registered(cal.registerBox('Spine', null, at(1610)));
    expect(r.pods.map((p) => [p.name, p.headingRad])).toEqual([
      ['Head', expect.closeTo(25 * DEG, 12)],
      ['Spine', 0],
    ]);
    const world = mul(TURNS[2], BOX2);
    const head = feed(cal, 'Head', reports(15, world), 1630);
    const spine = feed(cal, 'Spine', reports(40, world), 1630);
    const hand = feed(cal, 'LeftHand', reports(-70, world), 1630);
    for (const axis of [AXIS_X, AXIS_Y, AXIS_Z]) {
      nearV(rotate(head.qReg, axis), rotate(spine.qReg, axis), 1e-9);
      nearV(rotate(hand.qReg, axis), rotate(spine.qReg, axis), 1e-9);
    }
  });

  it('a pod upside down against the reference is ambiguous whatever maxTiltDeg says: no heading relates them', () => {
    // validateConfig allows a maxTiltDeg of 180, which lets every tilt through. Ups that are opposite (a half turn
    // about a level axis between the two poses) are the one case where twist_+Y is undefined: headingCorrection gives
    // identity for it, and registering that K would say ok for a heading that was never measured.
    const flip = fromAxisAngle([Math.cos(2), 0, Math.sin(2)], Math.PI);
    const cal = new Calibration({ ...CFG, maxTiltDeg: 180 });
    rest(cal, 'Head', reports(25, BOX), 0, 600);
    rest(cal, 'Spine', reports(-50, mul(flip, BOX)), 0, 600);
    const before = snapshot(cal, 610);
    expect(reason(cal.registerBox('Head', ['Head', 'Spine'], at(610)))).toBe(
      "Spine: ambiguous (its up is opposite to Head's (180.0 deg), so no heading relates them)",
    );
    expect(snapshot(cal, 610)).toEqual(before);

    // 170° is far from a common orientation, but a heading is defined there, and a maxTiltDeg of 180 accepts it: the
    // K found is the offsets' difference, 25° − (−50°), and the registered poses then differ by the lean alone.
    const lean = fromAxisAngle([Math.cos(2), 0, Math.sin(2)], 170 * DEG);
    const wide = new Calibration({ ...CFG, maxTiltDeg: 180 });
    rest(wide, 'Head', reports(25, BOX), 0, 600);
    rest(wide, 'Spine', reports(-50, mul(lean, BOX)), 0, 600);
    const r = registered(wide.registerBox('Head', ['Head', 'Spine'], at(610)));
    expect(r.pods[1].tiltRad).toBeCloseTo(170 * DEG, 12);
    expect(r.pods[1].headingRad).toBeCloseTo(75 * DEG, 12);
    const head = feed(wide, 'Head', reports(25, BOX), 630);
    const spine = feed(wide, 'Spine', reports(-50, mul(lean, BOX)), 630);
    // Head's frame is the true one turned by 25°: there the lean is about Y(25°)·u, an axis that stays where it is.
    const axis = rotate(yaw(25), [Math.cos(2), 0, Math.sin(2)]);
    nearV(rotate(mul(spine.qReg, conj(head.qReg)), axis), axis, 1e-12);
    expect(angleOf(mul(spine.qReg, conj(head.qReg)))).toBeCloseTo(170 * DEG, 12);
  });

  it('whatever the order of registrations, restarts and clears, the registered pods share one frame; a refusal changes nothing', () => {
    // A random session of five pods, each reporting with its own heading offset, which a restart draws again. Each
    // round the pods heard rest together in one pose for 600 ms (some are silent, turning or leaning), and then one
    // request with a random reference and set is made. F_i = K_i ⊗ Y(offset_i) is the turn from the true frame to
    // pod i's registered frame: every registered pod must have the same one.
    const r = makeRng(71);
    const names = ['Head', 'Spine', 'LeftHand', 'RightHand', 'RightFoot'];
    const offsets = new Map<string, { epoch: number; deg: number }>();
    const cal = new Calibration(CFG);
    const causes = new Map<string, number>();
    let applied = 0;
    const look = (): unknown => cal.pods().map((n) => [cal.podState(n), cal.registered(n, PROBE)]);
    const frameAxes = (): Vec3[][] =>
      cal.pods().flatMap((n) => {
        const o = offsets.get(n);
        if (!o || state(cal, n).registration !== 'ok') return [];
        const f = cal.registered(n, yaw(o.deg));
        return [[rotate(f, AXIS_X), rotate(f, AXIS_Z)]];
      });
    for (let round = 0; round < 400; round++) {
      const t0 = 1000 * round;
      const box = mul(fromAxisAngle([r.gauss(), r.gauss(), r.gauss()], r.next() * Math.PI), yaw(r.next() * 360));
      const lean = fromAxisAngle([Math.cos(round), 0, Math.sin(round)], 45 * DEG);
      for (const name of names) {
        let o = offsets.get(name);
        let restart = false;
        if (!o) {
          if (r.next() < 0.25) continue; // not heard yet
          o = { epoch: 0, deg: r.next() * 360 - 180 };
          offsets.set(name, o);
        } else if (r.next() < 0.08) {
          o.epoch++;
          o.deg = r.next() * 360 - 180;
          restart = true;
        }
        // 10 %: silent from 300 ms on (stale at 610 ms); 5 %: turning 2° a sample (moving); 5 %: leaning 45° (ambiguous).
        const mode = r.next();
        for (let t = t0; t <= t0 + (mode < 0.1 ? 300 : 600); t += 30) {
          const world = mode >= 0.1 && mode < 0.15 ? mul(yaw((t - t0) / 15), box) : mode >= 0.15 && mode < 0.2 ? mul(lean, box) : box;
          feed(cal, name, reports(o.deg, world), t, { epoch: o.epoch, restart: restart && t === t0 });
        }
      }
      if (r.next() < 0.05) cal.clearRegistration();
      const reference = r.next() < 0.3 ? null : names[Math.floor(r.next() * names.length)];
      const pods = r.next() < 0.3 ? null : names.filter(() => r.next() < 0.5);
      const before = look();
      const res = cal.registerBox(reference, pods, at(t0 + 610));
      if (res.ok) {
        applied++;
      } else {
        expect(look()).toEqual(before);
        const cause = /^[A-Za-z]+: ([a-z]+) \(/.exec(res.reason)?.[1] ?? res.reason;
        causes.set(cause, (causes.get(cause) ?? 0) + 1);
      }
      const [first, ...others] = frameAxes();
      for (const axes of others) axes.forEach((v, i) => nearV(v, first[i], 1e-9));
    }
    // The session reached every case: a test that never met them would prove nothing.
    expect(applied).toBeGreaterThan(100);
    for (const cause of ['stale', 'moving', 'ambiguous', 'recal', 'unregistered']) expect(causes.get(cause) ?? 0).toBeGreaterThan(5);
  });

  it('a zero survives registration: D_reg = K·D_app·K⁻¹, the same turn seen in the new world frame', () => {
    const cal = new Calibration(CFG);
    const turn = fromAxisAngle([1, -2, 0.5], 1.3);
    rest(cal, 'Head', reports(15, BOX), 0, 600);
    rest(cal, 'LeftHand', reports(-70, BOX), 0, 600);
    expect(cal.zeroPod('LeftHand', at(600)).ok).toBe(true);
    // Unregistered: the turn in LeftHand's own world frame, Y(−70°)·M·Y(−70°)⁻¹.
    const dApp = delta(feed(cal, 'LeftHand', reports(-70, mul(turn, BOX)), 630));
    expect(angleBetween(dApp, mul(yaw(-70), mul(turn, yaw(70))))).toBeLessThan(1e-12);

    // Back in the box, then registered to Head: K = Y(15° − (−70°)) = Y(85°).
    rest(cal, 'Head', reports(15, BOX), 660, 1260);
    rest(cal, 'LeftHand', reports(-70, BOX), 660, 1260);
    const before = state(cal, 'LeftHand');
    registered(cal.registerBox('Head', ['Head', 'LeftHand'], at(1260)));
    // The zero is not invalidated and not taken again: only the frame changes.
    expect(state(cal, 'LeftHand')).toMatchObject({ zero: 'ok', zeroGen: before.zeroGen, frameGen: before.frameGen + 1, registration: 'ok' });

    const o = feed(cal, 'LeftHand', reports(-70, mul(turn, BOX)), 1290);
    const K = yaw(85);
    expect(angleBetween(delta(o), mul(K, mul(dApp, conj(K))))).toBeLessThan(1e-12);
    // That is the turn in the reference's world frame, Y(15°)·M·Y(15°)⁻¹.
    expect(angleBetween(delta(o), mul(yaw(15), mul(turn, yaw(-15))))).toBeLessThan(1e-12);
    // On vectors: K takes the old world frame to the new one, and the delta turns K·v as it turned v.
    for (const v of [AXIS_X, AXIS_Y, AXIS_Z]) nearV(rotate(delta(o), rotate(K, v)), rotate(K, rotate(dApp, v)));
    // At the zero pose the delta is identity, as before.
    expect(angleBetween(delta(feed(cal, 'LeftHand', reports(-70, BOX), 1320)), IDENTITY)).toBeLessThan(1e-12);
  });

  it('registering again replaces K and increases frameGen each time', () => {
    const cal = new Calibration(CFG);
    rest(cal, 'Head', reports(25, BOX), 0, 600);
    rest(cal, 'LeftHand', reports(-110, BOX), 0, 600);
    registered(cal.registerBox('Head', null, at(610)));
    registered(cal.registerBox('Head', null, at(610)));
    expect(state(cal, 'Head')).toMatchObject({ frameGen: 2, headingRad: 0 });
    expect(state(cal, 'LeftHand').frameGen).toBe(2);
    expect(state(cal, 'LeftHand').headingRad).toBeCloseTo(135 * DEG, 12);
    // The other pod as the reference: it keeps its 135°, and Head takes it too. The frame is the same.
    const r = registered(cal.registerBox('LeftHand', null, at(610)));
    expect(r.pods[0].headingRad).toBeCloseTo(0, 12);
    expect(r.pods[1].headingRad).toBeCloseTo(135 * DEG, 12);
  });

  it('clearRegistration removes every registration; frameGen increases only for the pods that were registered', () => {
    const cal = new Calibration(CFG);
    rest(cal, 'Head', reports(15, BOX), 0, 600);
    rest(cal, 'Spine', reports(40, BOX), 0, 600);
    rest(cal, 'LeftHand', reports(-70, BOX), 0, 600);
    rest(cal, 'RightFoot', reports(5, BOX), 0, 600);
    registered(cal.registerBox('Head', ['Head', 'Spine', 'LeftHand'], at(610)));
    expect(cal.zeroPod('Spine', at(610)).ok).toBe(true);
    const turn = fromAxisAngle([1, -2, 0.5], 1.3);
    // Spine restarts: its registration is recal, its K already identity.
    rest(cal, 'Spine', reports(40, BOX), 1000, 1600, { epoch: 1 });
    rest(cal, 'LeftHand', reports(-70, BOX), 1000, 1600);
    expect(cal.zeroPod('LeftHand', at(1600)).ok).toBe(true);
    const dReg = delta(feed(cal, 'LeftHand', reports(-70, mul(turn, BOX)), 1630));
    expect(angleBetween(dReg, mul(yaw(15), mul(turn, yaw(-15))))).toBeLessThan(1e-12);

    cal.clearRegistration();
    expect(state(cal, 'Head')).toEqual({ epoch: 0, frameGen: 2, zeroGen: 0, registration: 'none', zero: 'none', headingRad: 0 });
    expect(state(cal, 'LeftHand')).toEqual({ epoch: 0, frameGen: 2, zeroGen: 1, registration: 'none', zero: 'ok', headingRad: 0 });
    // Spine: frameGen 1 from the registration, 2 from the restart; the clearing adds nothing, and recal becomes none.
    expect(state(cal, 'Spine')).toEqual({ epoch: 1, frameGen: 2, zeroGen: 2, registration: 'none', zero: 'recal', headingRad: 0 });
    expect(state(cal, 'RightFoot')).toEqual({ epoch: 0, frameGen: 0, zeroGen: 0, registration: 'none', zero: 'none', headingRad: 0 });

    // K is identity again, and the zero has survived: the delta is back in the pod's own world frame.
    const o = feed(cal, 'LeftHand', reports(-70, mul(turn, BOX)), 1660);
    expect(o.qReg).toBe(o.qApp);
    expect(angleBetween(delta(o), mul(yaw(-70), mul(turn, yaw(70))))).toBeLessThan(1e-12);
    // Clearing twice changes nothing more.
    cal.clearRegistration();
    expect(state(cal, 'LeftHand').frameGen).toBe(2);
  });

  it('from noisy still windows the heading is recovered within 0.1° (0.05° rms a sample and axis, 17 samples a pod)', () => {
    const r = makeRng(7);
    const sigma = 0.05 * DEG;
    const noisy = (q: Quat): Quat => mul(exp([r.gauss() * sigma, r.gauss() * sigma, r.gauss() * sigma]), q);
    const cal = new Calibration(CFG);
    for (let t = 0; t <= 600; t += 30) {
      feed(cal, 'Head', noisy(reports(25, BOX)), t);
      feed(cal, 'LeftHand', noisy(reports(-110, BOX)), t);
    }
    const res = registered(cal.registerBox('Head', null, at(610)));
    // The mean of 17 samples has 0.05°/√17 = 0.012° rms an axis; two pods, so the heading has about 0.017° rms.
    expect(Math.abs(angleDiff(res.pods[1].headingRad, 135 * DEG))).toBeLessThan(0.1 * DEG);
    expect(res.pods[1].tiltRad).toBeLessThan(0.1 * DEG);
    const a = feed(cal, 'Head', reports(25, mul(TURNS[2], BOX)), 630);
    const b = feed(cal, 'LeftHand', reports(-110, mul(TURNS[2], BOX)), 630);
    expect(angleBetween(a.qReg, b.qReg)).toBeLessThan(0.1 * DEG);
  });
});

describe('a restart', () => {
  /** Head and LeftHand registered (K of LeftHand: 135°) and zeroed, at rest in the box until 600 ms. */
  function calibrated(representative?: Representative): Calibration {
    const cal = new Calibration(CFG, representative);
    rest(cal, 'Head', reports(25, BOX), 0, 600);
    rest(cal, 'LeftHand', reports(-110, BOX), 0, 600);
    registered(cal.registerBox('Head', null, at(610)));
    taken(cal.zeroPod('Head', at(610)));
    taken(cal.zeroPod('LeftHand', at(610)));
    return cal;
  }

  it('makes the zero and the registration recal, K identity, increases both generations and empties the window', () => {
    const windows: number[] = [];
    const cal = calibrated((qs) => {
      windows.push(qs.length);
      return signAlignedMean(qs);
    });
    const before = feed(cal, 'LeftHand', reports(-110, BOX), 630);
    expect(before.cal).toEqual({ epoch: 0, frameGen: 1, zeroGen: 1, registration: 'ok', zero: 'ok' });
    expect(angleBetween(before.qReg, mul(yaw(135), before.qApp))).toBeLessThan(1e-12);
    expect(before.delta).toBeDefined();
    expect(taken(cal.capture('LeftHand', at(630))).samples).toBe(17);

    // The pod restarts where it lies. Its first packet is flagged; its orientation starts at identity (brief §2.8).
    const o = feed(cal, 'LeftHand', IDENTITY, 660, { epoch: 1, restart: true });
    expect(o.cal).toEqual({ epoch: 1, frameGen: 2, zeroGen: 2, registration: 'recal', zero: 'recal' });
    expect(o.qReg).toBe(o.qApp);
    expect('delta' in o).toBe(false);
    expect(state(cal, 'LeftHand')).toEqual({ epoch: 1, frameGen: 2, zeroGen: 2, registration: 'recal', zero: 'recal', headingRad: 0 });
    expect(cal.registered('LeftHand', PROBE)).toBe(PROBE);

    // The window holds the first sample of the new epoch and nothing of the old one.
    const c = taken(cal.capture('LeftHand', at(660)));
    expect([c.samples, c.still, c.epoch]).toEqual([1, false, 1]);
    expect(c.qApp).toBe(o.qApp);
    expect(windows[windows.length - 1]).toBe(1);

    // The next packets of the epoch are no further restart.
    const next = feed(cal, 'LeftHand', IDENTITY, 690, { epoch: 1 });
    expect(next.cal).toEqual(o.cal);
    expect(windows.length).toBeGreaterThan(0);
  });

  it('the old samples are gone even when the pod comes back in the pose it had', () => {
    // minSamples 1, so that a window of one sample is still and reports its size.
    const cal = new Calibration({ ...CFG, minSamples: 1 });
    rest(cal, 'Head', BOX, 0, 600);
    expect(taken(cal.capture('Head', at(600)))).toMatchObject({ still: true, samples: 17 });
    feed(cal, 'Head', BOX, 630, { epoch: 1, restart: true });
    expect(taken(cal.capture('Head', at(630)))).toMatchObject({ still: true, samples: 1, epoch: 1 });
  });

  it('an epoch change without the flag is applied as a restart', () => {
    // The flagged packet was dropped by the mapper (a quaternion that could not be normalised); S5 sees the epoch.
    const cal = calibrated();
    const o = feed(cal, 'LeftHand', IDENTITY, 660, { epoch: 1, restart: false });
    expect(o.cal).toEqual({ epoch: 1, frameGen: 2, zeroGen: 2, registration: 'recal', zero: 'recal' });
    expect(o.qReg).toBe(o.qApp);
    expect('delta' in o).toBe(false);
    expect(taken(cal.capture('LeftHand', at(660))).samples).toBe(1);
    // Applied once: the same epoch again changes nothing.
    expect(feed(cal, 'LeftHand', IDENTITY, 690, { epoch: 1 }).cal).toEqual(o.cal);
  });

  it('the flag is applied whatever the epoch says, and on a held packet too', () => {
    const cal = calibrated();
    const o = feed(cal, 'LeftHand', IDENTITY, 660, { epoch: 0, restart: true, fresh: false });
    expect(o.cal).toEqual({ epoch: 0, frameGen: 2, zeroGen: 2, registration: 'recal', zero: 'recal' });
    // Not fresh: the emptied window got nothing.
    expect(reason(cal.capture('LeftHand', at(660)))).toMatch(/^LeftHand: stale \(no fresh sample/);
  });

  it('leaves every other pod untouched', () => {
    const cal = calibrated();
    const before = state(cal, 'Head');
    const window = cal.capture('Head', at(630));
    feed(cal, 'LeftHand', IDENTITY, 630, { epoch: 1, restart: true });
    expect(state(cal, 'Head')).toEqual(before);
    expect(cal.capture('Head', at(630))).toEqual(window);
    const head = feed(cal, 'Head', reports(25, BOX), 660);
    expect(head.cal).toEqual({ epoch: 0, frameGen: 1, zeroGen: 1, registration: 'ok', zero: 'ok' });
    expect(angleBetween(delta(head), IDENTITY)).toBeLessThan(1e-12);
  });

  it('with nothing to invalidate, none stays none and the generations still increase', () => {
    const cal = new Calibration(CFG);
    rest(cal, 'Head', BOX, 0, 300);
    const o = feed(cal, 'Head', IDENTITY, 330, { epoch: 1, restart: true });
    expect(o.cal).toEqual({ epoch: 1, frameGen: 1, zeroGen: 1, registration: 'none', zero: 'none' });
    // A second restart of a pod already in recal: recal stays recal.
    const cal2 = calibrated();
    feed(cal2, 'LeftHand', IDENTITY, 660, { epoch: 1, restart: true });
    const again = feed(cal2, 'LeftHand', IDENTITY, 2000, { epoch: 2, restart: true });
    expect(again.cal).toEqual({ epoch: 2, frameGen: 3, zeroGen: 3, registration: 'recal', zero: 'recal' });
  });

  it('afterwards a new zero is ok again, and the registration stays recal until the pod is registered again', () => {
    const cal = calibrated();
    // LeftHand restarts and settles, 60° off the true frame now; Head stays in the box.
    rest(cal, 'LeftHand', reports(60, BOX), 1000, 1600, { epoch: 1 });
    rest(cal, 'Head', reports(25, BOX), 1000, 1600);
    const z = taken(cal.zeroPod('LeftHand', at(1610)));
    expect([z.still, z.epoch]).toEqual([true, 1]);
    expect(state(cal, 'LeftHand')).toEqual({ epoch: 1, frameGen: 2, zeroGen: 3, registration: 'recal', zero: 'ok', headingRad: 0 });
    const o = feed(cal, 'LeftHand', reports(60, mul(TURNS[1], BOX)), 1630, { epoch: 1 });
    expect(o.qReg).toBe(o.qApp);
    expect(angleBetween(delta(o), mul(yaw(60), mul(TURNS[1], yaw(-60))))).toBeLessThan(1e-12);

    rest(cal, 'LeftHand', reports(60, BOX), 1660, 2260, { epoch: 1 });
    rest(cal, 'Head', reports(25, BOX), 1660, 2260);
    registered(cal.registerBox('Head', ['Head', 'LeftHand'], at(2270)));
    const s = state(cal, 'LeftHand');
    expect(s).toMatchObject({ epoch: 1, frameGen: 3, zeroGen: 3, registration: 'ok', zero: 'ok' });
    expect(s.headingRad).toBeCloseTo(-35 * DEG, 12);
  });
});

describe('podState, pods and registered', () => {
  it('podState is null for a pod never seen; pods() lists the pods seen, in id order', () => {
    const cal = new Calibration(CFG);
    expect(cal.pods()).toEqual([]);
    expect(cal.podState('Head')).toBeNull();
    for (const name of ['RightShoulder', 'LeftHand', 'Head', 'Spine', 'LeftHand']) feed(cal, name, BOX, 0);
    expect(cal.pods()).toEqual(['Head', 'Spine', 'LeftHand', 'RightShoulder']);
    expect(cal.podState('HipsAlt')).toBeNull();
  });

  it('registered() is K ⊗ q for a registered pod, and q itself for any other', () => {
    const cal = new Calibration(CFG);
    rest(cal, 'Head', reports(25, BOX), 0, 600);
    rest(cal, 'LeftHand', reports(-110, BOX), 0, 600);
    rest(cal, 'Spine', reports(3, BOX), 0, 600);
    registered(cal.registerBox('Head', ['Head', 'LeftHand'], at(610)));
    const r = makeRng(61);
    for (let i = 0; i < 20; i++) {
      const q = randomUnit(r);
      expect(angleBetween(cal.registered('LeftHand', q), mul(yaw(135), q))).toBeLessThan(1e-12);
      expect(cal.registered('Head', q)).toEqual(q);
      expect(cal.registered('Spine', q)).toBe(q);
      expect(cal.registered('Nobody', q)).toBe(q);
    }
  });
});
