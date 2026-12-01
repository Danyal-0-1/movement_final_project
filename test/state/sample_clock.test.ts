import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { type Config, loadConfig } from '../../src/core/config.js';
import { AXIS_X, DEG, fromAxisAngle } from '../../src/core/quat.js';
import { makeRng } from '../../src/core/rng.js';
import type { Chunk, PodRec, PodSample, Quat, SampleTiming } from '../../src/core/types.js';
import { POD_NAMES } from '../../src/protocol/constants.js';
import { type TruthRecord, SimulatorCore } from '../../src/sources/simulator.js';
import { PodState } from '../../src/state/health.js';
import { PodTracker } from '../../src/state/pod_state.js';
import { SampleClock } from '../../src/state/sample_clock.js';
import { FIXED_WALL_MS, parseChunks, simConfig } from '../sim_helpers.js';

/**
 * S4b, the sample clock: the rows of docs/STEP2_INTERFACES.md §2 (D-25), first match wins.
 * Times are explicit; nothing here reads a clock.
 */

const cfg = loadConfig().config;
const RC = cfg.state.restart;
const SCENARIOS = fileURLToPath(new URL('../../config/scenarios/', import.meta.url));

interface Flags {
  id?: number;
  held?: boolean;
  restart?: boolean;
  suspect?: boolean;
  legacy?: boolean;
}

/** One S4 output by hand: a packet that arrived at tMs (arrival clock) with the pod stamp `ms`. */
function pkt(tMs: number, ms: number, f: Flags = {}): PodSample {
  const id = f.id ?? 5;
  const rec: PodRec = {
    kind: 'pod',
    id,
    name: POD_NAMES[id],
    batt: f.legacy ? -1 : 0.9,
    q: { x: 0, y: 0, z: 0, w: 1 },
    count: 0,
    ms: ms & 0xffff,
    tArrivalNs: BigInt(Math.round(tMs * 1e6)),
  };
  if (f.legacy) rec.legacy = true;
  const s: PodSample = { rec, held: f.held ?? false, gap: 0, restart: f.restart ?? false, status: 'fresh' };
  if (f.suspect) s.suspect = true;
  return s;
}

const fresh = (epoch: number, tSampleS: number, dtS: number): SampleTiming => ({
  epoch,
  fresh: true,
  tSampleS,
  dtS,
  dtSource: 'pod-ms',
});
const still = (epoch: number, tSampleS: number): SampleTiming => ({ epoch, fresh: false, tSampleS, dtS: 0, dtSource: 'none' });
const start = (epoch: number): SampleTiming => ({ epoch, fresh: true, tSampleS: 0, dtS: null, dtSource: 'none' });

/** S4 then S4b over parsed records, as the pipeline chains them. */
function chain(c: Config, recs: PodRec[]): { samples: PodSample[]; timings: SampleTiming[]; clock: SampleClock } {
  const state = new PodState(c.state);
  const clock = new SampleClock(c.state);
  const samples: PodSample[] = [];
  const timings: SampleTiming[] = [];
  for (const r of recs) {
    const s = state.step(r);
    samples.push(s);
    timings.push(clock.step(s));
  }
  return { samples, timings, clock };
}

/** Simulates `durationS` seconds and keeps every truth record. */
function simulateWithTruth(c: Config, durationS: number): { chunks: Chunk[]; truth: TruthRecord[] } {
  const core = new SimulatorCore(c.simulator, c.sources.heartbeatMs, FIXED_WALL_MS);
  const truth: TruthRecord[] = [];
  core.onTruth = (r) => truth.push(r);
  const chunks: Chunk[] = [];
  while (core.timeMs < durationS * 1000) {
    const ch = core.step();
    if (ch) chunks.push(ch);
  }
  return { chunks, truth };
}

/**
 * A host stall: the chunks that would have arrived in (fromS, fromS + stallS] are handed over together, late, at the
 * end of the stall, as one chunk. The bytes and their order do not change; only their arrival times do.
 */
function stallHost(chunks: Chunk[], fromS: number, stallS: number): Chunk[] {
  const from = BigInt(Math.round(fromS * 1e9));
  const to = BigInt(Math.round((fromS + stallS) * 1e9));
  const late = chunks.filter((ch) => ch.tArrivalNs > from && ch.tArrivalNs <= to);
  const total = late.reduce((n, ch) => n + ch.bytes.length, 0);
  const bytes = new Uint8Array(total);
  let o = 0;
  for (const ch of late) {
    bytes.set(ch.bytes, o);
    o += ch.bytes.length;
  }
  const burst: Chunk = { bytes, tArrivalNs: to, tWallMs: FIXED_WALL_MS + Number(to / 1_000_000n) };
  return [...chunks.filter((ch) => ch.tArrivalNs <= from), burst, ...chunks.filter((ch) => ch.tArrivalNs > to)];
}

const podRecs = (c: Config, chunks: Chunk[]): PodRec[] =>
  parseChunks(c, chunks).recs.filter((r): r is PodRec => r.kind === 'pod');

/** Not near identity: a jump of this pod is a suspect first, then a restart or a glitch. */
const TILTED = fromAxisAngle(AXIS_X, 70 * DEG);

/** One parsed binary record of LeftHand by hand, for S4 then S4b. */
function podRec(tMs: number, count: number, ms: number, q: Quat = TILTED): PodRec {
  const tArrivalNs = BigInt(Math.round(tMs * 1e6));
  return { kind: 'pod', id: 5, name: 'LeftHand', batt: 0.9, q, count: count & 0xffff, ms: ms & 0xffff, tArrivalNs };
}

/** S4 then S4b, packet by packet, as the pipeline chains them. */
function stages(): { s4: PodTracker; s4b: SampleClock; step: (r: PodRec) => [PodSample, SampleTiming] } {
  const s4 = new PodTracker(5, cfg.state);
  const s4b = new SampleClock(cfg.state);
  return {
    s4,
    s4b,
    step: (r) => {
      const s = s4.step(r);
      return [s, s4b.step(s)];
    },
  };
}

describe('sample clock: the rows of the contract, by hand', () => {
  it('row 1, first sight: epoch 0, fresh, tSampleS 0, no interval', () => {
    const clock = new SampleClock(cfg.state);
    expect(clock.step(pkt(1000, 40_000))).toEqual(start(0));
  });

  it('row 4: a fresh binary packet takes its interval from the pod clock; arrival jitter does not reach dtS', () => {
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 1000));
    // Arrival intervals of 29, 37 and 27 ms (radio and USB jitter); the pod decoded its samples 31, 32 and 31 ms apart.
    expect(clock.step(pkt(29, 1031))).toEqual(fresh(0, 0.031, 0.031));
    expect(clock.step(pkt(66, 1063))).toEqual(fresh(0, 0.063, 0.032));
    expect(clock.step(pkt(93, 1094))).toEqual(fresh(0, 0.094, 0.031));
  });

  it('row 4, an ms wrap (65535 → 0) inside an interval: the true interval', () => {
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 65_520));
    expect(clock.step(pkt(31, 15))).toEqual(fresh(0, 0.031, 0.031)); // 65520 + 31 = 65551 → 15 after the wrap
    expect(clock.step(pkt(62, 46))).toEqual(fresh(0, 0.062, 0.031));
  });

  it('row 4, two packets in one chunk (the same arrival time): both fresh, each with its own Δms', () => {
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 5000));
    expect(clock.step(pkt(40, 5018))).toEqual(fresh(0, 0.018, 0.018));
    // Δt_arrival = 0: Δms − Δt = +18 ms, inside the window.
    expect(clock.step(pkt(40, 5036))).toEqual(fresh(0, 0.036, 0.018));
  });

  it('row 4, loss: the interval spans the lost packets (dtS = the time elapsed on the pod clock)', () => {
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 2000));
    // Three packets lost in the radio: the next one carries a sample decoded 125 ms after the reference.
    expect(clock.step(pkt(125, 2125))).toEqual(fresh(0, 0.125, 0.125));
  });

  it('row 4, a long silence beyond 65.536 s: the number of wraps is the one that fits the arrival clock', () => {
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 1000));
    // 100 s later `ms` has moved 100000 ms: (1000 + 100000) mod 65536 = 35464, one wrap.
    expect(clock.step(pkt(100_000, 1000 + 100_000))).toEqual(fresh(0, 100, 100));
    // 150 s of arrival time on a pod clock 0.1 % slow: 149850 ms, two wraps, 150 ms behind, inside tol = 250 + 300 ms.
    // The interval is the pod's, not the arrival clock's.
    expect(clock.step(pkt(250_000, 1000 + 100_000 + 149_850))).toEqual(fresh(0, 249.85, 149.85));
  });

  it('row 5, after a long silence a pod clock that moved far less than the arrival clock is contradicted', () => {
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 1000));
    // 100 s of arrival time, but `ms` moved 50 s: no number of wraps fits (dev = −50000 or +15536 ms).
    expect(clock.step(pkt(100_000, 1000 + 50_000))).toEqual(still(0, 0));
  });

  it('row 1, a restart: the next epoch, tSampleS 0, no interval; the next packet is measured from it', () => {
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 20_000));
    expect(clock.step(pkt(31, 20_031))).toEqual(fresh(0, 0.031, 0.031));
    expect(clock.step(pkt(2000, 150, { restart: true }))).toEqual(start(1));
    expect(clock.step(pkt(2031, 181))).toEqual(fresh(1, 0.031, 0.031));
    expect(clock.step(pkt(5000, 20, { restart: true }))).toEqual(start(2));
  });

  it('row 1, a restart flagged on a held packet: row 1 wins (first match); the reference is the suspect', () => {
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 20_000));
    // S4 holds a packet as a suspect, then confirms the restart on the next packet, which repeats its sample.
    expect(clock.step(pkt(1000, 100, { suspect: true }))).toEqual(still(0, 0));
    expect(clock.step(pkt(1031, 100, { held: true, restart: true }))).toEqual(start(1));
    expect(clock.step(pkt(1062, 131))).toEqual(fresh(1, 0.031, 0.031));
  });

  it('row 1, a held confirmation 300 ms after the suspect (radio losses): the reference is the suspect, not it', () => {
    // The held packet repeats the suspect's sample, which the suspect first carried (S4's anchor stays on it). Taken
    // as the reference, its late arrival made every later packet that arrives on time look 300 ms ahead: row 5 for
    // 25 s, while S4 flagged nothing (review).
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 20_000));
    expect(clock.step(pkt(1000, 100, { suspect: true }))).toEqual(still(0, 0));
    expect(clock.step(pkt(1300, 100, { held: true, restart: true }))).toEqual(start(1));
    // On time, 331 ms after the suspect on both clocks.
    expect(clock.step(pkt(1331, 431))).toEqual(fresh(1, 0.331, 0.331));
    expect(clock.step(pkt(1362, 462))).toEqual(fresh(1, 0.362, 0.031));
  });

  it('row 2, a held frame: not fresh, dtS 0, tSampleS unchanged; the next fresh interval spans the held run', () => {
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 1000));
    expect(clock.step(pkt(31, 1031))).toEqual(fresh(0, 0.031, 0.031));
    expect(clock.step(pkt(62, 1031, { held: true }))).toEqual(still(0, 0.031));
    expect(clock.step(pkt(94, 1031, { held: true }))).toEqual(still(0, 0.031));
    // The reference was kept: the first appearance of the sample, ms 1031.
    expect(clock.step(pkt(125, 1125))).toEqual(fresh(0, 0.125, 0.094));
  });

  it('row 2, a suspect: not a measurement; the next packet is measured from the reference before it', () => {
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 1000));
    clock.step(pkt(31, 1031));
    expect(clock.step(pkt(62, 54_321, { suspect: true }))).toEqual(still(0, 0.031));
    expect(clock.step(pkt(94, 1094))).toEqual(fresh(0, 0.094, 0.063));
  });

  it('row 5, a duplicate `ms` that S4 did not flag as held: not fresh, the reference kept', () => {
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 1000));
    clock.step(pkt(31, 1031));
    expect(clock.step(pkt(62, 1031))).toEqual(still(0, 0.031));
    expect(clock.step(pkt(94, 1094))).toEqual(fresh(0, 0.094, 0.063));
  });

  it('row 5, an out-of-order packet (an older `ms`): not fresh, the reference kept', () => {
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 1000));
    clock.step(pkt(31, 1031));
    expect(clock.step(pkt(62, 1010))).toEqual(still(0, 0.031));
    expect(clock.step(pkt(94, 1094))).toEqual(fresh(0, 0.094, 0.063));
  });

  it('row 5, contradicted: `ms` ahead of the arrival clock by more than tol, or behind by more than tol + maxDelayMs', () => {
    const ahead = new SampleClock(cfg.state);
    ahead.step(pkt(0, 1000));
    // Δt = 31 ms, Δms = 331 ms: dev = +300 ms > tol = 250.06 ms.
    expect(ahead.step(pkt(31, 1331))).toEqual(still(0, 0));
    const behind = new SampleClock(cfg.state);
    behind.step(pkt(0, 1000));
    // Δt = 3000 ms, Δms = 31 ms: dev = −2969 ms < −(256 + 2000) ms.
    expect(behind.step(pkt(3000, 1031))).toEqual(still(0, 0));
  });

  it('the check is one-sided: its edges lie tol above and tol + maxDelayMs below the arrival clock (D-25)', () => {
    const after = (dtMs: number, dMs: number): SampleTiming => {
      const clock = new SampleClock(cfg.state);
      clock.step(pkt(0, 10_000));
      return clock.step(pkt(dtMs, 10_000 + dMs));
    };
    // Δt = 1000 ms: tol = msTolMs + msTolFraction·Δt (252 ms with the defaults), an integer, so the edge is exact.
    const tol1 = RC.msTolMs + RC.msTolFraction * 1000;
    expect(Number.isInteger(tol1)).toBe(true);
    expect(after(1000, 1000 + tol1)).toEqual(fresh(0, (1000 + tol1) / 1000, (1000 + tol1) / 1000));
    expect(after(1000, 1000 + tol1 + 1).fresh).toBe(false);
    // Δt = 3000 ms: a packet may lag by tol + maxDelayMs (2256 ms with the defaults): a late delivery, not a jump.
    const tol3 = RC.msTolMs + RC.msTolFraction * 3000;
    const lowest = 3000 - tol3 - RC.maxDelayMs;
    expect(Number.isInteger(lowest) && lowest > 0).toBe(true);
    expect(after(3000, lowest)).toEqual(fresh(0, lowest / 1000, lowest / 1000));
    expect(after(3000, lowest - 1).fresh).toBe(false);
  });

  it('row 3, a legacy JSON pod: the arrival interval (0 for two lines in one chunk), and fallbacks() counts it', () => {
    const clock = new SampleClock(cfg.state);
    const line = (tMs: number): PodSample => pkt(tMs, tMs, { legacy: true });
    const arrival = (tSampleS: number, dtS: number): SampleTiming => ({
      epoch: 0,
      fresh: true,
      tSampleS,
      dtS,
      dtSource: 'arrival',
    });
    expect(clock.step(line(0))).toEqual(start(0));
    expect(clock.step(line(100))).toEqual(arrival(0.1, 0.1));
    expect(clock.step(line(200))).toEqual(arrival(0.2, 0.1));
    expect(clock.step(line(200))).toEqual(arrival(0.2, 0));
    expect(clock.step(line(350))).toEqual(arrival(0.35, 0.15));
    // The first line of an epoch has no interval, so it is not a fallback.
    expect(clock.fallbacks()).toEqual({ LeftHand: 4 });
  });

  it('fallbacks() lists every pod seen, by name, in id order; a pod on its own clock counts 0', () => {
    const clock = new SampleClock(cfg.state);
    expect(clock.fallbacks()).toEqual({});
    for (let i = 0; i < 4; i++) {
      clock.step(pkt(i * 31, 1000 + i * 31, { id: 8 }));
      clock.step(pkt(i * 31, i * 31, { id: 2, legacy: true }));
      clock.step(pkt(i * 31, 5000 + i * 31, { id: 5 }));
    }
    const f = clock.fallbacks();
    expect(Object.keys(f)).toEqual([POD_NAMES[2], POD_NAMES[5], POD_NAMES[8]]);
    expect(f).toEqual({ [POD_NAMES[2]]: 3, [POD_NAMES[5]]: 0, [POD_NAMES[8]]: 0 });
  });

  it('one timeline per pod id: a restart or a silence of one pod leaves another pod alone', () => {
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 1000, { id: 5 }));
    clock.step(pkt(0, 7000, { id: 8 }));
    expect(clock.step(pkt(31, 1031, { id: 5 }))).toEqual(fresh(0, 0.031, 0.031));
    expect(clock.step(pkt(500, 150, { id: 5, restart: true }))).toEqual(start(1));
    expect(clock.step(pkt(500, 7500, { id: 8 }))).toEqual(fresh(0, 0.5, 0.5));
    expect(clock.step(pkt(531, 181, { id: 5 }))).toEqual(fresh(1, 0.031, 0.031));
  });

  it('a pod that switches between legacy JSON and binary starts a new epoch (its `ms` changes meaning)', () => {
    const clock = new SampleClock(cfg.state);
    clock.step(pkt(0, 30_000));
    clock.step(pkt(31, 30_031));
    expect(clock.step(pkt(1000, 1000, { legacy: true }))).toEqual(start(1));
    const legacyStep = clock.step(pkt(1100, 1100, { legacy: true }));
    expect(legacyStep).toEqual({ epoch: 1, fresh: true, tSampleS: 0.1, dtS: 0.1, dtSource: 'arrival' });
    expect(clock.step(pkt(5000, 12))).toEqual(start(2));
    expect(clock.step(pkt(5031, 43))).toEqual(fresh(2, 0.031, 0.031));
  });

  it('a 400 ms late burst, by hand: no restart, and every packet fresh on the pod clock (row 4)', () => {
    // Packets every 31.25 ms with fresh samples, 2 ms of radio latency. The host stalls from 500 ms to 900 ms; the
    // 13 packets that would have arrived then are handed over together at 900 ms.
    const state = new PodState(cfg.state);
    const clock = new SampleClock(cfg.state);
    let late = 0;
    for (let i = 0; i < 60; i++) {
      const sentMs = i * 31.25;
      let arrivalMs = sentMs + 2;
      if (arrivalMs > 500 && arrivalMs <= 900) {
        arrivalMs = 900;
        late++;
      }
      const ms = 5000 + Math.floor(sentMs);
      const rec: PodRec = { ...pkt(arrivalMs, ms).rec, count: 100 + i, q: { x: 0.5, y: 0, z: 0, w: Math.sqrt(0.75) } };
      const s = state.step(rec);
      expect(s.restart).toBe(false);
      expect(s.suspect).toBeUndefined();
      const t = clock.step(s);
      if (i === 0) expect(t).toEqual(start(0));
      // The sample timeline is the pod's own: (ms − 5000) / 1000, untouched by the stall.
      else expect(t).toEqual(fresh(0, (ms - 5000) / 1000, (ms - (5000 + Math.floor((i - 1) * 31.25))) / 1000));
    }
    expect(late).toBe(13);
    expect(state.health(2_000_000_000n).pods[0]).toMatchObject({ restarts: 0, glitches: 0 });
  });
});

describe('S4 then S4b: a reference delivered late, by hand (D-25)', () => {
  /** 100 packets on time, 31.25 ms apart, each a new sample: count 40 000 + i, ms 20 000 + round(31.25·i). */
  function before100(step: (r: PodRec) => [PodSample, SampleTiming]): void {
    for (let i = 0; i < 100; i++) step(podRec(i * 31.25, 40_000 + i, 20_000 + Math.round(i * 31.25)));
  }

  it.each([300, 500])('a restart confirmed by a held packet %s ms after the suspect: every packet after it is fresh', (gapMs) => {
    const { s4, step } = stages();
    before100(step);
    // The pod rebooted; its first packet heard is not near identity: a suspect. The radio loses the next ones; the
    // first through repeats the suspect's sample, gapMs later, and confirms the restart.
    expect(step(podRec(9000, 150, 4800))[0].suspect).toBe(true);
    const lost = Math.round(gapMs / 31.25) - 1;
    const [conf, tConf] = step(podRec(9000 + gapMs, 151 + lost, 4800));
    expect(conf).toMatchObject({ restart: true, held: true });
    expect(tConf).toEqual(start(1));
    // Then 400 packets on time (12.5 s), each a new sample: every one fresh on the pod clock, measured from the
    // suspect, which first carried the confirmed sample.
    for (let k = 1; k <= 400; k++) {
      const ms = 4800 + Math.round(gapMs + k * 31.25);
      const [s, t] = step(podRec(9000 + gapMs + k * 31.25, 151 + lost + k, ms));
      expect(s.restart || s.suspect || s.held).toBe(false);
      if (k === 1) expect(t).toEqual(fresh(1, (ms - 4800) / 1000, (ms - 4800) / 1000));
      expect(t).toMatchObject({ epoch: 1, fresh: true, dtSource: 'pod-ms' });
    }
    expect(s4.restarts).toBe(1);
  });

  it('a restart confirmed by a packet that a host stall delivers late: the next epoch is measured from the suspect', () => {
    // The suspect arrives on time at 9000 ms. The host stalls until 9500 ms: the confirmation (sent at 9031.25 ms,
    // ms 4831) and the packets after it arrive together, late. The sensor then holds that sample until 9700 ms.
    // The first new sample after it arrives on time. From the confirmation's late arrival its `ms` would be 469 ms
    // ahead; from where the suspect puts it, on time.
    const { s4, step } = stages();
    before100(step);
    expect(step(podRec(9000, 150, 4800))[0].suspect).toBe(true);
    const out: [PodSample, SampleTiming][] = [];
    for (let k = 1; k <= 60; k++) {
      const sentMs = 9000 + k * 31.25;
      const ms = sentMs < 9700 ? 4831 : 4800 + Math.round(sentMs - 9000);
      out.push(step(podRec(Math.max(sentMs, 9500), 150 + k, ms)));
    }
    expect(out[0][0]).toMatchObject({ restart: true, held: false });
    expect(out[0][1]).toEqual(start(1));
    expect(out.slice(1).every(([s]) => !s.restart && !s.suspect)).toBe(true);
    expect(s4.restarts).toBe(1);
    // Held while the sensor holds (sent up to 9687.5 ms), then fresh on the pod clock from the first new sample.
    out.slice(1).forEach(([s, t], j) => {
      const sentMs = 9000 + (j + 2) * 31.25;
      expect(s.held).toBe(sentMs < 9700);
      expect(t).toMatchObject({ epoch: 1, fresh: sentMs >= 9700 });
    });
    const firstNew = out.find(([s]) => !s.held && s.rec.ms !== 4831)!;
    expect(firstNew[1]).toEqual(fresh(1, (5519 - 4831) / 1000, (5519 - 4831) / 1000));
  });

  it('a packet whose `ms` lags by 512 ms (a cleared bit, `count` in sequence): row 5 for it, and nothing else changes', () => {
    const { s4, step } = stages();
    before100(step);
    const [bad, tBad] = step(podRec(3125, 40_100, 23_125 - 512));
    expect(bad).toMatchObject({ restart: false, held: false });
    expect(tBad).toEqual(still(0, 3.094)); // an older `ms` than the reference: not a new measurement
    // The next packets agree with the clock again: fresh, measured from the reference before the bad packet.
    expect(step(podRec(3156.25, 40_101, 23_156))[1]).toEqual(fresh(0, 3.156, 0.062));
    for (let i = 102; i < 140; i++) {
      const [s, t] = step(podRec(i * 31.25, 40_000 + i, 20_000 + Math.round(i * 31.25)));
      expect(s.restart || s.suspect === true).toBe(false);
      expect(t.fresh).toBe(true);
    }
    expect(s4.restarts + s4.glitches).toBe(0);
  });

  it.each([0.0019, -0.0019])('a pod clock off by %s for an hour, with arrival jitter, then a late burst: all fresh', (rate) => {
    // msTolFraction (0.2 %) is the pod clock error the check allows; the arrival basis follows a clock within it, so
    // nothing builds up however long the pod streams. Arrival: sent + 2 ms + up to 4 ms of jitter (USB hand-over).
    // At the end the sensor stalls for 0.6 s and the host stalls for 0.5 s from 0.15 s before it (as in review).
    const { s4, step } = stages();
    const rng = makeRng(7);
    const n = 3600 * 32;
    const stallFrom = (n - 60) * 31.25;
    let lastMs = -1;
    let fresh = 0;
    for (let i = 0; i < n; i++) {
      const sentMs = i * 31.25;
      const sensing = sentMs < stallFrom || sentMs >= stallFrom + 600;
      const ms = sensing ? Math.floor(5000 + (1 + rate) * sentMs) : lastMs;
      let arrivalMs = sentMs + 2 + 4 * rng.next();
      if (arrivalMs > stallFrom - 150 && arrivalMs <= stallFrom + 350) arrivalMs = stallFrom + 350;
      const [s, t] = step(podRec(arrivalMs, i, ms));
      if (s.restart || s.suspect) throw new Error(`packet ${i}: restart ${s.restart}, suspect ${s.suspect}`);
      if (i > 0 && t.fresh !== (ms !== lastMs)) throw new Error(`packet ${i}: fresh ${t.fresh}`);
      if (t.fresh) fresh++;
      lastMs = ms;
    }
    expect(fresh).toBe(n - 20); // the 0.6 s sensor stall repeats one sample 20 times (sent 0 to 593.75 ms into it)
    expect(s4.restarts + s4.glitches).toBe(0);
  });
});

describe('sample clock: on simulated streams with known truth', () => {
  it('fresh samples are exactly the planted ones, and tSampleS follows the sensor clock to within its 1 ms stamp', () => {
    const c = simConfig({
      seed: 4,
      pods: [{ id: 3, motion: { kind: 'turn', axis: [0, 0, 1], rateDegPerS: 45 } }, { id: 5 }],
      lossPercent: 5,
      sensorDropout: 0.3,
      restarts: [{ id: 5, atS: 8 }],
    });
    const { chunks, truth } = simulateWithTruth(c, 20);
    const recs = podRecs(c, chunks);
    const { samples, timings } = chain(c, recs);
    for (const id of [3, 5]) {
      // A sample's index numbers the decodes of its own pod.
      const tSense = new Map<number, number>();
      for (const r of truth) if (r.kind === 'sample' && r.id === id) tSense.set(r.index, r.tSenseMs);
      const deliveries = truth.filter(
        (r): r is Extract<TruthRecord, { kind: 'delivery' }> => r.kind === 'delivery' && r.id === id,
      );
      const mine = samples.map((s, i) => ({ s, t: timings[i] })).filter((x) => x.s.rec.id === id);
      expect(mine.length).toBeGreaterThan(500);
      let prev: SampleTiming | null = null;
      let prevIndex = -1;
      let epochStartMs = 0;
      let freshCount = 0;
      mine.forEach(({ s, t }, k) => {
        const d = deliveries[k];
        expect(s.rec.count).toBe(d.count); // the k-th parsed packet is the k-th delivered one
        const sense = tSense.get(d.index)!;
        if (prev === null || s.restart) {
          expect(t).toEqual(start(prev === null ? 0 : prev.epoch + 1));
          epochStartMs = sense;
        } else if (d.index === prevIndex) {
          // The same sensor sample again (a held frame): no measurement.
          expect(s.held).toBe(true);
          expect(t).toEqual(still(prev.epoch, prev.tSampleS));
        } else {
          // A new sample: fresh on the pod clock, never rejected on a clean stream.
          expect(t.fresh).toBe(true);
          expect(t.dtSource).toBe('pod-ms');
          expect(t.epoch).toBe(prev.epoch);
          // Each stamp is floor(t_sense + offset): an interval is within 1 ms of the truth, and so is the timeline,
          // which is the exact sum of the stamps' differences (no drift however long the epoch).
          expect(Math.abs(t.dtS! * 1000 - (sense - tSense.get(prevIndex)!))).toBeLessThan(1);
          expect(Math.abs(t.tSampleS * 1000 - (sense - epochStartMs))).toBeLessThan(1);
          expect(t.tSampleS - prev.tSampleS).toBeCloseTo(t.dtS!, 9);
          freshCount++;
        }
        prev = t;
        prevIndex = d.index;
      });
      expect(freshCount).toBeGreaterThan(400);
    }
    expect(timings.filter((t) => t.epoch === 1).length).toBeGreaterThan(300); // pod 5 after its restart
  });

  it("Kev's fixture: the ms wrap, the count wrap, the stall and the restart on the sample timeline", () => {
    const { config: c } = loadConfig({ file: join(SCENARIOS, 'fixture_spin_hold_wrap_restart.yaml') });
    const { chunks } = simulateWithTruth(c, 20);
    const recs = podRecs(c, chunks);
    const { samples, timings, clock } = chain(c, recs);
    const tS = (i: number): number => Number(samples[i].rec.tArrivalNs) / 1e9;
    // Nothing is ever contradicted: every packet S4 calls a new sample is fresh, every other one is not.
    expect(samples.some((s) => s.suspect)).toBe(false);
    samples.forEach((s, i) => expect(timings[i].fresh).toBe(!s.held));
    // The ms wrap (about 2.05 s) and the count wrap (about 4.05 s) pass as ordinary intervals.
    const wrapMs = samples.findIndex((s, i) => i > 0 && s.rec.ms < samples[i - 1].rec.ms);
    const wrapCount = samples.findIndex((s, i) => i > 0 && s.rec.count < samples[i - 1].rec.count);
    expect(tS(wrapMs)).toBeGreaterThan(2);
    expect(tS(wrapMs)).toBeLessThan(2.1);
    expect(tS(wrapCount)).toBeGreaterThan(4);
    expect(tS(wrapCount)).toBeLessThan(4.1);
    for (const i of [wrapMs, wrapCount]) {
      expect(timings[i].epoch).toBe(0);
      if (timings[i].fresh) expect(timings[i].dtS).toBeLessThan(0.1);
    }
    // The stall (6.0 s to 6.5 s): a run of held frames, then one interval that spans it.
    const inStall = timings.filter((_, i) => tS(i) > 6.1 && tS(i) < 6.5);
    expect(inStall.length).toBeGreaterThan(10);
    expect(inStall.every((t) => !t.fresh)).toBe(true);
    const back = timings.find((t, i) => tS(i) > 6.5 && t.fresh)!;
    expect(back.dtS).toBeGreaterThan(0.5);
    expect(back.dtS).toBeLessThan(0.6);
    // The restart (silent from 10 s, back at 11 s): epoch 1 from the first packet after the boot, at tSampleS 0.
    const first1 = timings.findIndex((t) => t.epoch === 1);
    expect(samples[first1].restart).toBe(true);
    expect(tS(first1)).toBeGreaterThan(11);
    expect(tS(first1)).toBeLessThan(11.1);
    expect(timings[first1]).toEqual(start(1));
    expect(timings.slice(0, first1).every((t) => t.epoch === 0)).toBe(true);
    expect(timings.slice(first1).every((t) => t.epoch === 1)).toBe(true);
    expect(clock.fallbacks()).toEqual({ LeftHand: 0 });
  });

  it.each([0.4, 1.5])('a %s s host stall that delivers a burst late leaves every timing as it was (no restart)', (stallS) => {
    const c = simConfig({ seed: 6, pods: [{ id: 1 }, { id: 5 }, { id: 9 }], lossPercent: 3 });
    const { chunks } = simulateWithTruth(c, 6);
    const calm = chain(c, podRecs(c, chunks));
    const late = chain(c, podRecs(c, stallHost(chunks, 3, stallS)));
    expect(late.samples.length).toBe(calm.samples.length);
    const delayed = late.samples.filter((s, i) => s.rec.tArrivalNs !== calm.samples[i].rec.tArrivalNs).length;
    expect(delayed).toBeGreaterThan(30);
    // The sample timeline comes from the pods' own clocks: the late burst changes none of it.
    expect(late.timings).toEqual(calm.timings);
    expect(late.samples.some((s) => s.restart || s.suspect)).toBe(false);
  });

  it.each([
    [6.0, 0.4],
    [5.95, 0.4],
    [5.6, 1.5],
  ])("Kev's fixture with a host stall from %s s for %s s, ending inside its held run: no restart, the same timings", (fromS, stallS) => {
    // The stall of the fixture holds one sample from 6.0 s to 6.5 s. The host stall hands that sample's first packet
    // over late (by up to 0.4 s or 1.5 s), and the next new sample, after 6.5 s, on time. Measured from that late
    // arrival, the new sample's `ms` ran ahead: a suspect at 6.516 s, a restart at 6.548 s (review). Measured from
    // its arrival basis, nothing. The phone and hub lines are off, so that a 1.5 s burst fits the parser's buffer
    // (parser.maxBufferBytes, 4096 bytes; with the phone it sheds the oldest bytes, brief §2.2 rule 4).
    const off = ['simulator.phone.enabled=false', 'simulator.hubStatus.enabled=false'];
    const { config: c } = loadConfig({ file: join(SCENARIOS, 'fixture_spin_hold_wrap_restart.yaml'), sets: off });
    const { chunks } = simulateWithTruth(c, 9);
    const calm = chain(c, podRecs(c, chunks));
    const late = chain(c, podRecs(c, stallHost(chunks, fromS, stallS)));
    expect(late.samples.map((s) => s.rec.count)).toEqual(calm.samples.map((s) => s.rec.count));
    // The first packet of the held run's sample: the one followed by ten held frames.
    const anchor = late.samples.findIndex((s, i) => !s.held && late.samples.slice(i + 1, i + 11).every((h) => h.held));
    expect(Number(late.samples[anchor].rec.tArrivalNs - calm.samples[anchor].rec.tArrivalNs) / 1e6).toBeGreaterThan(RC.msTolMs);
    expect(late.samples.some((s) => s.restart || s.suspect)).toBe(false);
    expect(late.timings).toEqual(calm.timings);
  });

  it('a host stall that ends inside a held run of a turning pod: no restart, the same timings', () => {
    // As in review: LeftHand turns at 40°/s from a 60° tilt, its sensor stalls from 3.0 s to 3.6 s, the host from
    // 2.85 s to 3.35 s. Before the arrival basis: a suspect at 3.628 s and a restart at 3.660 s.
    const pod = { id: 5, motion: { kind: 'turn', axis: [1, 0, 0], rateDegPerS: 40 }, orientation: [0.5, 0, 0, Math.sqrt(0.75)] };
    const c = simConfig({ seed: 6, pods: [pod], stalls: [{ id: 5, atS: 3, durationS: 0.6 }] });
    const { chunks } = simulateWithTruth(c, 6);
    const calm = chain(c, podRecs(c, chunks));
    const late = chain(c, podRecs(c, stallHost(chunks, 2.85, 0.5)));
    expect(late.samples.some((s) => s.restart || s.suspect)).toBe(false);
    expect(late.timings).toEqual(calm.timings);
  });

  it('the same 400 ms burst with the two-sided window of session 1 (maxDelayMs ≈ 0) was taken for restarts', () => {
    // The control for the test above: without the one-sided allowance the first late packet of each pod is a jump.
    const twoSided = { state: { restart: { maxDelayMs: 1 } } };
    const c = simConfig({ seed: 6, pods: [{ id: 1 }, { id: 5 }, { id: 9 }], lossPercent: 3 }, twoSided);
    const { chunks } = simulateWithTruth(c, 6);
    const late = chain(c, podRecs(c, stallHost(chunks, 3, 0.4)));
    expect(late.samples.some((s) => s.restart || s.suspect)).toBe(true);
  });
});
