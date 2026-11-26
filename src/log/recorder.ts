/**
 * S2: the recorder. It taps every chunk to disk before anything can change it.
 *
 * The files are append-only. Each chunk is handed to the operating system at once, and the files are flushed to
 * the disk every `fsyncMs`, so a crash loses at most that much (brief §3.2: at most the last second).
 */
import { closeSync, fsyncSync, mkdirSync, openSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import type { Chunk } from '../core/types.js';
import { FRAMES_HEADER } from './frames_csv.js';
import {
  FRAMES_FILE,
  INDEX_FILE,
  INDEX_HEADER,
  META_FILE,
  RAW_FILE,
  SUMMARY_FILE,
  type SessionMeta,
} from './session.js';

function jsonWithBigints(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? x.toString() : x), 2) + '\n';
}

export class Recorder {
  private rawFd: number;
  private indexFd: number;
  private framesFd: number;
  private offset = 0;
  private timer: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(
    readonly dir: string,
    meta: SessionMeta,
    opts: { fsyncMs: number },
  ) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, META_FILE), jsonWithBigints(meta), { flag: 'wx' });
    this.rawFd = openSync(join(dir, RAW_FILE), 'ax');
    this.indexFd = openSync(join(dir, INDEX_FILE), 'ax');
    this.framesFd = openSync(join(dir, FRAMES_FILE), 'ax');
    writeSync(this.indexFd, INDEX_HEADER + '\n');
    writeSync(this.framesFd, FRAMES_HEADER + '\n');
    if (opts.fsyncMs > 0) {
      this.timer = setInterval(() => this.sync(), opts.fsyncMs);
      this.timer.unref();
    }
  }

  /** The raw bytes first, then the index row that points at them. */
  writeChunk(c: Chunk): void {
    if (this.closed) return;
    if (c.bytes.length > 0) writeSync(this.rawFd, c.bytes);
    writeSync(this.indexFd, `${this.offset},${c.bytes.length},${c.tArrivalNs},${c.tWallMs}\n`);
    this.offset += c.bytes.length;
  }

  /** Decoded rows for frames.csv, already formatted, each ending in a newline. */
  writeFrames(rows: string): void {
    if (this.closed || rows.length === 0) return;
    writeSync(this.framesFd, rows);
  }

  sync(): void {
    if (this.closed) return;
    fsyncSync(this.rawFd);
    fsyncSync(this.indexFd);
    fsyncSync(this.framesFd);
  }

  /** Closes the session. A summary, if given, is written as summary.json. */
  close(summary?: unknown): void {
    if (this.closed) return;
    if (this.timer) clearInterval(this.timer);
    this.sync();
    this.closed = true;
    closeSync(this.rawFd);
    closeSync(this.indexFd);
    closeSync(this.framesFd);
    if (summary !== undefined) writeFileSync(join(this.dir, SUMMARY_FILE), jsonWithBigints(summary));
  }
}
