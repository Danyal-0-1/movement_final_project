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
import type { Config } from './core/config.js';
import type { Chunk, Health, OutMsg, Sink, Source } from './core/types.js';
import { phoneRow, podRow, statusRow } from './log/frames_csv.js';
import type { Recorder } from './log/recorder.js';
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

export class Pipeline {
  readonly parser: Parser;
  readonly state: PodState;
  readonly mapper: FrameMapper;
  readonly channels: ChannelBank;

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
    this.channels = new ChannelBank(c.channels);
    this.sinks = opts.sinks ?? [];
    this.publishNs = BigInt(Math.round(c.state.publishMs * 1e6));
  }

  async start(): Promise<void> {
    await this.opts.source.start(this.handleChunk);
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
        const o = this.mapper.toApp(sample);
        if (o) {
          // S6: every channel that reads this pod; then S7.
          for (const out of this.channels.process(o, sample)) {
            this.emit(`/mesquite/pod/${out.channel}/quat`, 'ffff', [out.q.x, out.q.y, out.q.z, out.q.w], t);
          }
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
