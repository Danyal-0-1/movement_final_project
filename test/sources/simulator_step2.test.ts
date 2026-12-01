import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { type Config, type SimMotion, loadConfig } from '../../src/core/config.js';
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
  fromAxisAngle,
  mul,
  pow,
  rotate,
} from '../../src/core/quat.js';
import type { Chunk, PodRec, PodSample, Quat, Rec, Vec3 } from '../../src/core/types.js';
import { FrameMapper } from '../../src/orient/frames.js';
import { type TruthRecord, SimulatorCore, motionAt } from '../../src/sources/simulator.js';
import { PodState } from '../../src/state/health.js';
import { FIXED_WALL_MS, parseChunks, simConfig } from '../sim_helpers.js';

/**
 * The simulator additions of step 2 (docs/STEP2_INTERFACES.md §11, D-38): step and sequence motions, stalls,
 * startCount and startMs, the truth hook, and the scenario files of config/scenarios/.
 */

type Sample = Extract<TruthRecord, { kind: 'sample' }>;
type Delivery = Extract<TruthRecord, { kind: 'delivery' }>;

/**
 * The pod sends each component as trunc(x·32767) (brief §2.2): each is off by less than 1/32767, so the decoded
 * quaternion is within 2/32767 (four components) of the sent unit one, which turns it by at most about 2·2/32767 rad
 * = 0.007°. A decoded pose is compared with the planted one at this tolerance.
 */
const ENCODING_DEG = 0.01;
/** Poses computed from the same planted numbers agree to rounding; 1e−6° is far above it and far below any error. */
const EXACT_DEG = 1e-6;

const SCENARIOS = fileURLToPath(new URL('../../config/scenarios/', import.meta.url));
const scenario = (file: string): Config => loadConfig({ file: join(SCENARIOS, file) }).config;

interface Run {
  chunks: Chunk[];
  samples: Sample[];
  deliveries: Delivery[];
  core: SimulatorCore;
}

/** Simulates `durationS` seconds, keeping the truth records when `hook` is on. */
function run(c: Config, durationS: number, hook = true): Run {
  const core = new SimulatorCore(c.simulator, c.sources.heartbeatMs, FIXED_WALL_MS);
  const samples: Sample[] = [];
  const deliveries: Delivery[] = [];
  if (hook) {
    core.onTruth = (r) => {
      if (r.kind === 'sample') samples.push(r);
      else deliveries.push(r);
    };
  }
  const chunks: Chunk[] = [];
  while (core.timeMs < durationS * 1000) {
    const ch = core.step();
    if (ch) chunks.push(ch);
  }
  return { chunks, samples, deliveries, core };
}

const records = (c: Config, chunks: Chunk[]): Rec[] => parseChunks(c, chunks).recs;
const podRecs = (c: Config, chunks: Chunk[], id?: number): PodRec[] =>
  records(c, chunks).filter((r): r is PodRec => r.kind === 'pod' && (id === undefined || r.id === id));
const shape = (chunks: Chunk[]): [bigint, number, number][] => chunks.map((ch) => [ch.tArrivalNs, ch.tWallMs, ch.bytes.length]);

/** The run's own frame map (pod → app, +Y up), as a scorer applies it to a pod-frame quaternion. */
function appMapper(c: Config): (q: Quat) => Quat {
  const mapper = new FrameMapper(c.orient);
  return (q) => {
    const s: PodSample = {
      rec: { kind: 'pod', id: 5, name: 'LeftHand', batt: 1, q, count: 0, ms: 0, tArrivalNs: 0n },
      held: false,
      gap: 0,
      restart: false,
      status: 'fresh',
    };
    return mapper.toApp(s)!.qApp;
  };
}

function expectVec(a: Vec3, b: Vec3, tol = 1e-12): void {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(tol);
}

const deg = (a: Quat, b: Quat): number => angleBetween(a, b) / DEG;
const ry = (d: number): Quat => fromAxisAngle(AXIS_Y, d * DEG);

describe('simulator: step and sequence motions (D-38)', () => {
  it('step: identity before atS, then the planted turn about its axis, kept', () => {
    const m: SimMotion = { kind: 'step', axis: [0, 0, 1], angleDeg: 90, atS: 4 };
    expect(deg(motionAt(m, 0), IDENTITY)).toBe(0);
    expect(deg(motionAt(m, 3.999), IDENTITY)).toBe(0);
    const q = motionAt(m, 4);
    // +90° about +Z takes +X to +Y and +Y to −X, and leaves +Z where it is.
    expectVec(rotate(q, [1, 0, 0]), [0, 1, 0]);
    expectVec(rotate(q, [0, 1, 0]), [-1, 0, 0]);
    expectVec(rotate(q, [0, 0, 1]), [0, 0, 1]);
    expect(motionAt(m, 1000)).toEqual(q);
    // A negative angle turns the other way: −90° about +Z takes +X to −Y.
    expectVec(rotate(motionAt({ ...m, angleDeg: -90 }, 5), [1, 0, 0]), [0, -1, 0]);
  });

  it('step with periodS: a square wave from atS, turned for the first half of every period, at rest for the second', () => {
    const m: SimMotion = { kind: 'step', axis: [1, 0, 0], angleDeg: 45, atS: 1, periodS: 2 };
    const turned = fromAxisAngle(AXIS_X, 45 * DEG);
    // Times that are exact in binary, so each edge is tested exactly.
    for (const t of [1, 1.5, 1.999, 3, 3.5, 101]) expect(deg(motionAt(m, t), turned)).toBeLessThan(1e-12);
    for (const t of [0, 0.999, 2, 2.5, 2.999, 4, 4.5, 102]) expect(deg(motionAt(m, t), IDENTITY)).toBe(0);
  });

  it('sequence: each pose held holdS, then the next; loop starts again; without loop the last pose stays', () => {
    const poses = [
      { axis: [0, 0, 1] as Vec3, angleDeg: 0 },
      { axis: [0, 1, 0] as Vec3, angleDeg: 90 },
      { axis: [1, 0, 0] as Vec3, angleDeg: 90 },
    ];
    const loop: SimMotion = { kind: 'sequence', holdS: 3, poses, loop: true };
    const once: SimMotion = { kind: 'sequence', holdS: 3, poses };
    for (const t of [0, 1.5, 2.999, 9, 10.5, 18]) expect(deg(motionAt(loop, t), IDENTITY)).toBe(0);
    // Pose 1, +90° about +Y: takes +Z to +X. Pose 2, +90° about +X: takes +Y to +Z.
    for (const t of [3, 4.5, 12, 13.5]) expectVec(rotate(motionAt(loop, t), [0, 0, 1]), [1, 0, 0]);
    for (const t of [6, 7.5, 15, 17.999]) expectVec(rotate(motionAt(loop, t), [0, 1, 0]), [0, 0, 1]);
    for (const t of [6, 9, 100]) expectVec(rotate(motionAt(once, t), [0, 1, 0]), [0, 0, 1]);
  });

  it('step and sequence poses reach the stream exactly at their times (each packet, at its sample’s decode)', () => {
    const step: SimMotion = { kind: 'step', axis: [0, 0, 1], angleDeg: 90, atS: 1, periodS: 1 };
    const seq: SimMotion = {
      kind: 'sequence',
      holdS: 0.5,
      loop: true,
      poses: [
        { axis: [0, 0, 1], angleDeg: 0 },
        { axis: [0, 1, 0], angleDeg: 90 },
        { axis: [1, 0, 0], angleDeg: -60 },
      ],
    };
    const c = simConfig({ seed: 5, noiseDegRms: 0, pods: [{ id: 2, motion: step }, { id: 6, motion: seq }] });
    const r = run(c, 4);
    for (const [id, m] of [
      [2, step],
      [6, seq],
    ] as [number, SimMotion][]) {
      const recs = podRecs(c, r.chunks, id);
      const mine = r.deliveries.filter((d) => d.id === id);
      const senseMs = new Map(r.samples.filter((s) => s.id === id).map((s) => [s.index, s.tSenseMs]));
      const seen = new Set<string>();
      recs.forEach((rec, k) => {
        expect(rec.count).toBe(mine[k].count);
        const planted = motionAt(m, senseMs.get(mine[k].index)! / 1000);
        expect(deg(rec.q, planted)).toBeLessThan(ENCODING_DEG);
        seen.add(JSON.stringify(planted));
      });
      expect(seen.size).toBe(id === 2 ? 2 : 3); // every pose of the motion was sent
    }
  });
});

describe('simulator: stalls (D-38)', () => {
  it('a stall: held frames exactly over its window, the same bytes outside it, and no random draw skipped', () => {
    const turn = { kind: 'turn', axis: [0, 0, 1], rateDegPerS: 60 };
    const base = { seed: 9, lossPercent: 4, pods: [{ id: 3 }, { id: 5, motion: turn }] };
    const cFree = simConfig(base);
    const cStall = simConfig({ ...base, stalls: [{ id: 5, atS: 2, durationS: 0.5 }] });
    const free = run(cFree, 5);
    const stall = run(cStall, 5);
    const inWindow = (s: Sample): boolean => s.id === 5 && s.tSenseMs >= 2000 && s.tSenseMs < 2500;

    // Every random draw is made as without the stall: the chunks keep their times and sizes.
    expect(shape(stall.chunks)).toEqual(shape(free.chunks));
    // The samples decoded in the window are not stored; every other one is the same, index included.
    expect(stall.samples).toEqual(free.samples.filter((s) => !inWindow(s)));
    // The same packets reach the hub. Those whose sample was decoded in the window carry the last one before it.
    const last = free.samples.filter((s) => s.id === 5 && s.tSenseMs < 2000).at(-1)!;
    const byIndex = new Map(free.samples.filter((s) => s.id === 5).map((s) => [s.index, s]));
    const affected = free.deliveries.map((d) => d.id === 5 && inWindow(byIndex.get(d.index)!));
    const repeatLast = (d: Delivery, k: number): Delivery => (affected[k] ? { ...d, index: last.index, ms: last.ms } : d);
    expect(stall.deliveries).toEqual(free.deliveries.map(repeatLast));
    expect(affected.filter(Boolean).length).toBeGreaterThanOrEqual(14); // 0.5 s at 32 Hz, less 4 % loss

    // On the wire: every record is the same except those packets, which repeat `last` (its ms and its pose).
    // The k-th parsed packet of pod 5 is its k-th delivery.
    const a = records(cFree, free.chunks);
    const b = records(cStall, stall.chunks);
    expect(b.length).toBe(a.length);
    const affected5 = free.deliveries.filter((d) => d.id === 5).map((d) => inWindow(byIndex.get(d.index)!));
    const qLast = podRecs(cStall, stall.chunks, 5).find((x) => x.ms === last.ms)!.q;
    let k5 = 0;
    const expected = a.map((x) => {
      if (x.kind !== 'pod' || x.id !== 5) return x;
      return affected5[k5++] ? { ...x, ms: last.ms, q: qLast } : x;
    });
    expect(b).toEqual(expected);

    // S4 finds held frames exactly where a packet repeats the sample of the packet before it.
    const heldBy = (c: Config, r: Run): boolean[] => {
      const state = new PodState(c.state);
      return podRecs(c, r.chunks, 5).map((x) => state.step(x).held);
    };
    const repeats = (r: Run): boolean[] => {
      const mine = r.deliveries.filter((d) => d.id === 5);
      return mine.map((d, k) => k > 0 && d.index === mine[k - 1].index);
    };
    const heldStall = heldBy(cStall, stall);
    expect(heldStall).toEqual(repeats(stall).slice(0, heldStall.length));
    // The stall added held frames, and only on the packets it touched.
    const heldFree = heldBy(cFree, free);
    const added = heldStall.map((h, k) => h && !heldFree[k]);
    expect(added.filter(Boolean).length).toBeGreaterThanOrEqual(12);
    expect(added.every((x, k) => !x || affected5[k])).toBe(true);
  });

  it('a stall still stores the first sample of a run, and the first after a boot, so no draw is skipped', () => {
    const turn = { kind: 'turn', axis: [0, 0, 1], rateDegPerS: 30 };
    const base = { seed: 3, pods: [{ id: 5, motion: turn }], restarts: [{ id: 5, atS: 2.5, offlineS: 1 }] };
    const free = run(simConfig(base), 6);
    // Two stalls: one from 0 s, before the pod has any sample; one from 3 s to 4.5 s, across the boot at 3.5 s.
    const stalls = [
      { id: 5, atS: 0, durationS: 1 },
      { id: 5, atS: 3, durationS: 1.5 },
    ];
    const stall = run(simConfig({ ...base, stalls }), 6);
    expect(shape(stall.chunks)).toEqual(shape(free.chunks));
    const sent = (r: Run): number[][] => r.deliveries.map((d) => [d.count, d.tTxMs, d.tArrivalMs]);
    expect(sent(stall)).toEqual(sent(free));
    const stalled = stall.samples.filter((s) => s.tSenseMs < 1000 || (s.tSenseMs >= 3000 && s.tSenseMs < 4500));
    const firstOfEpoch = (e: number): Sample => free.samples.find((s) => s.epoch === e)!;
    expect(stalled).toEqual([firstOfEpoch(0), firstOfEpoch(1)]);
  });
});

describe('simulator: radio loss keeps every random draw (D-38)', () => {
  it('a loss version differs from the same seed’s run without loss only by the packets lost', () => {
    // The comparison scores loss against the same window of the run without it (§12), so the two must share every
    // draw: a lost packet still draws its jitter. Before, it did not, and from the first lost packet on the pod's
    // dropout, noise and loss came out of other draws (review).
    const base = scenario('compare_moving.yaml');
    const lossy = loadConfig({ file: join(SCENARIOS, 'compare_moving.yaml'), sets: ['simulator.lossPercent=5'] }).config;
    const a = run(base, 10);
    const b = run(lossy, 10);
    // The same samples decoded, at the same times, with the same noise.
    expect(b.samples).toEqual(a.samples);
    // The packets that reach the hub: those of the run without loss, less the lost ones, each one unchanged.
    const key = (d: Delivery): string => `${d.id}:${d.count}:${d.tTxMs}`;
    const kept = new Set(b.deliveries.map(key));
    expect(b.deliveries).toEqual(a.deliveries.filter((d) => kept.has(key(d))));
    const lost = (a.deliveries.length - b.deliveries.length) / a.deliveries.length;
    expect(lost).toBeGreaterThan(0.03);
    expect(lost).toBeLessThan(0.07);
    // On the wire: the same `ms` and pose. Only where a USB hand-over is cut (simulator.splitProb, one draw per chunk
    // that carries bytes) may differ after a chunk that a loss left empty: a record then arrives a whole number of
    // chunks earlier or later. Measured over 30 s: about 7 % of the records, by at most 12 ms.
    const byKey = new Map(podRecs(base, a.chunks).map((x) => [`${x.id}:${x.count}`, x]));
    const recs = podRecs(lossy, b.chunks);
    let moved = 0;
    for (const x of recs) {
      const y = byKey.get(`${x.id}:${x.count}`)!;
      expect([x.ms, x.q]).toEqual([y.ms, y.q]);
      const shiftNs = x.tArrivalNs - y.tArrivalNs;
      expect(shiftNs % BigInt(base.simulator.chunkMs * 1e6)).toBe(0n);
      if (shiftNs !== 0n) moved++;
    }
    expect(moved / recs.length).toBeLessThan(0.15);
  });

  it('a restart version equals the run without it until the restart, and draws anew from the boot on', () => {
    const restarted = loadConfig({ file: join(SCENARIOS, 'compare_moving.yaml'), sets: ['simulator.restarts=[{id: 5, atS: 4}]'] });
    const a = run(scenario('compare_moving.yaml'), 8);
    const b = run(restarted.config, 8);
    const until = (r: Run, tMs: number): Sample[] => r.samples.filter((s) => s.tSenseMs < tMs);
    expect(until(b, 4000)).toEqual(until(a, 4000));
    // Pods 0 and 8 do not restart: their draws are their own, all along.
    const others = (r: Run): Sample[] => r.samples.filter((s) => s.id !== 5);
    expect(others(b)).toEqual(others(a));
  });
});

describe('simulator: startCount and startMs (D-38)', () => {
  it('the first packet carries startCount, the pod clock reads startMs at 0 s, and both wrap on time', () => {
    const c = simConfig({ seed: 8, lossPercent: 0, pods: [{ id: 5, startCount: 65_530, startMs: 65_000 }] });
    const r = run(c, 3);
    // The pod clock: ms = (floor(t) + startMs) mod 65536, so it wraps at t = 536 ms exactly.
    for (const s of r.samples) expect(s.ms).toBe((Math.floor(s.tSenseMs) + 65_000) & 0xffff);
    const wrap = r.samples.findIndex((s) => s.tSenseMs >= 536);
    expect(r.samples[wrap - 1].ms).toBeGreaterThanOrEqual(65_000);
    expect(r.samples[wrap].ms).toBe(Math.floor(r.samples[wrap].tSenseMs) - 536);
    // The counter: the k-th packet sent carries startCount + k (mod 65536); with no loss every one arrives.
    const txMs = 1000 / c.simulator.txHz;
    expect(r.deliveries[0].count).toBe(65_530);
    r.deliveries.forEach((d, k) => {
      expect(d.count).toBe((65_530 + k) & 0xffff);
      expect(d.tTxMs - r.deliveries[0].tTxMs).toBeCloseTo(k * txMs, 9);
    });
    // So `count` wraps at the seventh packet, 6 send intervals (187.5 ms) after the first.
    expect(r.deliveries[6].count).toBe(0);
    // The parsed stream says the same.
    const recs = podRecs(c, r.chunks, 5);
    expect(recs.map((x) => [x.count, x.ms])).toEqual(r.deliveries.slice(0, recs.length).map((d) => [d.count, d.ms]));
  });

  it('startCount and startMs change only count and ms: every random draw is kept', () => {
    const pod = { id: 5, motion: { kind: 'turn', axis: [0, 0, 1], rateDegPerS: 45 } };
    const cA = simConfig({ seed: 8, lossPercent: 5, pods: [pod] });
    const cB = simConfig({ seed: 8, lossPercent: 5, pods: [{ ...pod, startCount: 65_530, startMs: 65_000 }] });
    const a = podRecs(cA, run(cA, 3).chunks);
    const b = podRecs(cB, run(cB, 3).chunks);
    expect(b.length).toBe(a.length);
    // Each counter is shifted by one constant (mod 65536); nothing else changes, times and poses included.
    const dc = (b[0].count - a[0].count) & 0xffff;
    const dm = (b[0].ms - a[0].ms) & 0xffff;
    expect(b).toEqual(a.map((x) => ({ ...x, count: (x.count + dc) & 0xffff, ms: (x.ms + dm) & 0xffff })));
  });
});

describe('simulator: the truth hook (D-38)', () => {
  it('its records match the parsed stream: the k-th delivery of a pod is its k-th packet, with that sample', () => {
    // A tilted still pod that restarts, and a turning one; no noise, so a packet is its sample's `reported` pose.
    const rest = mul(fromAxisAngle(AXIS_Z, 40 * DEG), fromAxisAngle(AXIS_X, 60 * DEG));
    const c = simConfig({
      seed: 12,
      noiseDegRms: 0,
      lossPercent: 5,
      splitProb: 0,
      pods: [
        { id: 2, motion: { kind: 'turn', axis: [0, 1, 0], rateDegPerS: 50 } },
        { id: 7, motion: { kind: 'still' }, orientation: [rest.x, rest.y, rest.z, rest.w] },
      ],
      restarts: [{ id: 7, atS: 3, offlineS: 0.5 }],
    });
    const r = run(c, 6);
    const chunkMs = c.simulator.chunkMs;
    for (const id of [2, 7]) {
      const recs = podRecs(c, r.chunks, id);
      const mine = r.deliveries.filter((d) => d.id === id);
      const samples = new Map(r.samples.filter((s) => s.id === id).map((s) => [s.index, s]));
      expect(recs.length).toBeGreaterThan(150);
      recs.forEach((rec, k) => {
        const d = mine[k];
        const s = samples.get(d.index)!;
        expect([rec.count, rec.ms]).toEqual([d.count, d.ms]);
        expect(s.ms).toBe(d.ms);
        expect(s.epoch).toBe(d.epoch);
        expect(deg(rec.q, s.reported)).toBeLessThan(ENCODING_DEG);
        // Handed over in the first chunk at or after its arrival (no chunk is cut here).
        expect(rec.tArrivalNs).toBe(BigInt(Math.ceil(d.tArrivalMs / chunkMs) * chunkMs * 1e6));
        expect(d.tArrivalMs).toBeGreaterThan(d.tTxMs);
        expect(d.tTxMs).toBeGreaterThanOrEqual(s.tSenseMs);
      });
    }
    // Before its restart the still pod reports its true pose; after it, the chip starts again from identity
    // (heading re-zeroed, tilt error decaying) while `truth` stays the physical pose.
    const s7 = r.samples.filter((s) => s.id === 7);
    for (const s of s7) expect(deg(s.truth, rest)).toBeLessThan(EXACT_DEG);
    for (const s of s7.filter((x) => x.epoch === 0)) expect(deg(s.reported, rest)).toBeLessThan(EXACT_DEG);
    const reboot = s7.find((x) => x.epoch === 1)!;
    // At the boot (3.5 s) the chip reads identity; Δt later its tilt error has decayed by (1 − e^(−Δt/4.7 s))·60°,
    // which stays under 1° while Δt < 4.7 s · ln(60/59) = 79 ms.
    const sinceBootMs = reboot.tSenseMs - 3500;
    expect(sinceBootMs).toBeGreaterThanOrEqual(0);
    expect(sinceBootMs).toBeLessThan(79);
    expect(deg(reboot.reported, IDENTITY)).toBeLessThan(1);
    expect(deg(reboot.reported, rest)).toBeGreaterThan(60);
    // Records come per pod in time order, with unit quaternions of w ≥ 0 (as the pod sends).
    for (const id of [2, 7]) {
      const ss = r.samples.filter((s) => s.id === id);
      const ds = r.deliveries.filter((d) => d.id === id);
      for (let i = 1; i < ss.length; i++) expect(ss[i].tSenseMs).toBeGreaterThan(ss[i - 1].tSenseMs);
      for (let i = 1; i < ds.length; i++) expect(ds[i].tTxMs).toBeGreaterThan(ds[i - 1].tTxMs);
      for (const s of ss) {
        for (const q of [s.truth, s.reported]) {
          expect(q.w).toBeGreaterThanOrEqual(0);
          expect(Math.abs(Math.hypot(q.x, q.y, q.z, q.w) - 1)).toBeLessThan(1e-12);
        }
      }
    }
  });

  it('the hook changes no byte: the same chunks with it and without it', () => {
    const c = simConfig({
      seed: 21,
      hubStatus: { enabled: true },
      phone: { enabled: true, hz: 60, position: true },
      lossPercent: 3,
      restarts: [{ id: 4, atS: 2 }],
      stalls: [{ id: 6, atS: 1, durationS: 0.3 }],
    });
    const without = run(c, 5, false);
    const withHook = run(c, 5, true);
    expect(withHook.samples.length).toBeGreaterThan(1000);
    expect(withHook.chunks).toEqual(without.chunks);
    expect(withHook.core.truth()).toEqual(without.core.truth());
  });
});

describe('the scenario files plant what their comments say', () => {
  it('m3_gate.yaml: LeftHand alone, still at +30° about app +Y, then one +90° step about app +Y at 4 s', () => {
    const c = scenario('m3_gate.yaml');
    const r = run(c, 8);
    const app = appMapper(c);
    const recs = podRecs(c, r.chunks);
    expect(new Set(recs.map((x) => x.id))).toEqual(new Set([5]));
    // The planted poses, exactly (no noise, no drift).
    for (const s of r.samples) expect(deg(app(s.reported), ry(s.tSenseMs < 4000 ? 30 : 120))).toBeLessThan(EXACT_DEG);
    // On the wire: a zero taken before 4 s gives, after it, +90° about app +Y; half gain gives +45°.
    const senseMs = new Map(r.samples.map((s) => [s.index, s.tSenseMs]));
    const before: Quat[] = [];
    const after: Quat[] = [];
    recs.forEach((x, k) => (senseMs.get(r.deliveries[k].index)! < 4000 ? before : after).push(app(x.q)));
    expect(before.length).toBeGreaterThan(100);
    expect(after.length).toBeGreaterThan(100);
    let worst = 0;
    for (const b of before) for (const a of after) worst = Math.max(worst, deg(mul(a, conj(b)), ry(90)));
    expect(worst).toBeLessThan(0.01); // the file says: within 0.01°, measured 0.0034°
    // The planted delta (from the truth records) is the one the file gives, to five decimals (+ 0 turns −0 into 0).
    // The decoded one differs by the encoding: 0.0034°, which moves the fifth decimal (0.70713, 0.70709).
    const five = (q: Quat): number[] => [q.x, q.y, q.z, q.w].map((v) => Math.round(v * 1e5) / 1e5 + 0);
    const pre = app(r.samples.find((s) => s.tSenseMs < 4000)!.reported);
    const post = app(r.samples.find((s) => s.tSenseMs >= 4000)!.reported);
    const planted = mul(post, conj(pre));
    expect(five(planted)).toEqual([0, 0.70711, 0, 0.70711]);
    expect(five(pow(planted, 0.5))).toEqual([0, 0.38268, 0, 0.92388]);
  });

  it('max_demo.yaml: LeftHand holds rest, +90° about app X, Y and Z in turn (rest between), 3 s each, looping', () => {
    const c = scenario('max_demo.yaml');
    const app = appMapper(c);
    const m = c.simulator.pods!.find((p) => p.id === 5)!.motion!;
    const at = (tS: number): Quat => app(motionAt(m, tS));
    for (const tS of [1.5, 7.5, 13.5, 19.5]) expect(deg(at(tS), IDENTITY)).toBeLessThan(EXACT_DEG);
    // The right-hand rule, as the file states it: about +X takes +Y to +Z; about +Y takes +Z to +X; about +Z takes +X to +Y.
    for (const tS of [4.5, 22.5]) expectVec(rotate(at(tS), [0, 1, 0]), [0, 0, 1]);
    expectVec(rotate(at(10.5), [0, 0, 1]), [1, 0, 0]);
    expectVec(rotate(at(16.5), [1, 0, 0]), [0, 1, 0]);
    for (const [tS, axis] of [
      [4.5, AXIS_X],
      [10.5, AXIS_Y],
      [16.5, AXIS_Z],
    ] as [number, Vec3][]) {
      expect(deg(at(tS), fromAxisAngle(axis, 90 * DEG))).toBeLessThan(EXACT_DEG);
    }
    // The other 14 pods send the bytes of the default configuration; so do the hub and the phone. Only LeftHand's
    // poses differ (its draws, and so its times and counters, are the same too).
    const def = loadConfig().config;
    const strip = (x: Rec): Rec => (x.kind === 'pod' && x.id === 5 ? { ...x, q: IDENTITY } : x);
    const demo = records(c, run(c, 20, false).chunks);
    expect(demo.map(strip)).toEqual(records(def, run(def, 20, false).chunks).map(strip));
    expect(new Set(demo.filter((x): x is PodRec => x.kind === 'pod').map((x) => x.id)).size).toBe(15);
  });

  it('compare_stationary.yaml: three still pods at known app poses, no drift; Head (a half turn) flips its sign', () => {
    const c = scenario('compare_stationary.yaml');
    const r = run(c, 10);
    const app = appMapper(c);
    const want: Record<number, Quat> = { 0: fromAxisAngle(AXIS_Z, 180 * DEG), 5: IDENTITY, 8: fromAxisAngle(AXIS_X, 60 * DEG) };
    expect(new Set(r.samples.map((s) => s.id))).toEqual(new Set([0, 5, 8]));
    for (const s of r.samples) {
      expect(deg(app(s.truth), want[s.id])).toBeLessThan(EXACT_DEG);
      expect(deg(s.reported, s.truth)).toBeLessThan(EXACT_DEG);
    }
    const head = podRecs(c, r.chunks, 0);
    expect(head.every((h) => h.q.w >= 0)).toBe(true);
    expect(head.some((h) => h.q.x > 0) && head.some((h) => h.q.x < 0)).toBe(true);
  });

  it('compare_step.yaml: a 90° square wave about app +Y from 2 s, period 2.13 s: 20 steps up and 20 back in 45 s', () => {
    const c = scenario('compare_step.yaml');
    const app = appMapper(c);
    const pod = (id: number) => c.simulator.pods!.find((p) => p.id === id)!;
    const m = pod(5).motion!;
    if (m.kind !== 'step' || m.periodS === undefined) throw new Error('compare_step: LeftHand is a periodic step');
    // Every change of the planted pose, on a 1 ms grid: a 90° turn about app +Y, up or back.
    let up = 0;
    let back = 0;
    let prev = app(motionAt(m, 0));
    for (let tMs = 1; tMs <= 45_000; tMs++) {
      const q = app(motionAt(m, tMs / 1000));
      if (deg(q, prev) > 1e-9) {
        const turn = mul(q, conj(prev));
        expect(deg(turn, ry(angleOf(q) > 1 ? 90 : -90))).toBeLessThan(EXACT_DEG);
        if (angleOf(q) > 1) up++;
        else back++;
      }
      prev = q;
    }
    expect(up).toBeGreaterThanOrEqual(20);
    expect(back).toBeGreaterThanOrEqual(20);
    // The step times are spread over the send and sensor grids: no gap wider than 8 % and 5 % of an interval.
    const widest = (intervalMs: number): number => {
      const ph = Array.from({ length: 20 }, (_, k) => ((m.atS + k * m.periodS!) * 1000) % intervalMs).sort((a, b) => a - b);
      return Math.max(...ph.map((p, i) => (i + 1 < ph.length ? ph[i + 1] : ph[0] + intervalMs) - p)) / intervalMs;
    };
    expect(widest(1000 / c.simulator.txHz)).toBeLessThan(0.08 + 1e-9);
    expect(widest(1000 / c.simulator.sensorHz)).toBeLessThan(0.05 + 1e-9);
    // On the stream: LeftHand between identity and +90°, RightHand between +135° and +225° about app +Y.
    const r = run(c, 6);
    const homes: Record<number, [number, number]> = { 5: [0, 90], 8: [135, 225] };
    for (const s of r.samples) {
      const [a, b] = homes[s.id];
      expect(Math.min(deg(app(s.truth), ry(a)), deg(app(s.truth), ry(b)))).toBeLessThan(EXACT_DEG);
    }
    // RightHand's step crosses the half turn: the quaternion it sends changes sign, the turn is still 90°.
    // (This session keeps the default sensor noise, 0.02° rms, so a packet is within 1° of its pose, not 0.01°.)
    const right = podRecs(c, r.chunks, 8);
    const restQ = right.find((x) => deg(app(x.q), ry(135)) < 1)!.q;
    const turnedQ = right.find((x) => deg(app(x.q), ry(225)) < 1)!.q;
    expect(deg(turnedQ, restQ)).toBeCloseTo(90, 0);
    expect(dot(turnedQ, restQ)).toBeLessThan(0);
  });

  it('compare_moving.yaml: smooth swings about app X, Y and Z, at most 47, 188 and 565 °/s', () => {
    const c = scenario('compare_moving.yaml');
    const r = run(c, 5);
    const app = appMapper(c);
    const plan: Record<number, { axis: Vec3; amplitudeDeg: number; periodS: number; peak: number }> = {
      8: { axis: AXIS_X, amplitudeDeg: 30, periodS: 4, peak: 47 },
      5: { axis: AXIS_Y, amplitudeDeg: 60, periodS: 2, peak: 188 },
      0: { axis: AXIS_Z, amplitudeDeg: 90, periodS: 1, peak: 565 },
    };
    expect(new Set(r.samples.map((s) => s.id))).toEqual(new Set([0, 5, 8]));
    for (const s of r.samples) {
      const p = plan[s.id];
      const angle = p.amplitudeDeg * DEG * Math.sin((2 * Math.PI * s.tSenseMs) / 1000 / p.periodS);
      expect(deg(app(s.truth), fromAxisAngle(p.axis, angle))).toBeLessThan(EXACT_DEG);
    }
    for (const p of Object.values(plan)) expect(Math.round((p.amplitudeDeg * 2 * Math.PI) / p.periodS)).toBe(p.peak);
  });

  it('fixture_spin_hold_wrap_restart.yaml: a spin about app +Y, both wraps, a 0.5 s stall and a restart, on time', () => {
    const c = scenario('fixture_spin_hold_wrap_restart.yaml');
    const r = run(c, 20);
    const app = appMapper(c);
    expect(new Set(podRecs(c, r.chunks).map((x) => x.id))).toEqual(new Set([5]));
    // The spin: +90° × t about app +Y, all along (the physical pose).
    for (const s of r.samples) expect(deg(app(s.truth), ry(90 * (s.tSenseMs / 1000)))).toBeLessThan(EXACT_DEG);
    // `ms` = (floor(t) + 63536) mod 65536 until the restart: it wraps at 2.000 s exactly.
    const e0 = r.samples.filter((s) => s.epoch === 0);
    for (const s of e0) expect(s.ms).toBe((Math.floor(s.tSenseMs) + 63_536) & 0xffff);
    expect(e0.filter((s) => s.tSenseMs < 2000).every((s) => s.ms >= 63_536)).toBe(true);
    expect(e0.filter((s) => s.tSenseMs >= 2000).every((s) => s.ms < 63_536)).toBe(true);
    // `count`: the first packet carries 65408; each packet sent one interval later carries one more, through the wrap.
    const d0 = r.deliveries[0];
    expect(d0.count).toBe(65_408);
    const d0s = r.deliveries.filter((d) => d.epoch === 0);
    for (const d of d0s) expect(d.tTxMs - d0.tTxMs).toBeCloseTo(((d.count - 65_408) & 0xffff) * (1000 / c.simulator.txHz), 6);
    expect(d0s.some((d) => d.count < 65_408)).toBe(true);
    // The stall, 6.0 s to 6.5 s: nothing stored; the 16 packets sent meanwhile all carry the last sample before it.
    expect(e0.some((s) => s.tSenseMs >= 6000 && s.tSenseMs < 6500)).toBe(false);
    const lastBefore = e0.filter((s) => s.tSenseMs < 6000).at(-1)!;
    const carried = r.deliveries.filter((d) => d.index === lastBefore.index);
    expect(carried.length).toBe(16); // measured with seed 1: 1 first appearance + 15 held frames
    expect(carried.at(-1)!.tTxMs).toBeLessThan(6500 + 31.25);
    // The restart: silent from 10 s, back at 11 s with count and ms from 0, reporting +90° × (t − 11 s) about app +Y.
    expect(r.core.truth()[0].bootsMs).toEqual([11_000]);
    expect(r.deliveries.some((d) => d.tTxMs > 10_000 && d.tTxMs < 11_000)).toBe(false);
    const e1 = r.samples.filter((s) => s.epoch === 1);
    expect(e1.length).toBeGreaterThan(300);
    for (const s of e1) {
      expect(s.ms).toBe(Math.floor(s.tSenseMs - 11_000) & 0xffff);
      expect(deg(app(s.reported), ry(90 * ((s.tSenseMs - 11_000) / 1000)))).toBeLessThan(EXACT_DEG);
    }
    expect(r.deliveries.find((d) => d.epoch === 1)!.count).toBeLessThan(3);
    // 2 % of the packets lost in the radio.
    const t = r.core.truth()[0];
    expect(t.lostBetweenDelivered / t.transmitted).toBeGreaterThan(0.005);
    expect(t.lostBetweenDelivered / t.transmitted).toBeLessThan(0.04);
  });
});
