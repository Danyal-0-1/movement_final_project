/**
 * S2: a session folder (brief §3.2). One folder per run:
 *
 *   meta.json    bridge version, configuration and its hash, source, start time
 *   raw.bin      the exact bytes as received
 *   index.csv    the byte offset, length and arrival time of each chunk
 *   frames.csv   one decoded row per record (written by S4)
 *   summary.json written when the run ends cleanly: counters and the digest of what was published
 */
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from '../core/config.js';

export const META_FILE = 'meta.json';
export const RAW_FILE = 'raw.bin';
export const INDEX_FILE = 'index.csv';
export const FRAMES_FILE = 'frames.csv';
export const SUMMARY_FILE = 'summary.json';

export const INDEX_HEADER = 'offset,length,t_arrival_ns,t_wall_ms';

export interface SessionMeta {
  bridgeVersion: string;
  configHash: string;
  config: Config;
  /** What delivered the bytes: the port, the simulator, or the session that was replayed. */
  source: string;
  /** Wall-clock start, ISO 8601. */
  startedAt: string;
  platform: string;
  node: string;
}

export interface IndexRow {
  offset: number;
  length: number;
  tArrivalNs: bigint;
  tWallMs: number;
}

/** A folder name like 20261125T211900Z-simulate. */
export function sessionName(wallMs: number, label: string): string {
  const iso = new Date(wallMs).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return `${iso}-${label}`;
}

export function readMeta(dir: string): SessionMeta {
  return JSON.parse(readFileSync(join(dir, META_FILE), 'utf8')) as SessionMeta;
}

export function readSummary(dir: string): Record<string, unknown> | null {
  const p = join(dir, SUMMARY_FILE);
  return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>) : null;
}

/**
 * Reads index.csv. A crash can leave the last line cut short, or pointing past the end of raw.bin;
 * such rows are dropped, so a crashed session still replays up to its last complete chunk.
 */
export function readIndex(dir: string): IndexRow[] {
  const fd = openSync(join(dir, RAW_FILE), 'r');
  const rawSize = fstatSync(fd).size;
  closeSync(fd);
  const rows: IndexRow[] = [];
  const text = readFileSync(join(dir, INDEX_FILE), 'utf8');
  const lines = text.split('\n');
  // The text after the last newline is an unfinished row.
  lines.pop();
  for (const line of lines) {
    if (!line || line === INDEX_HEADER) continue;
    const cells = line.split(',');
    if (cells.length !== 4 || !cells.every((c) => /^\d+$/.test(c))) continue;
    const row: IndexRow = {
      offset: Number(cells[0]),
      length: Number(cells[1]),
      tArrivalNs: BigInt(cells[2]),
      tWallMs: Number(cells[3]),
    };
    if (row.offset + row.length > rawSize) break;
    rows.push(row);
  }
  return rows;
}

/** Reads the bytes of one chunk from an open raw.bin. */
export function readRaw(fd: number, row: IndexRow): Uint8Array {
  const out = new Uint8Array(row.length);
  let got = 0;
  while (got < row.length) {
    const n = readSync(fd, out, got, row.length - got, row.offset + got);
    if (n === 0) throw new Error('raw.bin is shorter than its index');
    got += n;
  }
  return out;
}
