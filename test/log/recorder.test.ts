import { appendFileSync, existsSync, mkdtempSync, readFileSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hashConfig, type Config } from '../../src/core/config.js';
import type { Chunk } from '../../src/core/types.js';
import { BRIDGE_VERSION } from '../../src/core/version.js';
import { FRAMES_HEADER, phoneRow, podRow, statusRow } from '../../src/log/frames_csv.js';
import { Recorder } from '../../src/log/recorder.js';
import { type SessionMeta, readIndex, readMeta, readSummary, sessionName } from '../../src/log/session.js';
import { concatBytes } from '../../src/protocol/encode.js';
import { ReplaySource } from '../../src/sources/replay.js';
import { PodState } from '../../src/state/health.js';
import { FIXED_WALL_MS, parseChunks, simConfig, simulate } from '../sim_helpers.js';

function meta(config: Config): SessionMeta {
  return {
    bridgeVersion: BRIDGE_VERSION,
    configHash: hashConfig(config),
    config,
    source: 'test',
    startedAt: new Date(FIXED_WALL_MS).toISOString(),
    platform: process.platform,
    node: process.version,
  };
}

function record(config: Config, chunks: Chunk[]): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'mb-rec-')), 'session');
  const rec = new Recorder(dir, meta(config), { fsyncMs: 1000 });
  const state = new PodState(config.state);
  const { parser } = parseChunks(config, []);
  for (const c of chunks) {
    rec.writeChunk(c);
    let rows = '';
    for (const r of parser.feed(c)) {
      if (r.kind === 'pod') rows += podRow(state.step(r), c.tWallMs);
      else if (r.kind === 'status') rows += statusRow(r, c.tWallMs);
      else rows += phoneRow(r, c.tWallMs);
    }
    rec.writeFrames(rows);
  }
  rec.close({ chunks: chunks.length, big: 12n });
  return dir;
}

async function replay(dir: string, speed: number | 'max'): Promise<Chunk[]> {
  const src = new ReplaySource(dir, { speed });
  const out: Chunk[] = [];
  await src.start((c) => out.push(c));
  await src.done;
  return out;
}

const config = simConfig({
  hubStatus: { enabled: true },
  phone: { enabled: true, hz: 60, position: true },
  lossPercent: 2,
  restarts: [{ id: 4, atS: 3 }],
});
const { chunks } = simulate(config, 10);
const dir = record(config, chunks);

describe('recorder', () => {
  it('writes raw.bin as the exact bytes received', () => {
    expect(new Uint8Array(readFileSync(join(dir, 'raw.bin')))).toEqual(concatBytes(chunks.map((c) => c.bytes)));
  });

  it('writes one index row per chunk, heartbeats included', () => {
    const rows = readIndex(dir);
    expect(rows).toHaveLength(chunks.length);
    let offset = 0;
    rows.forEach((r, i) => {
      expect(r).toEqual({ offset, length: chunks[i].bytes.length, tArrivalNs: chunks[i].tArrivalNs, tWallMs: chunks[i].tWallMs });
      offset += r.length;
    });
    expect(readFileSync(join(dir, 'index.csv'), 'utf8').split('\n')[0]).toBe('offset,length,t_arrival_ns,t_wall_ms');
  });

  it('writes meta.json with the version, the configuration and its hash', () => {
    const m = readMeta(dir);
    expect(m.bridgeVersion).toBe(BRIDGE_VERSION);
    expect(m.configHash).toBe(hashConfig(config));
    expect(m.config).toEqual(config);
    expect(m.source).toBe('test');
  });

  it('writes frames.csv with one row per record and the same number of fields in every row', () => {
    const lines = readFileSync(join(dir, 'frames.csv'), 'utf8').trimEnd().split('\n');
    expect(lines[0]).toBe(FRAMES_HEADER);
    const nFields = FRAMES_HEADER.split(',').length;
    const { recs } = parseChunks(config, chunks);
    expect(lines.length - 1).toBe(recs.length);
    const kinds = new Set<string>();
    for (const line of lines.slice(1)) {
      // the text field is quoted and holds no commas in simulated sessions
      expect(line.split(',').length).toBe(nFields);
      kinds.add(line.split(',')[2]);
    }
    expect([...kinds].sort()).toEqual(['phone', 'pod', 'status']);
    const restartRows = lines.filter((l) => l.split(',')[2] === 'pod' && l.split(',')[15] === '1');
    expect(restartRows).toHaveLength(1);
    expect(restartRows[0].split(',')[4]).toBe('LeftForeArm');
  });

  it('quotes status text', () => {
    expect(statusRow({ kind: 'status', text: 'a,"b"\n', tArrivalNs: 1n }, 2)).toBe('1,2,status,,,,,,,,,,,,,,,,,,"a,""b""\\n"\n');
  });

  it('writes a summary on a clean close, with big integers as text', () => {
    expect(readSummary(dir)).toEqual({ chunks: chunks.length, big: '12' });
  });

  it('never overwrites an existing session', () => {
    expect(() => new Recorder(dir, meta(config), { fsyncMs: 1000 })).toThrow();
  });

  it('names sessions by their start time', () => {
    expect(sessionName(Date.UTC(2026, 10, 25, 21, 19, 5), 'simulate')).toBe('20261125T211905Z-simulate');
  });
});

describe('replay', () => {
  it('simulate → record → replay gives identical chunks: bytes and stamps', async () => {
    expect(await replay(dir, 'max')).toEqual(chunks);
  });

  it('simulate → record → replay → parse gives identical records', async () => {
    const live = parseChunks(config, chunks);
    const again = parseChunks(config, await replay(dir, 'max'));
    expect(again.recs).toEqual(live.recs);
    expect(again.parser.counters).toEqual(live.parser.counters);
    expect(live.recs.length).toBeGreaterThan(4000);
  });

  it('gives the same chunks at any speed', async () => {
    const short = simulate(config, 1).chunks;
    const d = record(config, short);
    const t0 = performance.now();
    expect(await replay(d, 20)).toEqual(short);
    const took = performance.now() - t0;
    expect(took).toBeGreaterThan(30);
    expect(took).toBeLessThan(1000);
  });

  it('steps through a session on demand', async () => {
    const src = new ReplaySource(dir, { speed: 'step' });
    const out: Chunk[] = [];
    await src.start((c) => out.push(c));
    expect(out).toHaveLength(0);
    expect(src.step(3)).toBe(3);
    expect(out).toEqual(chunks.slice(0, 3));
    expect(src.step(1_000_000)).toBe(chunks.length - 3);
    await src.done;
    expect(out).toEqual(chunks);
    expect(src.chunkCount).toBe(chunks.length);
  });

  it('replays a crashed session up to its last complete chunk', async () => {
    const short = simulate(config, 2).chunks;
    const d = record(config, short);
    // a crash mid-write: the last index row is cut short …
    const index = join(d, 'index.csv');
    const text = readFileSync(index, 'utf8');
    truncateSync(index, text.length - 5);
    const a = await replay(d, 'max');
    expect(a).toEqual(short.slice(0, short.length - 1));
    expect(existsSync(join(d, 'summary.json'))).toBe(true);
  });

  it('drops an index row that points past the end of raw.bin', async () => {
    const short = simulate(config, 2).chunks;
    const d = record(config, short);
    appendFileSync(join(d, 'index.csv'), '999999999,16,1,1\n');
    expect(await replay(d, 'max')).toEqual(short);
  });

  it('stops on demand', async () => {
    const src = new ReplaySource(dir, { speed: 1 });
    const out: Chunk[] = [];
    await src.start((c) => out.push(c));
    await new Promise((r) => setTimeout(r, 60));
    await src.stop();
    await src.done;
    const n = out.length;
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(chunks.length);
    await new Promise((r) => setTimeout(r, 30));
    expect(out.length).toBe(n);
  });
});
