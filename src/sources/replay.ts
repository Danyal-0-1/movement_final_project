/**
 * S1: replay. It reads raw.bin and index.csv of a session and feeds the same bytes back, in the same chunks, with
 * the same stamps. The later stages cannot tell a replay from the live run, which gives the byte-for-byte
 * determinism of rule 0.7. The speed changes only how long the replay takes, never what comes out.
 */
import { closeSync, openSync } from 'node:fs';
import { join } from 'node:path';
import type { Chunk, Source } from '../core/types.js';
import { type IndexRow, RAW_FILE, readIndex, readRaw } from '../log/session.js';
import { Deferred } from './source.js';

export interface ReplayOptions {
  /** 1: original timing. A larger number: faster. 'max': as fast as possible. 'step': only when `step()` is called. */
  speed: number | 'max' | 'step';
  /** At 'max', let other work run after this many chunks. Default 64. */
  yieldEvery?: number;
}

export class ReplaySource implements Source {
  private readonly rows: IndexRow[];
  private fd: number | null = null;
  private next = 0;
  private stopped = false;
  private timer: NodeJS.Timeout | null = null;
  private onChunk: ((c: Chunk) => void) | null = null;
  private readonly finished = new Deferred();

  constructor(
    readonly dir: string,
    private readonly opts: ReplayOptions,
  ) {
    this.rows = readIndex(dir);
  }

  get done(): Promise<void> {
    return this.finished.promise;
  }

  get chunkCount(): number {
    return this.rows.length;
  }

  describe(): string {
    return `replay of ${this.dir}`;
  }

  private read(row: IndexRow): Chunk {
    if (this.fd === null) throw new Error('replay: not started');
    return { bytes: readRaw(this.fd, row), tArrivalNs: row.tArrivalNs, tWallMs: row.tWallMs };
  }

  private finish(): void {
    this.stopped = true;
    if (this.fd !== null) closeSync(this.fd);
    this.fd = null;
    if (!this.finished.settled) this.finished.resolve();
  }

  async start(onChunk: (c: Chunk) => void): Promise<void> {
    this.onChunk = onChunk;
    this.fd = openSync(join(this.dir, RAW_FILE), 'r');
    if (this.rows.length === 0) {
      this.finish();
      return;
    }
    if (this.opts.speed === 'step') return;
    if (this.opts.speed === 'max') {
      void this.runMax();
      return;
    }
    this.runPaced(this.opts.speed);
  }

  /** In 'step' mode: delivers the next `n` chunks. Returns how many were delivered. */
  step(n = 1): number {
    let sent = 0;
    while (sent < n && !this.stopped && this.next < this.rows.length) {
      this.onChunk?.(this.read(this.rows[this.next++]));
      sent++;
    }
    if (this.next >= this.rows.length && !this.stopped) this.finish();
    return sent;
  }

  private async runMax(): Promise<void> {
    const every = this.opts.yieldEvery ?? 64;
    try {
      while (!this.stopped && this.next < this.rows.length) {
        this.onChunk?.(this.read(this.rows[this.next++]));
        if (this.next % every === 0) await new Promise<void>((r) => setImmediate(r));
      }
      this.finish();
    } catch (e) {
      this.stopped = true;
      this.finished.reject(e);
    }
  }

  private runPaced(speed: number): void {
    if (!(speed > 0)) throw new Error('replay: speed must be positive');
    const t0Log = this.rows[0].tArrivalNs;
    const t0Real = performance.now();
    const pump = (): void => {
      if (this.stopped) return;
      const elapsedLogMs = (performance.now() - t0Real) * speed;
      while (this.next < this.rows.length) {
        const row = this.rows[this.next];
        const dueMs = Number(row.tArrivalNs - t0Log) / 1e6;
        if (dueMs > elapsedLogMs) {
          this.timer = setTimeout(pump, Math.max(1, (dueMs - elapsedLogMs) / speed));
          return;
        }
        this.next++;
        this.onChunk?.(this.read(row));
        if (this.stopped) return;
      }
      this.finish();
    };
    pump();
  }

  async stop(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.finish();
  }
}
