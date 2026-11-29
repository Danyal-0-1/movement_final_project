import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AXIS_X, AXIS_Z, DEG, angleBetween, fromAxisAngle, mul, twistAngle } from '../../src/core/quat.js';
import type { PhoneRec, PodRec, StatusRec } from '../../src/core/types.js';
import { concatBytes } from '../../src/protocol/encode.js';
import { Parser } from '../../src/protocol/parser.js';
import { SimulatorSource, motionAt } from '../../src/sources/simulator.js';
import { parseChunks, simConfig, simulate } from '../sim_helpers.js';

const still = (id: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  motion: { kind: 'still' },
  ...extra,
});
const pods = (recs: { kind: string }[], id: number): PodRec[] =>
  recs.filter((r): r is PodRec => r.kind === 'pod' && (r as PodRec).id === id);

describe('simulator: the stream', () => {
  it('gives the same chunks for the same seed, and different ones for another seed', () => {
    const a = simulate(simConfig({ seed: 7 }), 5).chunks;
    const b = simulate(simConfig({ seed: 7 }), 5).chunks;
    const c = simulate(simConfig({ seed: 8 }), 5).chunks;
    expect(b).toEqual(a);
    expect(concatBytes(c.map((x) => x.bytes))).not.toEqual(concatBytes(a.map((x) => x.bytes)));
  });

  it('produces a clean stream: the parser drops nothing', () => {
    const cfg = simConfig({ hubStatus: { enabled: true }, phone: { enabled: true, hz: 60, position: true } });
    const { chunks, truth } = simulate(cfg, 20);
    const { recs, parser } = parseChunks(cfg, chunks);
    const c = parser.counters;
    expect(c.falseSyncs + c.junkBytes + c.shedBytes + c.jsonParseErrors + c.jsonNonFinite).toBe(0);
    expect(c.jsonAbandonedAtSync + c.jsonOverflows + c.jsonStalls + c.jsonUnknownBone).toBe(0);
    expect(parser.buffered).toBeLessThan(120);
    // every delivered packet that has arrived is decoded (a few are still in the air or cut by the last chunk)
    const delivered = truth.reduce((n, t) => n + t.delivered, 0);
    expect(delivered - c.podFrames).toBeGreaterThanOrEqual(0);
    expect(delivered - c.podFrames).toBeLessThan(20);
    expect(recs.filter((r) => r.kind === 'pod')).toHaveLength(c.podFrames);
  });

  it('the default suit is ids 0–14, each at about 32 packets a second', () => {
    const cfg = simConfig();
    const { chunks } = simulate(cfg, 20);
    const { recs } = parseChunks(cfg, chunks);
    for (let id = 0; id <= 14; id++) {
      const n = pods(recs, id).length;
      expect(n / 20).toBeGreaterThan(31);
      expect(n / 20).toBeLessThan(33);
    }
    expect(pods(recs, 15)).toHaveLength(0);
  });

  it('sends w ≥ 0, unit quaternions within the encoding resolution', () => {
    const cfg = simConfig();
    const { recs } = parseChunks(cfg, simulate(cfg, 10).chunks);
    for (const r of recs as PodRec[]) {
      expect(r.q.w).toBeGreaterThanOrEqual(0);
      expect(Math.abs(Math.hypot(r.q.x, r.q.y, r.q.z, r.q.w) - 1)).toBeLessThan(1e-4);
    }
  });

  it('cuts some records in two at chunk boundaries', () => {
    const cfg = simConfig({ splitProb: 0.3 });
    const { chunks } = simulate(cfg, 5);
    let alone = 0;
    for (const c of chunks) alone += new Parser(cfg.parser).feed(c).length;
    const { recs } = parseChunks(cfg, chunks);
    expect(alone).toBeLessThan(recs.length);
  });

  it('sends heartbeats (empty chunks) when there is nothing to send', () => {
    const { chunks } = simulate(simConfig({ pods: [] }), 1);
    expect(chunks.length).toBe(10);
    expect(chunks.every((c) => c.bytes.length === 0)).toBe(true);
    expect(chunks[0].tArrivalNs).toBe(100_000_000n);
    expect(chunks[1].tArrivalNs - chunks[0].tArrivalNs).toBe(100_000_000n);
  });

  it('stamps chunks with a monotonic time and a wall time that move together', () => {
    const { chunks } = simulate(simConfig(), 2);
    for (let i = 1; i < chunks.length; i++) {
      expect(chunks[i].tArrivalNs > chunks[i - 1].tArrivalNs).toBe(true);
      expect(chunks[i].tWallMs - chunks[0].tWallMs).toBe(Number(chunks[i].tArrivalNs - chunks[0].tArrivalNs) / 1e6);
    }
  });

  it('sends two hub status lines a second and a phone line at 60 Hz', () => {
    const cfg = simConfig({ pods: [still(0)], hubStatus: { enabled: true }, phone: { enabled: true, hz: 60, position: true } });
    const { recs } = parseChunks(cfg, simulate(cfg, 10).chunks);
    const status = recs.filter((r): r is StatusRec => r.kind === 'status');
    const phone = recs.filter((r): r is PhoneRec => r.kind === 'phone');
    expect(status.length).toBeGreaterThanOrEqual(19);
    expect(status.length).toBeLessThanOrEqual(21);
    expect(status[0].text).toMatch(/^I1 rx=\d+$/);
    expect(status[1].text).toMatch(/^I2 rssi=-\d+$/);
    expect(phone.length).toBeGreaterThan(590);
    expect(phone.length).toBeLessThanOrEqual(601);
    expect(phone[0].pos).toBeDefined();
    expect(Math.abs(Math.hypot(phone[5].q.x, phone[5].q.y, phone[5].q.z, phone[5].q.w) - 1)).toBeLessThan(1e-3);
  });

  it('rejects a bad pod list', () => {
    expect(() => simulate(simConfig({ pods: [still(1), still(1)] }), 1)).toThrow(/share an id/);
    expect(() => simulate(simConfig({ pods: [still(17)] }), 1)).toThrow(/0\.\.16/);
  });
});

describe('simulator: what it plants', () => {
  it('held frames come from sensor samples that are never decoded (decision D-09)', () => {
    // A perfectly regular 55 Hz sensor always has a new sample for a 32 Hz radio: no held frames at all.
    const regular = simulate(simConfig({ pods: [still(0)], sensorDropout: 0 }), 60);
    expect(regular.truth[0].heldDelivered).toBe(0);
    // With samples missing, some packets repeat the previous sample.
    const cfg = simConfig({ pods: [still(0)], sensorDropout: 0.2 });
    const { chunks, truth } = simulate(cfg, 60);
    const frac = truth[0].heldDelivered / truth[0].delivered;
    expect(frac).toBeGreaterThan(0.03);
    expect(frac).toBeLessThan(0.2);
    // and a held frame is two consecutive packets with the same `ms`
    const mine = pods(parseChunks(cfg, chunks).recs, 0);
    let same = 0;
    for (let i = 1; i < mine.length; i++) if (mine[i].ms === mine[i - 1].ms) same++;
    expect(Math.abs(same - truth[0].heldDelivered)).toBeLessThanOrEqual(1);
  });

  it('packet loss shows as gaps in count', () => {
    const cfg = simConfig({ pods: [still(3)], lossPercent: 10 });
    const { chunks, truth } = simulate(cfg, 120);
    const t = truth[0];
    expect(t.delivered / t.transmitted).toBeGreaterThan(0.88);
    expect(t.delivered / t.transmitted).toBeLessThan(0.92);
    const mine = pods(parseChunks(cfg, chunks).recs, 3);
    let gaps = 0;
    for (let i = 1; i < mine.length; i++) gaps += ((mine[i].count - mine[i - 1].count) & 0xffff) - 1;
    expect(Math.abs(gaps - t.lostBetweenDelivered)).toBeLessThanOrEqual(2);
  });

  it('heading drift turns the pod about +Z at the planted rate', () => {
    const cfg = simConfig({ pods: [still(0, { driftDegPerMin: 1.5 })], noiseDegRms: 0 });
    const mine = pods(parseChunks(cfg, simulate(cfg, 120).chunks).recs, 0);
    const last = mine[mine.length - 1];
    expect(twistAngle(last.q, AXIS_Z) / DEG).toBeCloseTo(3.0, 1);
  });

  it('a restart: jump to identity, heading re-zeroed, tilt back to gravity with τ = 4.7 s (brief §2.8)', () => {
    // The pod lies tilted 60° about X and turned 40° about Z.
    const rest = mul(fromAxisAngle(AXIS_Z, 40 * DEG), fromAxisAngle(AXIS_X, 60 * DEG));
    const cfg = simConfig({
      pods: [still(5, { orientation: [rest.x, rest.y, rest.z, rest.w] })],
      restarts: [{ id: 5, atS: 5, offlineS: 1 }],
      noiseDegRms: 0,
      sensorDropout: 0,
    });
    const { chunks, truth } = simulate(cfg, 40);
    const mine = pods(parseChunks(cfg, chunks).recs, 5);
    const tS = (r: PodRec): number => Number(r.tArrivalNs) / 1e9;
    expect(truth[0].bootsMs).toEqual([6000]);

    // before the restart the pod reports its true orientation
    const before = mine.filter((r) => tS(r) < 5);
    expect(angleBetween(before[before.length - 1].q, rest) / DEG).toBeLessThan(0.02);
    // it is silent while it restarts
    expect(mine.filter((r) => tS(r) > 5.05 && tS(r) < 6).length).toBe(0);
    // its first packet is near identity, and its counters start again
    const after = mine.filter((r) => tS(r) >= 6);
    expect(angleBetween(after[0].q, { x: 0, y: 0, z: 0, w: 1 }) / DEG).toBeLessThan(1);
    expect(after[0].count).toBeLessThan(3);
    expect(after[0].ms).toBeLessThan(100);

    // the new heading is zero, so the settled orientation is the tilt alone
    const settled = fromAxisAngle(AXIS_X, 60 * DEG);
    const errAt = (s: number): number => {
      const r = after.find((x) => tS(x) >= 6 + s)!;
      return angleBetween(r.q, settled) / DEG;
    };
    expect(errAt(4.7)).toBeGreaterThan((60 / Math.E) * 0.97);
    expect(errAt(4.7)).toBeLessThan((60 / Math.E) * 1.03);
    expect(errAt(9.4)).toBeCloseTo(60 * Math.exp(-2), 0);
    // "within 2° after about 16 s"
    expect(errAt(16)).toBeLessThan(2.1);
    expect(errAt(30)).toBeLessThan(0.15);
    expect(Math.abs(twistAngle(after[after.length - 1].q, AXIS_Z)) / DEG).toBeLessThan(0.1);
  });

  it('the battery runs down', () => {
    const cfg = simConfig({ pods: [still(0)], battery: { startPercent: 80, decayPercentPerHour: 3600 } });
    const mine = pods(parseChunks(cfg, simulate(cfg, 30).chunks).recs, 0);
    expect(mine[0].batt).toBe(0.8);
    expect(mine[mine.length - 1].batt).toBeCloseTo(0.5, 2);
  });

  it('motions: swing, turn, and rotations replayed from a CSV', () => {
    const swing = { kind: 'swing' as const, axis: [0, 0, 1] as [number, number, number], amplitudeDeg: 30, periodS: 4 };
    expect(twistAngle(motionAt(swing, 1), AXIS_Z) / DEG).toBeCloseTo(30, 9);
    expect(twistAngle(motionAt(swing, 2), AXIS_Z) / DEG).toBeCloseTo(0, 9);
    const turn = { kind: 'turn' as const, axis: [0, 0, 1] as [number, number, number], rateDegPerS: 90 };
    expect(twistAngle(motionAt(turn, 0.5), AXIS_Z) / DEG).toBeCloseTo(45, 9);

    const dir = mkdtempSync(join(tmpdir(), 'mb-csv-'));
    const path = join(dir, 'motion.csv');
    const q90 = fromAxisAngle(AXIS_Z, 90 * DEG);
    writeFileSync(path, `t_s,x,y,z,w\n0,0,0,0,1\n2,${q90.x},${q90.y},${q90.z},${q90.w}\n`);
    const cfg = simConfig({ pods: [{ id: 2, motion: { kind: 'csv', path } }], noiseDegRms: 0 });
    const mine = pods(parseChunks(cfg, simulate(cfg, 4).chunks).recs, 2);
    const at = (s: number): PodRec => mine.find((r) => Number(r.tArrivalNs) / 1e9 >= s)!;
    expect(twistAngle(at(1).q, AXIS_Z) / DEG).toBeGreaterThan(44);
    expect(twistAngle(at(1).q, AXIS_Z) / DEG).toBeLessThan(47);
    expect(twistAngle(at(3).q, AXIS_Z) / DEG).toBeCloseTo(90, 1);
  });
});

describe('simulator: as a source', () => {
  it('fast mode delivers the same chunks as stepping by hand, then finishes', async () => {
    const cfg = simConfig({ seed: 3 });
    const src = new SimulatorSource(cfg.simulator, { heartbeatMs: cfg.sources.heartbeatMs, realtime: false, durationS: 3 });
    const got: unknown[] = [];
    await src.start((c) => got.push(c));
    await src.done;
    expect(got).toEqual(simulate(cfg, 3).chunks);
    expect(src.describe()).toContain('seed=3');
  });

  it('real-time mode paces the chunks and stops on demand', async () => {
    const cfg = simConfig();
    const src = new SimulatorSource(cfg.simulator, { heartbeatMs: cfg.sources.heartbeatMs, realtime: true });
    const got: { tArrivalNs: bigint }[] = [];
    await src.start((c) => got.push(c));
    await new Promise((r) => setTimeout(r, 300));
    await src.stop();
    await src.done;
    const n = got.length;
    const simMs = Number(got[n - 1].tArrivalNs) / 1e6;
    expect(simMs).toBeGreaterThan(150);
    expect(simMs).toBeLessThan(400);
    await new Promise((r) => setTimeout(r, 50));
    expect(got.length).toBe(n);
  });

  it('fast mode needs a duration', () => {
    const cfg = simConfig();
    expect(() => new SimulatorSource(cfg.simulator, { heartbeatMs: 100, realtime: false })).toThrow(/duration/);
  });
});
