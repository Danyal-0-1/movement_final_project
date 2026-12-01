import { describe, expect, it } from 'vitest';
import { type Config, loadConfig } from '../../src/core/config.js';
import { AXIS_X, DEG, fromAxisAngle, neg } from '../../src/core/quat.js';
import type { Chunk, PodRec, PodSample, Quat } from '../../src/core/types.js';
import { PodState } from '../../src/state/health.js';
import { PodTracker } from '../../src/state/pod_state.js';
import { evidence, follow, isNearIdentity } from '../../src/state/restart.js';
import { FIXED_WALL_MS, parseChunks, simConfig, simulate } from '../sim_helpers.js';

/**
 * The S4 changes of step 2 (docs/STEP2_INTERFACES.md §2, D-25): the suspect flag, the one-sided `ms` window measured
 * from the anchor's arrival basis, the order in which a suspect is resolved, and an all-zero quaternion that is no
 * longer "near identity". Session 1's tests (pod_state.test.ts) stay as they are.
 */

const cfg = loadConfig().config;
const RC = cfg.state.restart;
const ID: Quat = { x: 0, y: 0, z: 0, w: 1 };
const ZERO: Quat = { x: 0, y: 0, z: 0, w: 0 };
const TILTED = fromAxisAngle(AXIS_X, 70 * DEG);

function rec(tMs: number, count: number, ms: number, q: Quat = TILTED): PodRec {
  const tArrivalNs = BigInt(Math.round(tMs * 1e6));
  return { kind: 'pod', id: 5, name: 'LeftHand', batt: 0.9, q, count: count & 0xffff, ms: ms & 0xffff, tArrivalNs };
}

/** Feeds n packets 31.25 ms apart, each with a fresh sample, from given counters. */
function run(tr: PodTracker, n: number, t0: number, count0: number, ms0: number, q: Quat = TILTED): PodSample[] {
  const out: PodSample[] = [];
  for (let i = 0; i < n; i++) out.push(tr.step(rec(t0 + i * 31.25, count0 + i, ms0 + Math.round(i * 31.25), q)));
  return out;
}

/** The 101st packet of `run(tr, 100, 0, 40_000, 20_000)`, carrying on from the stream. */
const NEXT = { t: 100 * 31.25, count: 40_100, ms: 20_000 + Math.round(100 * 31.25) };

/** A host stall: the chunks of (fromS, fromS + stallS] are handed over together, late, at its end. */
function stallHost(chunks: Chunk[], fromS: number, stallS: number): Chunk[] {
  const from = BigInt(Math.round(fromS * 1e9));
  const to = BigInt(Math.round((fromS + stallS) * 1e9));
  const late = chunks.filter((c) => c.tArrivalNs > from && c.tArrivalNs <= to);
  const bytes = new Uint8Array(late.reduce((n, c) => n + c.bytes.length, 0));
  let o = 0;
  for (const c of late) {
    bytes.set(c.bytes, o);
    o += c.bytes.length;
  }
  const burst: Chunk = { bytes, tArrivalNs: to, tWallMs: FIXED_WALL_MS + Number(to / 1_000_000n) };
  return [...chunks.filter((c) => c.tArrivalNs <= from), burst, ...chunks.filter((c) => c.tArrivalNs > to)];
}

function track(c: Config, chunks: Chunk[]): PodSample[] {
  const state = new PodState(c.state);
  return parseChunks(c, chunks)
    .recs.filter((r): r is PodRec => r.kind === 'pod')
    .map((r) => state.step(r));
}

describe('S4: the suspect flag', () => {
  it('a corrupt packet is held as a suspect and says so; the packet after it, a glitch, does not', () => {
    const tr = new PodTracker(5, cfg.state);
    const before = run(tr, 100, 0, 40_000, 20_000);
    // Every ordinary sample keeps session 1's shape: no `suspect` key at all.
    expect(before.every((s) => !('suspect' in s))).toBe(true);
    const bad = tr.step(rec(NEXT.t, 12_345, 54_321));
    expect(bad).toMatchObject({ suspect: true, restart: false, held: false, gap: 0 });
    const after = tr.step(rec(NEXT.t + 31.25, NEXT.count + 1, NEXT.ms + 31));
    expect('suspect' in after).toBe(false);
    expect(after).toMatchObject({ restart: false, held: false });
    expect(tr.glitches).toBe(1);
    expect(tr.restarts).toBe(0);
  });

  it('a restart seen late: the first packet after the boot is the suspect, the one that confirms it is not', () => {
    const tr = new PodTracker(5, cfg.state);
    run(tr, 100, 0, 40_000, 20_000);
    expect(tr.step(rec(9000, 150, 4800))).toMatchObject({ suspect: true, restart: false });
    const confirm = tr.step(rec(9031, 151, 4831));
    expect(confirm).toMatchObject({ restart: true });
    expect('suspect' in confirm).toBe(false);
    expect(tr.restarts).toBe(1);
  });

  it('two corrupt packets in a row are each a suspect, and neither is taken for a restart', () => {
    const tr = new PodTracker(5, cfg.state);
    run(tr, 100, 0, 40_000, 20_000);
    expect(tr.step(rec(NEXT.t, 12_345, 54_321)).suspect).toBe(true);
    expect(tr.step(rec(NEXT.t + 31.25, 33_333, 11_111)).suspect).toBe(true);
    const back = tr.step(rec(NEXT.t + 62.5, NEXT.count + 2, NEXT.ms + 63));
    expect(back.restart).toBe(false);
    expect('suspect' in back).toBe(false);
    expect(tr.restarts).toBe(0);
  });
});

describe('S4: an all-zero quaternion is not near identity', () => {
  it('an all-zero packet with jumped counters is a suspect, not an instant restart (then a glitch)', () => {
    const tr = new PodTracker(5, cfg.state);
    run(tr, 100, 0, 40_000, 20_000);
    // Session 1 read the angle of (0, 0, 0, 0) as 0, "near identity": this packet was a restart.
    expect(tr.step(rec(NEXT.t, 12_345, 54_321, ZERO))).toMatchObject({ suspect: true, restart: false });
    expect(tr.step(rec(NEXT.t + 31.25, NEXT.count + 1, NEXT.ms + 31))).toMatchObject({ restart: false });
    expect(tr.restarts).toBe(0);
    expect(tr.glitches).toBe(1);
  });

  it('an all-zero packet at a real restart: the restart is flagged on the next, valid packet', () => {
    const tr = new PodTracker(5, cfg.state);
    run(tr, 100, 0, 40_000, 20_000);
    // The pod rebooted (counters from 0) but its first packet came out all zero.
    expect(tr.step(rec(6000, 0, 150, ZERO))).toMatchObject({ suspect: true, restart: false });
    expect(tr.step(rec(6031, 1, 181, ID))).toMatchObject({ restart: true });
    expect(tr.restarts).toBe(1);
  });

  it('isNearIdentity: false below a norm of 1e−6 and for non-finite input; the scale does not matter above it', () => {
    expect(isNearIdentity(ZERO, RC.identityDeg)).toBe(false);
    expect(isNearIdentity({ x: 0, y: 0, z: 0, w: 5e-7 }, RC.identityDeg)).toBe(false);
    expect(isNearIdentity({ x: Number.NaN, y: 0, z: 0, w: 1 }, RC.identityDeg)).toBe(false);
    expect(isNearIdentity({ x: 0, y: 0, z: 0, w: Number.POSITIVE_INFINITY }, RC.identityDeg)).toBe(false);
    // The smallest non-zero value a 16-bit component decodes to is 1/32767: a valid, if coarse, identity.
    expect(isNearIdentity({ x: 0, y: 0, z: 0, w: 1 / 32767 }, RC.identityDeg)).toBe(true);
    expect(isNearIdentity(ID, RC.identityDeg)).toBe(true);
    const q29 = fromAxisAngle(AXIS_X, 29 * DEG);
    expect(isNearIdentity(q29, 30)).toBe(true);
    expect(isNearIdentity(neg(q29), 30)).toBe(true); // q and −q are the same rotation
    expect(isNearIdentity({ x: 2 * q29.x, y: 0, z: 0, w: 2 * q29.w }, 30)).toBe(true);
    expect(isNearIdentity(fromAxisAngle(AXIS_X, 31 * DEG), 30)).toBe(false);
  });
});

describe('S4: the one-sided ms window (D-25)', () => {
  /** evidence() for a packet one count on, Δt after the anchor, with `ms` moved by dMs. */
  const ev = (dtMs: number, dMs: number) => {
    const cur = { count: 8, ms: 10_000 + dMs, tNs: BigInt(dtMs * 1e6) };
    return evidence({ count: 7, ms: 10_000, tNs: 0n }, { ms: 10_000, tNs: 0n }, cur, RC);
  };

  it('`ms` ahead of the arrival clock by more than tol is a jump; by tol is not', () => {
    const tol = RC.msTolMs + RC.msTolFraction * 1000; // 252 ms with the defaults: an integer, so the edge is exact
    expect(Number.isInteger(tol)).toBe(true);
    expect(ev(1000, 1000 + tol)).toMatchObject({ msMismatch: false, countJump: false });
    expect(ev(1000, 1000 + tol + 1)).toMatchObject({ msMismatch: true, countJump: false });
  });

  it('`ms` behind the arrival clock (a late delivery) by up to tol + maxDelayMs is not a jump; by more it is', () => {
    const lowest = 3000 - (RC.msTolMs + RC.msTolFraction * 3000) - RC.maxDelayMs; // 744 ms: 2256 ms late
    expect(Number.isInteger(lowest) && lowest > 0).toBe(true);
    expect(ev(3000, lowest).msMismatch).toBe(false);
    expect(ev(3000, lowest - 1).msMismatch).toBe(true);
    // Session 1 compared |dev| with tol: 400 ms late was a jump. Now it is a late delivery.
    expect(ev(431, 31).msMismatch).toBe(false);
  });

  it('a 400 ms late burst, by hand, is not a restart: no suspect, no glitch, the held frames as they were', () => {
    const tr = new PodTracker(5, cfg.state);
    const out: PodSample[] = [];
    let late = 0;
    for (let i = 0; i < 60; i++) {
      // Every fifth packet repeats the previous sample (a held frame).
      const sentMs = i * 31.25;
      const held = i % 5 === 4;
      const ms = 20_000 + Math.floor((held ? i - 1 : i) * 31.25);
      let arrivalMs = sentMs + 2;
      if (arrivalMs > 500 && arrivalMs <= 900) {
        arrivalMs = 900; // the host stalled from 500 ms to 900 ms
        late++;
      }
      out.push(tr.step(rec(arrivalMs, 40_000 + i, ms)));
    }
    expect(late).toBe(13);
    expect(out.some((s) => s.restart || s.suspect)).toBe(false);
    expect(out.map((s) => s.held)).toEqual(out.map((_, i) => i % 5 === 4));
    expect(tr.restarts + tr.glitches).toBe(0);
  });
});

describe('S4: late bursts on simulated streams', () => {
  it.each([0.4, 1.5])('a %s s host stall changes no flag: no restart, no suspect, the same held frames and gaps', (stallS) => {
    // Gentle 30° swings (so a pod is often near identity, where a jump would be an instant restart), 3 % loss.
    const swing = (id: number) => ({ kind: 'swing', axis: [1, 0, 0], amplitudeDeg: 30, periodS: 3 + 0.3 * id });
    const c = simConfig({ seed: 2, pods: [0, 4, 5, 9, 13].map((id) => ({ id, motion: swing(id) })), lossPercent: 3 });
    const { chunks } = simulate(c, 8);
    const calm = track(c, chunks);
    const late = track(c, stallHost(chunks, 4, stallS));
    expect(late.length).toBe(calm.length);
    const delayed = late.filter((s, i) => s.rec.tArrivalNs !== calm[i].rec.tArrivalNs).length;
    expect(delayed).toBeGreaterThan(stallS * 32 * 5 * 0.8);
    const flags = (s: PodSample) => [s.rec.id, s.rec.count, s.held, s.gap, s.restart, s.suspect];
    expect(late.map(flags)).toEqual(calm.map(flags));
    expect(late.some((s) => s.restart || s.suspect)).toBe(false);
  });

  it('a host stall whose burst ends inside a held run changes no flag (its last fresh packet is the late anchor)', () => {
    // LeftHand turns at 40°/s from a 60° tilt (never near identity: a jump would be a suspect, then a restart). Its
    // sensor stalls from 3.0 s to 3.6 s; the host stalls from 2.85 s to 3.35 s. The last fresh packet before the held
    // run, sent just before 3.0 s, is handed over about 350 ms late; the next fresh one, after 3.6 s, arrives on time.
    // Measured from that packet's arrival, its `ms` ran 350 ms ahead: a suspect at 3.628 s, then a restart (review).
    const turn = { kind: 'turn', axis: [1, 0, 0], rateDegPerS: 40 };
    const pod = { id: 5, motion: turn, orientation: [0.5, 0, 0, Math.sqrt(0.75)] };
    const c = simConfig({ seed: 6, pods: [pod], stalls: [{ id: 5, atS: 3, durationS: 0.6 }] });
    const { chunks } = simulate(c, 6);
    const calm = track(c, chunks);
    const late = track(c, stallHost(chunks, 2.85, 0.5));
    const flags = (s: PodSample) => [s.rec.count, s.held, s.gap, s.restart, s.suspect];
    expect(late.map(flags)).toEqual(calm.map(flags));
    expect(late.some((s) => s.restart || s.suspect)).toBe(false);
    // The burst did hand the anchor of the held run over late: the packet that first carried the repeated sample.
    const runStart = late.findIndex((s, i) => i > 0 && s.held && late[i + 1]?.held && late[i + 2]?.held);
    const anchor = late.findIndex((s) => s.rec.ms === late[runStart].rec.ms && !s.held);
    const anchorLate = Number(late[anchor].rec.tArrivalNs - calm[anchor].rec.tArrivalNs) / 1e6;
    expect(anchorLate).toBeGreaterThan(RC.msTolMs);
    // And the next fresh packet after the held run arrived on time.
    const after = late.findIndex((s, i) => i > runStart && !s.held);
    expect(late[after].rec.tArrivalNs).toBe(calm[after].rec.tArrivalNs);
  });
});

describe('S4: the anchor is measured from its arrival basis, not its arrival (D-25)', () => {
  const at = (ms: number): bigint => BigInt(Math.round(ms * 1e6));

  it('follow: the basis is the earlier of the arrival and the latest on-time arrival the pod clock allows', () => {
    const a = { ms: 10_000, tNs: 0n };
    // 31 ms on the pod clock: the latest on-time arrival is 31 ms + 0.2 % of 31 ms (msTolFraction) = 31.062 ms.
    expect(RC.msTolFraction).toBe(0.002);
    // Arriving by then (on time, or early): the basis is the arrival.
    expect(follow(a, { ms: 10_031, tNs: at(31) }, RC)).toEqual({ ms: 10_031, tNs: at(31) });
    expect(follow(a, { ms: 10_031, tNs: at(29.5) }, RC)).toEqual({ ms: 10_031, tNs: at(29.5) });
    // Later (0.19 ms of jitter, or 400 ms in a burst after a host stall): the basis stays where the pod clock puts it.
    expect(follow(a, { ms: 10_031, tNs: at(31.25) }, RC)).toEqual({ ms: 10_031, tNs: 31_062_000n });
    expect(follow(a, { ms: 10_031, tNs: at(431) }, RC)).toEqual({ ms: 10_031, tNs: 31_062_000n });
    // Across a wrap, and backwards (an older `ms`, which S4 accepts as a late packet): on the same line.
    expect(follow({ ms: 65_530, tNs: 0n }, { ms: 20, tNs: at(500) }, RC)).toEqual({ ms: 20, tNs: 26_052_000n });
    expect(follow(a, { ms: 9_500, tNs: at(31) }, RC)).toEqual({ ms: 9_500, tNs: at(-499) });
  });

  it('follow: a jump, or a silence so long that several wraps fit, starts afresh at the packet’s own arrival', () => {
    const a = { ms: 10_000, tNs: 0n };
    // 300 ms ahead of the arrival clock after 31 ms: no wrap count fits.
    expect(follow(a, { ms: 10_331, tNs: at(31) }, RC)).toEqual({ ms: 10_331, tNs: at(31) });
    // After 5 hours the window, 2·(250 + 0.002·Δt) + 2000 ms wide, is wider than a wrap: `ms` says nothing.
    const fiveHours = 5 * 3_600_000;
    expect(2 * (RC.msTolMs + RC.msTolFraction * fiveHours) + RC.maxDelayMs).toBeGreaterThan(65_536);
    expect(follow(a, { ms: 10_000 + 1234, tNs: at(fiveHours) }, RC)).toEqual({ ms: 11_234, tNs: at(fiveHours) });
  });

  it('the evidence: measured from the late anchor’s arrival, the on-time packet would be a jump', () => {
    // An anchor sent at 0 ms (ms 20 000) but handed over at 391 ms; the next fresh sample, decoded 532 ms later,
    // arrives on time at 534 ms. From the arrival, ms ran 532 − 143 = 389 ms ahead (> tol = 250.3 ms): a jump.
    const prev = { count: 116, ms: 20_000, tNs: at(391) };
    const cur = { count: 117, ms: 20_532, tNs: at(534) };
    expect(evidence(prev, { ms: 20_000, tNs: at(391) }, cur, RC).msMismatch).toBe(true);
    // From its basis (it carried on from an anchor on time at −29 ms, 29 ms of pod clock before), 0.058 ms: the
    // on-time packet is 532 − 533.94 = 1.94 ms behind the arrival clock.
    const basis = follow({ ms: 19_971, tNs: at(-29) }, prev, RC);
    expect(basis.tNs).toBe(at(0.058));
    expect(evidence(prev, basis, cur, RC).msMismatch).toBe(false);
  });

  it('a late burst that ends inside a held run, by hand: no suspect and no restart', () => {
    // Packets every 31.25 ms; ms = 20 000 + floor(sent − 3). The sensor stalls over [1000, 1500) ms (held frames);
    // the host stalls over (960, 1360] ms and hands those packets over at 1360 ms. The last fresh packet before the
    // held run (sent at 968.75 ms) arrives 391 ms late; the next fresh one (sent at 1500 ms) on time. From the late
    // arrival, its `ms` is 390 ms ahead (> tol): the rule without a basis took it for a suspect, then a restart.
    const tr = new PodTracker(5, cfg.state);
    const out: PodSample[] = [];
    let lastMs = 0;
    let late = 0;
    for (let i = 0; i < 80; i++) {
      const sentMs = i * 31.25;
      const ms = sentMs >= 1000 && sentMs < 1500 ? lastMs : 20_000 + Math.floor(sentMs - 3);
      lastMs = ms;
      let arrivalMs = sentMs + 2;
      if (arrivalMs > 960 && arrivalMs <= 1360) {
        arrivalMs = 1360;
        late++;
      }
      out.push(tr.step(rec(arrivalMs, 100 + i, ms, fromAxisAngle(AXIS_X, 60 * DEG))));
    }
    expect(late).toBe(13);
    expect(out.filter((s) => s.held).length).toBe(16); // sent at 1000 to 1468.75 ms
    expect(out.some((s) => s.restart || s.suspect)).toBe(false);
    expect(tr.restarts + tr.glitches).toBe(0);
  });
});

describe('S4: a corrupt packet with `count` in sequence is not taken for a restart (D-11, D-25)', () => {
  /** 100 packets, then packet 100 with `ms` and `count` changed by `bad`, then 20 more. */
  function corrupt(bad: (count: number, ms: number) => [number, number]): { tr: PodTracker; out: PodSample[] } {
    const tr = new PodTracker(5, cfg.state);
    const out: PodSample[] = [];
    for (let i = 0; i < 121; i++) {
      let count = 40_000 + i;
      let ms = 20_000 + Math.round(i * 31.25);
      if (i === 100) [count, ms] = bad(count, ms);
      out.push(tr.step(rec(i * 31.25, count, ms)));
    }
    return { tr, out };
  }

  it.each([512, 1024, 2048])('`ms` %s ms behind (a cleared bit of ms): taken for a late packet; no suspect, no restart', (lag) => {
    // The one-sided window accepts it (it lags by less than tol + maxDelayMs). It becomes the anchor, at the basis
    // its `ms` implies, so the next packet agrees again. Without the basis it was a suspect, then a restart (review).
    const { tr, out } = corrupt((count, ms) => [count, ms - lag]);
    expect(out.some((s) => s.restart || s.suspect)).toBe(false);
    expect(tr.restarts + tr.glitches).toBe(0);
  });

  it.each([256, 512, 1024, 2048])('`ms` %s ms ahead (a set bit of ms): a suspect, then a glitch, not a restart', (lead) => {
    // The packet after it lags the suspect by `lead`, which the one-sided window would accept as a late delivery; it
    // also carries on from before the suspect, which proves the suspect a glitch, and that is asked first.
    const { tr, out } = corrupt((count, ms) => [count, ms + lead]);
    expect(out[100]).toMatchObject({ suspect: true, restart: false });
    expect(out.slice(101).some((s) => s.restart || s.suspect)).toBe(false);
    expect(tr.restarts).toBe(0);
    expect(tr.glitches).toBe(1);
  });

  it.each([2, 4, 8])('`count` %s behind (a cleared low bit of count): a glitch, not a restart', (k) => {
    // Going back by k is a jump; the next packet is k + 1 on from the suspect, within the count limit, so it carries
    // on from the suspect as well as from before it. Session 1 asked the suspect first and found a restart.
    const { tr, out } = corrupt((count, ms) => [count - k, ms]);
    expect(out[100]).toMatchObject({ suspect: true, restart: false });
    expect(tr.restarts).toBe(0);
    expect(tr.glitches).toBe(1);
  });
});
