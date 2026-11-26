/**
 * S1: the simulator (brief §3.9). It produces the exact byte stream of §2.2 with the encoder the tests pin.
 *
 * Picture each pod as two metronomes. One ticks about 55 times a second: the sensor decodes a sample. The other
 * ticks about 32 times a second: the radio sends whatever sample is newest. When the radio ticks twice before the
 * sensor has decoded anything new, the second packet is a held frame.
 *
 * The simulator keeps its own clock. The same seed and configuration give the same chunks, with the same stamps.
 * It also keeps the truth (what it planted), so that tests can check what the later stages recover.
 */
import { readFileSync } from 'node:fs';
import type { SimMotion, SimPodConfig, SimulatorConfig } from '../core/config.js';
import {
  AXIS_Y,
  AXIS_Z,
  DEG,
  IDENTITY,
  conj,
  exp,
  fromAxisAngle,
  mul,
  neg,
  normalize,
  pow,
  slerp,
  swingTwist,
} from '../core/quat.js';
import { type Rng, makeRng, subSeed } from '../core/rng.js';
import type { Chunk, Quat, Source, Vec3 } from '../core/types.js';
import { MAX_POD_ID, PHONE_BONE, POD_NAMES } from '../protocol/constants.js';
import { concatBytes, encodeJsonLine, encodePod, encodeStatus } from '../protocol/encode.js';
import { Deferred, EMPTY } from './source.js';

/** What the simulator planted for one pod. */
export interface PodTruth {
  id: number;
  name: string;
  transmitted: number;
  delivered: number;
  /** Packets lost between two delivered packets of one boot. This is what `count` gaps can show. */
  lostBetweenDelivered: number;
  /** Delivered packets that carry the same sensor sample as the delivered packet before them. */
  heldDelivered: number;
  /** When each restart brought the pod back (simulation milliseconds). */
  bootsMs: number[];
  /** The arrival time of the first packet after each of those boots. */
  firstArrivalAfterBootMs: number[];
}

interface Delivery {
  tMs: number;
  seq: number;
  bytes: Uint8Array;
}

interface CsvMotion {
  t: number[];
  q: Quat[];
  loop: boolean;
}

function loadCsvMotion(path: string, loop: boolean): CsvMotion {
  const t: number[] = [];
  const q: Quat[] = [];
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const cells = line.split(',').map((c) => Number(c));
    if (cells.length < 5 || cells.some((c) => !Number.isFinite(c))) continue; // header, blank or bad line
    t.push(cells[0]);
    q.push(normalize({ x: cells[1], y: cells[2], z: cells[3], w: cells[4] }));
  }
  if (t.length === 0) throw new Error(`simulator: no rows of t_s,x,y,z,w in ${path}`);
  return { t, q, loop };
}

/** The rotation of a motion at time tS (seconds), relative to the pod's rest orientation. */
export function motionAt(m: SimMotion | undefined, tS: number, csv?: CsvMotion): Quat {
  if (!m || m.kind === 'still') return IDENTITY;
  if (m.kind === 'swing') {
    const phase = (m.phaseDeg ?? 0) * DEG;
    const angle = m.amplitudeDeg * DEG * Math.sin((2 * Math.PI * tS) / m.periodS + phase);
    return fromAxisAngle(m.axis, angle);
  }
  if (m.kind === 'turn') return fromAxisAngle(m.axis, m.rateDegPerS * DEG * tS);
  if (!csv) throw new Error('simulator: csv motion not loaded');
  const { t, q } = csv;
  let ts = tS;
  if (csv.loop && t.length > 1) {
    const span = t[t.length - 1] - t[0];
    ts = t[0] + ((((tS - t[0]) % span) + span) % span);
  }
  if (ts <= t[0]) return q[0];
  if (ts >= t[t.length - 1]) return q[q.length - 1];
  let lo = 0;
  let hi = t.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= ts) lo = mid;
    else hi = mid;
  }
  return slerp(q[lo], q[hi], (ts - t[lo]) / (t[hi] - t[lo]));
}

/** The default suit: ids 0–14, each swinging gently about a different axis at a different pace. */
export function defaultPods(): SimPodConfig[] {
  const axes: Vec3[] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  return Array.from({ length: 15 }, (_, id) => ({
    id,
    motion: { kind: 'swing' as const, axis: axes[id % 3], amplitudeDeg: 30, periodS: 3 + 0.3 * id },
  }));
}

class PodSim {
  readonly truth: PodTruth;
  private readonly rng: Rng;
  private readonly rest: Quat;
  private readonly csv?: CsvMotion;
  private readonly sensorMs: number;
  private readonly txMs: number;
  private readonly dropout: number;
  private readonly loss: number;
  private readonly noiseSigma: number;
  private readonly drift: number;
  private readonly restarts: { atMs: number; offlineMs: number }[];
  private restartIndex = 0;

  private online = true;
  private bootMs = 0;
  /** Added to the time since boot to give the pod's own clock. No two pods share an epoch. */
  private clockOffsetMs: number;
  private nextSensorMs: number;
  private nextTxMs: number;
  private lastSensorMs = 0;
  private txCount: number;
  private decoded = 0;
  private sample: { q: Quat; ms: number; index: number } | null = null;
  private deliveredSinceBoot = false;
  private lastDeliveredIndex = -1;
  private pendingLost = 0;
  private awaitingFirstArrival = false;

  // The chip's error after a restart: estimate = drift ⊗ swing(t) ⊗ twist ⊗ truth.
  private errTwist: Quat = IDENTITY;
  private errSwing0: Quat = IDENTITY;
  private errSinceMs = Number.NEGATIVE_INFINITY;
  private driftRad = 0;

  constructor(
    private readonly cfg: SimulatorConfig,
    private readonly pod: SimPodConfig,
    private readonly nextSeq: () => number,
  ) {
    if (!Number.isInteger(pod.id) || pod.id < 0 || pod.id > MAX_POD_ID) {
      throw new Error(`simulator: pod id ${pod.id} is not 0..16`);
    }
    this.rng = makeRng(subSeed(cfg.seed, pod.id));
    this.truth = {
      id: pod.id,
      name: POD_NAMES[pod.id],
      transmitted: 0,
      delivered: 0,
      lostBetweenDelivered: 0,
      heldDelivered: 0,
      bootsMs: [],
      firstArrivalAfterBootMs: [],
    };
    const o = pod.orientation;
    this.rest = o ? normalize({ x: o[0], y: o[1], z: o[2], w: o[3] }) : IDENTITY;
    if (pod.motion?.kind === 'csv') this.csv = loadCsvMotion(pod.motion.path, pod.motion.loop ?? false);
    this.sensorMs = 1000 / cfg.sensorHz;
    this.txMs = 1000 / cfg.txHz;
    this.dropout = pod.sensorDropout ?? cfg.sensorDropout;
    this.loss = (pod.lossPercent ?? cfg.lossPercent) / 100;
    this.noiseSigma = ((pod.noiseDegRms ?? cfg.noiseDegRms) * DEG) / Math.sqrt(3);
    this.drift = pod.driftDegPerMin ?? cfg.driftDegPerMin;
    this.restarts = cfg.restarts
      .filter((r) => r.id === pod.id)
      .map((r) => ({ atMs: r.atS * 1000, offlineMs: (r.offlineS ?? cfg.restartOfflineS) * 1000 }))
      .sort((a, b) => a.atMs - b.atMs);
    // The pod has been running for a while when the simulation starts.
    this.clockOffsetMs = Math.floor(this.rng.next() * 600_000);
    this.txCount = Math.floor(this.rng.next() * 65536);
    this.nextSensorMs = this.rng.next() * this.sensorMs;
    this.nextTxMs = this.rng.next() * this.txMs;
  }

  /** The pod's true orientation at simulation time tMs: sensor axes → world axes, in the pod frame. */
  truthAt(tMs: number): Quat {
    return mul(this.rest, motionAt(this.pod.motion, tMs / 1000, this.csv));
  }

  /** What the chip reports at tMs, before noise: the truth, seen through its heading and tilt error. */
  private estimateAt(tMs: number): Quat {
    let q = this.truthAt(tMs);
    if (this.errSinceMs > Number.NEGATIVE_INFINITY) {
      // After a restart the tilt error decays to zero with the time constant of §2.8. The heading error stays.
      const k = Math.exp(-(tMs - this.errSinceMs) / (this.cfg.restartTauS * 1000));
      const swing = k > 1e-12 ? pow(this.errSwing0, k) : IDENTITY;
      q = mul(mul(swing, this.errTwist), q);
    }
    if (this.driftRad !== 0) q = mul(fromAxisAngle(AXIS_Z, this.driftRad), q);
    return q;
  }

  advance(toMs: number, out: Delivery[]): void {
    for (;;) {
      const r = this.restarts[this.restartIndex];
      const tNext = this.online ? Math.min(this.nextSensorMs, this.nextTxMs) : this.bootMs;
      if (this.online && r && r.atMs <= tNext && r.atMs <= toMs) {
        this.online = false;
        this.bootMs = r.atMs + r.offlineMs;
        this.restartIndex++;
        continue;
      }
      if (tNext > toMs) return;
      if (!this.online) this.boot(this.bootMs);
      else if (this.nextSensorMs <= this.nextTxMs) this.sense(this.nextSensorMs);
      else this.transmit(this.nextTxMs, out);
    }
  }

  /** A restart (§2.8): the orientation jumps to identity, the heading is re-zeroed, the counters start again. */
  private boot(tMs: number): void {
    this.online = true;
    this.clockOffsetMs = 0;
    this.txCount = 0;
    this.sample = null;
    this.deliveredSinceBoot = false;
    this.lastDeliveredIndex = -1;
    this.pendingLost = 0;
    this.awaitingFirstArrival = true;
    this.truth.bootsMs.push(tMs);
    // The chip starts from identity while the pod really is at truth(t): its error is truth⁻¹.
    const err = swingTwist(conj(this.truthAt(tMs)), AXIS_Z);
    this.errTwist = err.twist;
    this.errSwing0 = err.swing;
    this.errSinceMs = tMs;
    this.driftRad = 0;
    this.lastSensorMs = tMs;
    this.nextSensorMs = tMs + this.rng.next() * this.sensorMs;
    this.nextTxMs = tMs + this.rng.next() * this.txMs;
  }

  private sense(tMs: number): void {
    const dt = tMs - this.lastSensorMs;
    this.lastSensorMs = tMs;
    this.nextSensorMs += this.sensorMs;
    const warm =
      this.cfg.warmupDriftDegPerMin * Math.exp(-(tMs - this.bootMs) / (this.cfg.warmupTauS * 1000));
    this.driftRad += (((this.drift + warm) * DEG) / 60000) * dt;
    if (this.rng.next() < this.dropout) return; // this sample is never decoded
    let q = this.estimateAt(tMs);
    if (this.noiseSigma > 0) {
      const s = this.noiseSigma;
      q = mul(q, exp([this.rng.gauss() * s, this.rng.gauss() * s, this.rng.gauss() * s]));
    }
    q = normalize(q);
    if (q.w < 0) q = neg(q); // the pod rebuilds w ≥ 0 (§2.6)
    const ms = Math.floor(tMs - this.bootMs + this.clockOffsetMs) & 0xffff;
    this.sample = { q, ms, index: ++this.decoded };
  }

  private transmit(tMs: number, out: Delivery[]): void {
    this.nextTxMs += this.txMs;
    const s = this.sample;
    if (!s) return; // nothing decoded since boot
    const count = this.txCount;
    this.txCount = (this.txCount + 1) & 0xffff;
    this.truth.transmitted++;
    if (this.rng.next() < this.loss) {
      if (this.deliveredSinceBoot) this.pendingLost++;
      return;
    }
    if (this.deliveredSinceBoot && s.index === this.lastDeliveredIndex) this.truth.heldDelivered++;
    this.truth.lostBetweenDelivered += this.pendingLost;
    this.pendingLost = 0;
    this.lastDeliveredIndex = s.index;
    this.deliveredSinceBoot = true;
    this.truth.delivered++;
    const b = this.cfg.battery;
    const battPercent = Math.max(0, Math.min(100, b.startPercent - (b.decayPercentPerHour * tMs) / 3_600_000));
    const arrival = tMs + this.cfg.radioLatencyMs + this.rng.next() * this.cfg.radioJitterMs;
    if (this.awaitingFirstArrival) {
      this.awaitingFirstArrival = false;
      this.truth.firstArrivalAfterBootMs.push(arrival);
    }
    out.push({
      tMs: arrival,
      seq: this.nextSeq(),
      bytes: encodePod({ id: this.pod.id, battPercent, q: s.q, count, ms: s.ms }),
    });
  }
}

/** The simulation itself, with no timers: call `step()` to get the next chunk. */
export class SimulatorCore {
  readonly pods: PodSim[];
  readonly startWallMs: number;
  private tick = 0;
  private seq = 0;
  private pending: Delivery[] = [];
  private carry: Uint8Array = EMPTY;
  private lastChunkMs = 0;
  private readonly chunkRng: Rng;
  private readonly chunkNs: bigint;
  private nextStatusMs = 0;
  private statusPhase = 0;
  private rxThisSecond = 0;
  private nextPhoneMs: number;
  private readonly phoneRng: Rng;

  constructor(
    readonly cfg: SimulatorConfig,
    private readonly heartbeatMs: number,
    wallMs: number = Date.now(),
  ) {
    const nextSeq = (): number => this.seq++;
    this.pods = (cfg.pods ?? defaultPods()).map((p) => new PodSim(cfg, p, nextSeq));
    const ids = this.pods.map((p) => p.truth.id);
    if (new Set(ids).size !== ids.length) throw new Error('simulator: two pods share an id');
    this.startWallMs = cfg.startWallMs ?? wallMs;
    this.chunkRng = makeRng(subSeed(cfg.seed, 1000));
    this.phoneRng = makeRng(subSeed(cfg.seed, 1001));
    this.chunkNs = BigInt(Math.round(cfg.chunkMs * 1e6));
    this.nextPhoneMs = this.phoneRng.next() * (1000 / cfg.phone.hz);
  }

  /** Simulation time in milliseconds: the arrival time of the last chunk boundary. */
  get timeMs(): number {
    return this.tick * this.cfg.chunkMs;
  }

  truth(): PodTruth[] {
    return this.pods.map((p) => ({
      ...p.truth,
      bootsMs: [...p.truth.bootsMs],
      firstArrivalAfterBootMs: [...p.truth.firstArrivalAfterBootMs],
    }));
  }

  private hub(toMs: number): void {
    // Two lines a second, as some hub builds send (§2.2). The format after "I1 "/"I2 " is an assumption.
    while (this.cfg.hubStatus.enabled && this.nextStatusMs <= toMs) {
      const text = this.statusPhase === 0 ? `I1 rx=${this.rxThisSecond}` : 'I2 rssi=-52';
      if (this.statusPhase === 0) this.rxThisSecond = 0;
      this.pending.push({ tMs: this.nextStatusMs, seq: this.seq++, bytes: encodeStatus(text) });
      this.statusPhase ^= 1;
      this.nextStatusMs += 500;
    }
  }

  private phone(toMs: number): void {
    const p = this.cfg.phone;
    const round = (v: number): number => Math.round(v * 10000) / 10000;
    while (p.enabled && this.nextPhoneMs <= toMs) {
      const t = this.nextPhoneMs / 1000;
      // A slow sway about +Y. The phone's frame is already +Y up (§2.7).
      const q = fromAxisAngle(AXIS_Y, 20 * DEG * Math.sin((2 * Math.PI * t) / 8));
      const line: Record<string, unknown> = { bone: PHONE_BONE, x: round(q.x), y: round(q.y), z: round(q.z), w: round(q.w) };
      if (p.position) {
        line.px = round(0.2 * Math.sin((2 * Math.PI * t) / 10));
        line.py = 1.0;
        line.pz = round(0.2 * Math.cos((2 * Math.PI * t) / 10));
      }
      const arrival = this.nextPhoneMs + this.phoneRng.next() * this.cfg.radioJitterMs;
      this.pending.push({ tMs: arrival, seq: this.seq++, bytes: encodeJsonLine(line) });
      this.nextPhoneMs += 1000 / p.hz;
    }
  }

  /** Moves the simulation one chunk interval on. Returns the chunk, or null when there is nothing to hand over. */
  step(): Chunk | null {
    this.tick++;
    const tMs = this.timeMs;
    const before = this.pending.length;
    for (const p of this.pods) p.advance(tMs, this.pending);
    this.rxThisSecond += this.pending.length - before;
    this.hub(tMs);
    this.phone(tMs);

    const ready: Delivery[] = [];
    const later: Delivery[] = [];
    for (const d of this.pending) (d.tMs <= tMs ? ready : later).push(d);
    this.pending = later;
    ready.sort((a, b) => a.tMs - b.tMs || a.seq - b.seq);

    let bytes = concatBytes([this.carry, ...ready.map((d) => d.bytes)]);
    this.carry = EMPTY;
    if (bytes.length >= 2 && this.chunkRng.next() < this.cfg.splitProb) {
      // USB hands bytes over without regard for record boundaries: cut this hand-over at a random byte.
      const cut = 1 + Math.floor(this.chunkRng.next() * (bytes.length - 1));
      this.carry = bytes.subarray(cut);
      bytes = bytes.subarray(0, cut);
    }
    if (bytes.length === 0 && tMs - this.lastChunkMs < this.heartbeatMs) return null;
    this.lastChunkMs = tMs;
    return {
      bytes,
      tArrivalNs: BigInt(this.tick) * this.chunkNs,
      tWallMs: this.startWallMs + Math.round(tMs),
    };
  }
}

export interface SimulatorOptions {
  heartbeatMs: number;
  /** true: chunks arrive in real time. false: as fast as possible (needs `durationS`). */
  realtime: boolean;
  /** Stop after this much simulated time. */
  durationS?: number;
  /** In fast mode, let other work run after this many chunks. Default 64. */
  yieldEvery?: number;
}

export class SimulatorSource implements Source {
  readonly core: SimulatorCore;
  private readonly finished = new Deferred();
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    cfg: SimulatorConfig,
    private readonly opts: SimulatorOptions,
  ) {
    if (!opts.realtime && opts.durationS === undefined) {
      throw new Error('simulator: fast mode needs a duration');
    }
    this.core = new SimulatorCore(cfg, opts.heartbeatMs);
  }

  get done(): Promise<void> {
    return this.finished.promise;
  }

  describe(): string {
    return `simulator seed=${this.core.cfg.seed} pods=${this.core.pods.length}`;
  }

  private get endMs(): number {
    return this.opts.durationS === undefined ? Number.POSITIVE_INFINITY : this.opts.durationS * 1000;
  }

  async start(onChunk: (c: Chunk) => void): Promise<void> {
    if (this.opts.realtime) {
      const t0 = performance.now();
      const chunkMs = this.core.cfg.chunkMs;
      this.timer = setInterval(
        () => {
          const elapsed = performance.now() - t0;
          while (!this.stopped && this.core.timeMs + chunkMs <= elapsed) {
            const c = this.core.step();
            if (c) onChunk(c);
            if (this.core.timeMs >= this.endMs) {
              void this.stop();
              return;
            }
          }
        },
        Math.max(1, Math.round(chunkMs)),
      );
      return;
    }
    void this.runFast(onChunk);
  }

  private async runFast(onChunk: (c: Chunk) => void): Promise<void> {
    const every = this.opts.yieldEvery ?? 64;
    let n = 0;
    try {
      while (!this.stopped && this.core.timeMs < this.endMs) {
        const c = this.core.step();
        if (!c) continue;
        onChunk(c);
        if (++n % every === 0) await new Promise<void>((r) => setImmediate(r));
      }
      this.stopped = true;
      this.finished.resolve();
    } catch (e) {
      this.stopped = true;
      this.finished.reject(e);
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (!this.finished.settled) this.finished.resolve();
  }
}
