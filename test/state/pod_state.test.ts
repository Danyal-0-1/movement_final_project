import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/core/config.js';
import { AXIS_X, DEG, fromAxisAngle } from '../../src/core/quat.js';
import type { PodRec, PodSample, Quat } from '../../src/core/types.js';
import { PodState } from '../../src/state/health.js';
import { PodTracker } from '../../src/state/pod_state.js';
import { evidence } from '../../src/state/restart.js';
import { parseChunks, simConfig, simulate } from '../sim_helpers.js';

const cfg = loadConfig().config;
const RC = cfg.state.restart;
const ID: Quat = { x: 0, y: 0, z: 0, w: 1 };
const TILTED = fromAxisAngle(AXIS_X, 70 * DEG);

function rec(tMs: number, count: number, ms: number, q: Quat = TILTED, id = 5): PodRec {
  return { kind: 'pod', id, name: 'LeftHand', batt: 0.9, q, count: count & 0xffff, ms: ms & 0xffff, tArrivalNs: BigInt(Math.round(tMs * 1e6)) };
}
const at = (ms: number): bigint => BigInt(Math.round(ms * 1e6));

/** Feeds packets 31.25 ms apart, each with a fresh sample, starting from given counters. */
function run(tr: PodTracker, n: number, t0: number, count0: number, ms0: number, q: Quat = TILTED): PodSample[] {
  const out: PodSample[] = [];
  for (let i = 0; i < n; i++) out.push(tr.step(rec(t0 + i * 31.25, count0 + i, ms0 + Math.round(i * 31.25), q)));
  return out;
}

function runSim(sim: Record<string, unknown>, durationS: number) {
  const c = simConfig(sim);
  const { chunks, truth } = simulate(c, durationS);
  const { recs } = parseChunks(c, chunks);
  const state = new PodState(c.state);
  const samples: PodSample[] = [];
  for (const r of recs) if (r.kind === 'pod') samples.push(state.step(r));
  const end = chunks[chunks.length - 1].tArrivalNs;
  return { samples, truth, health: state.health(end), state, end };
}

describe('pod state: by hand', () => {
  it('the first packet is fresh, not held, no gap, no restart', () => {
    const tr = new PodTracker(5, cfg.state);
    expect(tr.step(rec(0, 500, 9000))).toMatchObject({ held: false, gap: 0, restart: false, status: 'fresh' });
  });

  it('two consecutive packets with the same ms are a held frame', () => {
    const tr = new PodTracker(5, cfg.state);
    tr.step(rec(0, 10, 1000));
    expect(tr.step(rec(31, 11, 1000))).toMatchObject({ held: true, gap: 0, restart: false });
    expect(tr.step(rec(62, 12, 1055))).toMatchObject({ held: false, gap: 0, restart: false });
    expect(tr.held).toBe(1);
  });

  it('a gap in count is packets lost in the radio', () => {
    const tr = new PodTracker(5, cfg.state);
    tr.step(rec(0, 10, 1000));
    expect(tr.step(rec(125, 14, 1125))).toMatchObject({ gap: 3, restart: false });
    expect(tr.lost).toBe(3);
  });

  it('a wrap of count (65535 → 0) is not a restart and not a gap', () => {
    const tr = new PodTracker(5, cfg.state);
    tr.step(rec(0, 65534, 1000));
    expect(tr.step(rec(31, 65535, 1031))).toMatchObject({ gap: 0, restart: false });
    expect(tr.step(rec(62, 0, 1062))).toMatchObject({ gap: 0, restart: false });
    expect(tr.step(rec(125, 2, 1125))).toMatchObject({ gap: 1, restart: false });
    expect(tr.restarts).toBe(0);
  });

  it('a wrap of ms (65535 → 0) is not a restart', () => {
    const tr = new PodTracker(5, cfg.state);
    tr.step(rec(0, 10, 65520));
    expect(tr.step(rec(31, 11, 65551))).toMatchObject({ held: false, restart: false });
    expect(tr.step(rec(62, 12, 65582))).toMatchObject({ held: false, restart: false });
    expect(tr.restarts).toBe(0);
  });

  it('a long silence is loss, not a restart: both counters moved as the clock says', () => {
    const tr = new PodTracker(5, cfg.state);
    tr.step(rec(0, 100, 1000));
    // 100 s later: count +3200, ms +100000 (wrapped once)
    const s = tr.step(rec(100_000, 100 + 3200, 1000 + 100_000));
    expect(s).toMatchObject({ restart: false, gap: 3199 });
  });

  it('a stretch of held frames is not a restart when the next sample arrives', () => {
    const tr = new PodTracker(5, cfg.state);
    tr.step(rec(0, 10, 1000));
    for (let i = 1; i <= 20; i++) expect(tr.step(rec(i * 31.25, 10 + i, 1000)).held).toBe(true);
    // the sensor comes back 650 ms later with a current sample
    expect(tr.step(rec(21 * 31.25, 31, 1650))).toMatchObject({ held: false, restart: false });
    expect(tr.restarts).toBe(0);
  });

  it('a pod that pauses its radio is not a restart: count moved less than the clock, ms agrees', () => {
    const tr = new PodTracker(5, cfg.state);
    tr.step(rec(0, 10, 1000));
    expect(tr.step(rec(3000, 11, 4000))).toMatchObject({ restart: false, gap: 0 });
  });

  it('a restart with the pod near identity is flagged on its first packet', () => {
    const tr = new PodTracker(5, cfg.state);
    run(tr, 100, 0, 40_000, 20_000);
    // 1 s of silence, then the counters start again and the orientation is identity
    const s = tr.step(rec(4200, 0, 150, ID));
    expect(s).toMatchObject({ restart: true, held: false, gap: 0 });
    expect(tr.restarts).toBe(1);
    // and only once
    expect(run(tr, 50, 4231.25, 1, 181, ID).some((x) => x.restart)).toBe(false);
    expect(tr.restarts).toBe(1);
  });

  it('a restart seen late (not near identity any more) is confirmed by the next packet', () => {
    const tr = new PodTracker(5, cfg.state);
    run(tr, 100, 0, 40_000, 20_000);
    const first = tr.step(rec(9000, 150, 4800, TILTED));
    expect(first.restart).toBe(false);
    const second = tr.step(rec(9031, 151, 4831, TILTED));
    expect(second).toMatchObject({ restart: true, gap: 0 });
    expect(tr.restarts).toBe(1);
    expect(tr.glitches).toBe(0);
  });

  it('one corrupt packet is a glitch, not a restart', () => {
    const tr = new PodTracker(5, cfg.state);
    run(tr, 100, 0, 40_000, 20_000);
    const tNext = 100 * 31.25;
    expect(tr.step(rec(tNext, 12_345, 54_321, TILTED)).restart).toBe(false);
    // the stream carries on from before the corrupt packet
    const s = tr.step(rec(tNext + 31.25, 40_101, 20_000 + Math.round(101 * 31.25), TILTED));
    expect(s).toMatchObject({ restart: false, held: false, gap: 0 });
    expect(tr.restarts).toBe(0);
    expect(tr.glitches).toBe(1);
  });

  it('a restart just before count would wrap is still caught, by ms', () => {
    // count 65530 → 0 looks like a wrap, but the pod clock went from 30000 back to 150.
    const e = evidence({ count: 65530, ms: 30_000, tNs: 0n }, { ms: 30_000, tNs: 0n }, { count: 0, ms: 150, tNs: at(190) }, RC);
    expect(e.countJump).toBe(false);
    expect(e.msMismatch).toBe(true);
  });

  it('status: fresh, held, stale, lost at the thresholds of brief §3.1', () => {
    const tr = new PodTracker(5, cfg.state);
    tr.step(rec(0, 10, 1000));
    expect(tr.statusAt(at(100))).toBe('fresh');
    expect(tr.statusAt(at(101))).toBe('held');
    expect(tr.statusAt(at(249))).toBe('held');
    expect(tr.statusAt(at(250))).toBe('stale');
    expect(tr.statusAt(at(1999))).toBe('stale');
    expect(tr.statusAt(at(2000))).toBe('lost');
    // packets that repeat one sample: held once the sample is older than 100 ms
    const t2 = new PodTracker(5, cfg.state);
    t2.step(rec(0, 10, 1000));
    expect(t2.step(rec(31, 11, 1000)).status).toBe('fresh');
    expect(t2.step(rec(62, 12, 1000)).status).toBe('fresh');
    expect(t2.step(rec(94, 13, 1000)).status).toBe('fresh');
    expect(t2.step(rec(125, 14, 1000)).status).toBe('held');
    expect(t2.step(rec(156, 15, 1150)).status).toBe('fresh');
  });

  it('a legacy JSON pod is tracked without held, gap or restart', () => {
    const tr = new PodTracker(5, cfg.state);
    for (let i = 0; i < 5; i++) {
      const s = tr.step({ ...rec(i * 100, i, i * 100), legacy: true, batt: -1 });
      expect(s).toMatchObject({ held: false, gap: 0, restart: false, status: 'fresh' });
    }
    expect(tr.healthAt(at(400)).legacy).toBe(true);
  });
});

describe('pod state: on simulated streams with known truth', () => {
  it('finds exactly the held frames and the lost packets that were planted', () => {
    const { truth, health } = runSim(
      { pods: [0, 3, 5, 8, 11, 14].map((id) => ({ id })), lossPercent: 5, sensorDropout: 0.2 },
      120,
    );
    let held = 0;
    for (const t of truth) {
      const h = health.pods.find((p) => p.id === t.id)!;
      // the very last packets may still be in the air when the simulation stops
      expect(t.delivered - h.packets).toBeGreaterThanOrEqual(0);
      expect(t.delivered - h.packets).toBeLessThanOrEqual(1);
      expect(Math.abs(t.heldDelivered - h.held)).toBeLessThanOrEqual(1);
      expect(Math.abs(t.lostBetweenDelivered - h.lost)).toBeLessThanOrEqual(1);
      expect(h.restarts).toBe(0);
      expect(h.glitches).toBe(0);
      held += h.held;
    }
    expect(held).toBeGreaterThan(500);
  });

  it('detects every planted restart, once, at the first packet after the boot', () => {
    const restarts = [
      { id: 0, atS: 10 },
      { id: 3, atS: 20, offlineS: 0.4 },
      { id: 3, atS: 50 },
      { id: 5, atS: 30, offlineS: 3 },
      { id: 8, atS: 31 },
    ];
    const tilted = fromAxisAngle(AXIS_X, 80 * DEG);
    const { samples, truth, health } = runSim(
      {
        pods: [
          { id: 0 },
          { id: 3, motion: { kind: 'still' }, orientation: [tilted.x, tilted.y, tilted.z, tilted.w] },
          { id: 5, motion: { kind: 'turn', axis: [0, 0, 1], rateDegPerS: 40 } },
          { id: 8, lossPercent: 20 },
          { id: 11 },
        ],
        restarts,
        lossPercent: 2,
      },
      70,
    );
    for (const t of truth) {
      const h = health.pods.find((p) => p.id === t.id)!;
      const planted = restarts.filter((r) => r.id === t.id).length;
      expect(h.restarts).toBe(planted);
      expect(h.glitches).toBe(0);
      const flagged = samples.filter((s) => s.rec.id === t.id && s.restart).map((s) => Number(s.rec.tArrivalNs) / 1e6);
      expect(flagged).toHaveLength(planted);
      flagged.forEach((tMs, i) => {
        // flagged in the chunk that carried the first packet after the boot (or the one after, if it was cut)
        expect(tMs - t.firstArrivalAfterBootMs[i]).toBeGreaterThanOrEqual(0);
        expect(tMs - t.firstArrivalAfterBootMs[i]).toBeLessThan(45);
      });
    }
  });

  it('wraps of count and ms are not taken for restarts', () => {
    // 2200 s: count wraps at least once (65536 packets take 2048 s), ms wraps 33 times.
    const { samples, health } = runSim({ pods: [{ id: 7 }], lossPercent: 3 }, 2200);
    let countWraps = 0;
    let msWraps = 0;
    for (let i = 1; i < samples.length; i++) {
      if (samples[i].rec.count < samples[i - 1].rec.count) countWraps++;
      if (samples[i].rec.ms < samples[i - 1].rec.ms) msWraps++;
    }
    expect(countWraps).toBeGreaterThanOrEqual(1);
    expect(msWraps).toBeGreaterThanOrEqual(32);
    expect(health.pods[0].restarts).toBe(0);
    expect(health.pods[0].glitches).toBe(0);
    expect(samples.some((s) => s.restart)).toBe(false);
  }, 30_000);

  it('heavy loss and many held frames cause no false restarts', () => {
    const { health } = runSim({ pods: [{ id: 1 }, { id: 2 }], lossPercent: 30, sensorDropout: 0.6 }, 300);
    for (const p of health.pods) {
      expect(p.restarts).toBe(0);
      expect(p.glitches).toBe(0);
    }
  });

  it('reports rates: packets/s, unique samples/s, held fraction, loss', () => {
    const { truth, health } = runSim({ pods: [{ id: 4 }], lossPercent: 10, sensorDropout: 0.2 }, 60);
    const h = health.pods[0];
    const t = truth[0];
    expect(h.packetsPerS).toBeGreaterThan(25);
    expect(h.packetsPerS).toBeLessThan(32);
    expect(h.samplesPerS).toBeLessThan(h.packetsPerS);
    expect(h.heldFraction).toBeGreaterThan(0);
    expect(Math.abs(h.heldFraction - t.heldDelivered / t.delivered)).toBeLessThan(0.1);
    expect(Math.abs(h.lossFraction - 0.1)).toBeLessThan(0.1);
    expect(h.batt).toBeCloseTo(0.9, 1);
    expect(h.status).toBe('fresh');
  });

  it('a pod that goes silent becomes stale, then lost', () => {
    const { state, end } = runSim({ pods: [{ id: 6 }] }, 5);
    expect(state.health(end).pods[0].status).toBe('fresh');
    expect(state.health(end + at(300)).pods[0].status).toBe('stale');
    expect(state.health(end + at(2100)).pods[0].status).toBe('lost');
    expect(state.health(end + at(2100)).pods[0].packetsPerS).toBe(0);
  });

  it('tracks hub status lines and the phone', () => {
    const state = new PodState(cfg.state);
    state.noteStatus({ kind: 'status', text: 'I1 rx=3', tArrivalNs: 5n });
    state.notePhone({ kind: 'phone', q: ID, tArrivalNs: 7n });
    const h = state.health(10n);
    expect(h.hub).toEqual({ lines: 1, lastText: 'I1 rx=3', lastArrivalNs: 5n });
    expect(h.phone).toEqual({ lines: 1, lastArrivalNs: 7n });
    expect(h.pods).toEqual([]);
  });
});
