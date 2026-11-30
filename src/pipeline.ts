/**
 * The pipeline: it wires the stages together, and nothing else (brief §1.1).
 *
 *   S1 source ─chunk─► S2 recorder ─► S3 parser ─► S4 pod state ─► S5 orientation ─► S6 channels ─► S7 outputs
 *
 * Every chunk passes through the same stages in the same order. No stage reads a clock: "now" is the arrival
 * time of the chunk in hand. So a replay of a recorded session publishes exactly what the live run published,
 * byte for byte (rule 0.7), and `digest()` is the proof.
 */
import { createHash } from 'node:crypto';
import { ChannelBank } from './channels/channel.js';
import { Control } from './control/commands.js';
import { HubCommands } from './control/hub_commands.js';
import type { Config } from './core/config.js';
import type { ChannelOut, Chunk, ControlArg, ControlReply, Health, Oriented, OutMsg, SampleTiming, Sink, Source } from './core/types.js';
import { phoneRow, podRow, statusRow } from './log/frames_csv.js';
import type { Recorder } from './log/recorder.js';
import { Calibration } from './orient/calibration.js';
import { FrameMapper } from './orient/frames.js';
import { encodeOsc } from './outputs/osc.js';
import { Parser } from './protocol/parser.js';
import { PodState } from './state/health.js';

export interface PipelineOptions {
  config: Config;
  source: Source;
  recorder?: Recorder;
  sinks?: Sink[];
  /** Measure the processing time of every record (for `npm run perf`). */
  measure?: boolean;
}

/** Session 1's control answers, kept until the M3 parser and handler take over (TODO(M3), docs/STEP2_INTERFACES.md §6). */
const LATER: { pattern: RegExp; text: string }[] = [
  { pattern: /^\/mesquite\/channel\/create$/, text: 'not implemented yet: M3' },
  { pattern: /^\/mesquite\/channel\/[^/]+\/[a-z-]+$/, text: 'not implemented yet: M3' },
  { pattern: /^\/mesquite\/channel\/list$/, text: 'not implemented yet: M3' },
  { pattern: /^\/mesquite\/pod\/[^/]+\/zero$/, text: 'not implemented yet: M3' },
  { pattern: /^\/mesquite\/zero$/, text: 'not implemented yet: M3' },
  { pattern: /^\/mesquite\/register$/, text: 'not implemented yet: M3' },
  { pattern: /^\/mesquite\/hub\/reboot$/, text: 'not implemented yet: M5 (human action only, with a confirmation)' },
];

export class Pipeline {
  readonly parser: Parser;
  readonly state: PodState;
  readonly mapper: FrameMapper;
  readonly calibration: Calibration;
  readonly channels: ChannelBank;
  readonly hub: HubCommands;
  readonly control: Control;

  chunks = 0;
  bytes = 0;
  published = 0;
  /** Per-record processing times in nanoseconds, when `measure` is on. */
  readonly timesNs: number[] = [];

  private readonly hash = createHash('sha256');
  private readonly sinks: Sink[];
  private readonly publishNs: bigint;
  private lastTick: bigint | null = null;
  private lastChunkNs: bigint | null = null;
  private readonly lenBuf = Buffer.alloc(12);

  constructor(private readonly opts: PipelineOptions) {
    const c = opts.config;
    this.parser = new Parser(c.parser);
    this.state = new PodState(c.state);
    this.mapper = new FrameMapper(c.orient);
    this.calibration = new Calibration(c.calibration);
    this.channels = new ChannelBank(c, this.calibration);
    this.hub = new HubCommands(opts.source, () => this.hubFramed());
    this.control = new Control(this.hub, this.calibration, this.channels, c);
    this.sinks = opts.sinks ?? [];
    this.publishNs = BigInt(Math.round(c.state.publishMs * 1e6));
  }

  async start(): Promise<void> {
    await this.opts.source.start(this.handleChunk);
  }

  /**
   * A control message from OSC or the WebSocket (docs/STEP2_INTERFACES.md §6). hub.ping is answered at once.
   * TODO(M3): parse, queue, apply at the next chunk, log to control.csv, answer when applied.
   */
  async submit(addr: string, _args: readonly ControlArg[], origin: 'osc' | 'ws'): Promise<ControlReply> {
    if (addr === '/mesquite/hub/ping') return this.control.ping(origin);
    for (const l of LATER) if (l.pattern.test(addr)) return { command: addr, ok: false, message: l.text };
    return { command: addr, ok: false, message: 'unknown command' };
  }

  /**
   * The attached hub is confirmed to take framed commands (D-30, assumption): within the last state.lostMs a binary
   * pod record or a hub status record arrived, and no legacy JSON pod line did. Read-only otherwise.
   */
  hubFramed(): boolean {
    const h = this.health();
    if (!h) return false;
    const window = BigInt(Math.round(this.opts.config.state.lostMs * 1e6));
    const recent = (t: bigint | null): boolean => t !== null && h.tNs - t <= window;
    if (h.pods.some((p) => p.legacy && recent(p.lastArrivalNs))) return false;
    return h.pods.some((p) => !p.legacy && recent(p.lastArrivalNs)) || recent(h.hub.lastArrivalNs);
  }

  /** S7: publishes one channel output at the address its kind names. */
  private emitChannel(out: ChannelOut): void {
    if (out.kind === 'pod') {
      this.emit(`/mesquite/pod/${out.channel}/quat`, 'ffff', [out.q.x, out.q.y, out.q.z, out.q.w], out.tArrivalNs);
      return;
    }
    this.emit(`/mesquite/channel/${out.channel}/quat`, 'ffff', [out.q.x, out.q.y, out.q.z, out.q.w], out.tArrivalNs);
    if (out.value !== undefined) this.emit(`/mesquite/channel/${out.channel}/value`, 'f', [out.value], out.tArrivalNs);
  }

  /** The arrival time of the newest chunk: the pipeline's "now". */
  get nowNs(): bigint | null {
    return this.lastChunkNs;
  }

  health(): Health | null {
    return this.lastChunkNs === null ? null : this.state.health(this.lastChunkNs);
  }

  /** SHA-256 over everything published so far: each OSC packet with its length and arrival time. */
  digest(): string {
    return this.hash.copy().digest('hex');
  }

  /** S7: one data message to every sink. */
  private emit(addr: string, types: string, args: (number | string)[], tArrivalNs: bigint): void {
    const msg: OutMsg = { addr, types, args, tArrivalNs };
    const osc = encodeOsc(addr, types, args);
    this.lenBuf.writeUInt32BE(osc.length, 0);
    this.lenBuf.writeBigUInt64BE(tArrivalNs, 4);
    this.hash.update(this.lenBuf);
    this.hash.update(osc);
    this.published++;
    for (const s of this.sinks) s.publish(msg, osc);
  }

  /** A reply to a control command. It goes to the sinks but is not part of the reproducible data stream. */
  reply(command: string, ok: boolean, message: string): void {
    if (this.lastChunkNs === null) return;
    const msg: OutMsg = {
      addr: '/mesquite/control/reply',
      types: 'sss',
      args: [command, ok ? 'ok' : 'error', message.replace(/[^\x20-\x7e]/g, '?')],
      tArrivalNs: this.lastChunkNs,
    };
    const osc = encodeOsc(msg.addr, msg.types, msg.args);
    for (const s of this.sinks) s.publish(msg, osc);
  }

  readonly handleChunk = (chunk: Chunk): void => {
    const t0 = this.opts.measure ? process.hrtime.bigint() : 0n;
    const rec = this.opts.recorder;
    const t = chunk.tArrivalNs;
    this.chunks++;
    this.bytes += chunk.bytes.length;
    this.lastChunkNs = t;

    // S2: to disk first, before anything can change it.
    rec?.writeChunk(chunk);
    for (const s of this.sinks) s.raw?.(chunk);

    // S3: cut the stream into records.
    const recs = this.parser.feed(chunk);

    let rows = '';
    for (const r of recs) {
      if (r.kind === 'pod') {
        // S4: what the bridge knows about this packet.
        const sample = this.state.step(r);
        if (rec) rows += podRow(sample, chunk.tWallMs);
        this.emit(`/mesquite/pod/${r.name}/raw`, 'ffff', [r.q.x, r.q.y, r.q.z, r.q.w], t);
        if (sample.restart) this.emit(`/mesquite/pod/${r.name}/restart`, '', [], t);
        // S5: to the app frame.
        const m = this.mapper.toApp(sample);
        if (m) {
          // TODO(M3): S4b SampleClock.step(sample) and S5 Calibration.orient(m, timing, sample.restart) replace these two.
          const timing: SampleTiming = { epoch: 0, fresh: !sample.held, tSampleS: 0, dtS: null, dtSource: 'none' };
          const o: Oriented = {
            ...m,
            qReg: m.qApp,
            cal: { epoch: 0, frameGen: 0, zeroGen: 0, registration: 'none', zero: 'none' },
          };
          // S6: every channel that reads this pod; then S7.
          for (const out of this.channels.process(o, timing, sample)) this.emitChannel(out);
        }
      } else if (r.kind === 'status') {
        this.state.noteStatus(r);
        if (rec) rows += statusRow(r, chunk.tWallMs);
        this.emit('/mesquite/hub/status', 's', [r.text.replace(/[^\x20-\x7e]/g, '?')], t);
      } else {
        this.state.notePhone(r);
        if (rec) rows += phoneRow(r, chunk.tWallMs);
        const p = this.mapper.phoneToApp(r);
        if (p) {
          this.emit('/mesquite/phone/quat', 'ffff', [p.q.x, p.q.y, p.q.z, p.q.w], t);
          if (p.pos) this.emit('/mesquite/phone/pos', 'fff', p.pos, t);
        }
      }
    }
    rec?.writeFrames(rows);

    // S4 → S7: the state of every pod, each time the chunk clock crosses a publishing interval.
    const tick = t / this.publishNs;
    if (this.lastTick !== null && tick !== this.lastTick) {
      for (const p of this.state.health(t).pods) {
        this.emit(`/mesquite/pod/${p.name}/state`, 'sfff', [p.status, p.batt, p.packetsPerS, p.heldFraction], t);
      }
    }
    this.lastTick = tick;

    if (this.opts.measure && recs.length > 0) {
      const per = Number(process.hrtime.bigint() - t0) / recs.length;
      for (let i = 0; i < recs.length; i++) this.timesNs.push(per);
    }
  };
}
