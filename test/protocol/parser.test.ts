import { describe, expect, it } from 'vitest';
import { normalize } from '../../src/core/quat.js';
import { makeRng } from '../../src/core/rng.js';
import type { PodRec, Rec } from '../../src/core/types.js';
import { concatBytes, encodeJsonLine, encodePod, encodeStatus } from '../../src/protocol/encode.js';
import { Parser, type ParserCounters } from '../../src/protocol/parser.js';
import { ascii, chunk, golden } from '../helpers.js';

const CFG = { maxLineBytes: 512, lineStallMs: 2000, maxBufferBytes: 4096 };
const g = golden();

function parseAll(bytes: Uint8Array | number[]): { recs: Rec[]; counters: ParserCounters; buffered: number } {
  const p = new Parser(CFG);
  const recs = p.feed(chunk(bytes));
  return { recs, counters: p.counters, buffered: p.buffered };
}

const phoneLine = encodeJsonLine({ bone: 'Hips', x: 0.01, y: 0.7, z: 0.02, w: 0.71, px: 0.12, py: 1.02, pz: -0.3 });
const pod = (id: number, count = 1, ms = 1): Uint8Array =>
  encodePod({ id, battPercent: 50, q: { x: 0, y: 0, z: 0, w: 1 }, count, ms });

describe('parser: golden vectors (brief §2.2)', () => {
  it('decodes the LeftHand pose', () => {
    const { recs } = parseAll(g.pod_lefthand);
    expect(recs).toEqual([
      { kind: 'pod', id: 5, name: 'LeftHand', batt: 0.87, q: { x: 0, y: 0, z: 0, w: 1 }, count: 258, ms: 4660, tArrivalNs: 0n },
    ]);
  });

  it('decodes the LeftLeg pose as int16 / 32767', () => {
    const { recs } = parseAll(g.pod_leftleg);
    const r = recs[0] as PodRec;
    expect(r.name).toBe('LeftLeg');
    expect(r.batt).toBe(1);
    expect(r.q).toEqual({ x: -16383 / 32767, y: 16383 / 32767, z: -16383 / 32767, w: 16383 / 32767 });
    expect(r.count).toBe(65535);
    expect(r.ms).toBe(0);
  });

  it('decodes the status record "hello"', () => {
    expect(parseAll(g.status_hello).recs).toEqual([{ kind: 'status', text: 'hello', tArrivalNs: 0n }]);
  });

  it('never decodes a command frame as a record: 0xFC in the id position is a false sync', () => {
    const { recs, counters } = parseAll(g.cmd_reboot_all);
    expect(recs).toEqual([]);
    expect(counters.falseSyncs).toBe(1);
    expect(counters.reservedIds).toBe(1);
  });
});

describe('parser: encode → decode', () => {
  it('round-trips 10,000 random unit quaternions within 1/32767 per component', () => {
    const r = makeRng(2024);
    const p = new Parser(CFG);
    let worst = 0;
    for (let i = 0; i < 10000; i++) {
      const q = normalize({ x: r.gauss(), y: r.gauss(), z: r.gauss(), w: r.gauss() });
      const id = i % 17;
      const recs = p.feed(chunk(encodePod({ id, battPercent: i % 101, q, count: i & 0xffff, ms: (i * 31) & 0xffff })));
      expect(recs).toHaveLength(1);
      const d = recs[0] as PodRec;
      expect(d.id).toBe(id);
      expect(d.count).toBe(i & 0xffff);
      expect(d.ms).toBe((i * 31) & 0xffff);
      expect(d.batt).toBe((i % 101) / 100);
      worst = Math.max(worst, Math.abs(d.q.x - q.x), Math.abs(d.q.y - q.y), Math.abs(d.q.z - q.z), Math.abs(d.q.w - q.w));
    }
    expect(worst).toBeLessThanOrEqual(1 / 32767);
    expect(p.counters.podFrames).toBe(10000);
  });

  it('truncates toward zero: −0.5 decodes from −16383', () => {
    const { recs } = parseAll(encodePod({ id: 0, battPercent: 1, q: { x: -0.5, y: 0.5, z: -0.5, w: 0.5 }, count: 0, ms: 0 }));
    expect((recs[0] as PodRec).q.x * 32767).toBeCloseTo(-16383, 9);
  });
});

describe('parser: rule 1, the sync word', () => {
  it('0xAA not followed by 0x55 is a false sync and skips exactly one byte', () => {
    const { recs, counters } = parseAll(concatBytes([Uint8Array.of(0xaa), pod(3)]));
    expect(recs).toHaveLength(1);
    expect((recs[0] as PodRec).id).toBe(3);
    expect(counters.falseSyncs).toBe(1);
    expect(counters.junkBytes).toBe(0);
  });

  it('AA AA 55 … still finds the record that starts at the second AA', () => {
    const { recs, counters } = parseAll(concatBytes([Uint8Array.of(0xaa, 0xaa), pod(4).subarray(1)]));
    expect(recs.map((r) => (r as PodRec).id)).toEqual([4]);
    expect(counters.falseSyncs).toBe(1);
  });

  it('a bad id does not consume 16 bytes: the record hidden right behind it survives', () => {
    // AA 55 11 (id 17) followed at once by a real record. Consuming 16 bytes would swallow it.
    const { recs, counters } = parseAll(concatBytes([Uint8Array.of(0xaa, 0x55, 17), pod(7, 9, 9)]));
    expect(recs).toHaveLength(1);
    expect((recs[0] as PodRec).id).toBe(7);
    expect(counters.falseSyncs).toBe(1);
    // skipped: AA (false sync), then 55 and 11 as junk
    expect(counters.junkBytes).toBe(2);
  });

  it('accepts ids 0..16 and rejects 17..253 and 255', () => {
    for (let id = 0; id <= 16; id++) expect(parseAll(pod(id)).recs).toHaveLength(1);
    for (const id of [17, 100, 0xfc, 0xfd, 0xff]) {
      const bytes = pod(0);
      bytes[2] = id;
      const { recs, counters } = parseAll(bytes);
      expect(recs).toHaveLength(0);
      expect(counters.falseSyncs).toBe(1);
    }
  });

  it('waits for all 16 bytes of a pose, and all 4 + len bytes of a status', () => {
    const p = new Parser(CFG);
    expect(p.feed(chunk(pod(1).subarray(0, 15)))).toEqual([]);
    expect(p.buffered).toBe(15);
    expect(p.feed(chunk(pod(1).subarray(15)))).toHaveLength(1);
    const s = encodeStatus('I1 rx=42');
    expect(p.feed(chunk(s.subarray(0, 3)))).toEqual([]);
    expect(p.feed(chunk(s.subarray(3, 11)))).toEqual([]);
    expect(p.feed(chunk(s.subarray(11)))).toEqual([{ kind: 'status', text: 'I1 rx=42', tArrivalNs: 0n }]);
    expect(p.buffered).toBe(0);
  });

  it('a status record of length 0 and of length 255', () => {
    expect(parseAll(encodeStatus('')).recs).toEqual([{ kind: 'status', text: '', tArrivalNs: 0n }]);
    const long = 'x'.repeat(255);
    expect(parseAll(encodeStatus(long)).recs).toEqual([{ kind: 'status', text: long, tArrivalNs: 0n }]);
  });
});

describe('parser: rule 2, JSON lines', () => {
  it('decodes the phone line, with and without a position', () => {
    expect(parseAll(phoneLine).recs).toEqual([
      { kind: 'phone', q: { x: 0.01, y: 0.7, z: 0.02, w: 0.71 }, pos: [0.12, 1.02, -0.3], tArrivalNs: 0n },
    ]);
    const noPos = encodeJsonLine({ bone: 'Hips', x: 0, y: 0, z: 0, w: 1 });
    expect(parseAll(noPos).recs).toEqual([{ kind: 'phone', q: { x: 0, y: 0, z: 0, w: 1 }, tArrivalNs: 0n }]);
    const partPos = encodeJsonLine({ bone: 'Hips', x: 0, y: 0, z: 0, w: 1, px: 1, py: 2 });
    expect((parseAll(partPos).recs[0] as { pos?: unknown }).pos).toBeUndefined();
  });

  it('accepts a CRLF line ending', () => {
    expect(parseAll(ascii('{"bone":"Hips","x":0,"y":0,"z":0,"w":1}\r\n')).recs).toHaveLength(1);
  });

  it('an interleaved JSON line is abandoned at the sync, and parsing resumes there', () => {
    const cut = phoneLine.subarray(0, 40);
    const { recs, counters } = parseAll(concatBytes([cut, pod(2), phoneLine]));
    expect(recs.map((r) => r.kind)).toEqual(['pod', 'phone']);
    expect(counters.jsonAbandonedAtSync).toBe(1);
    expect(counters.junkBytes).toBe(0);
  });

  it('abandons at a sync word that is cut in two by a chunk boundary', () => {
    const p = new Parser(CFG);
    const cut = phoneLine.subarray(0, 40);
    const rest = pod(2);
    expect(p.feed(chunk(concatBytes([cut, rest.subarray(0, 1)])))).toEqual([]);
    const recs = p.feed(chunk(rest.subarray(1)));
    expect(recs.map((r) => r.kind)).toEqual(['pod']);
    expect(p.counters.jsonAbandonedAtSync).toBe(1);
  });

  it('a line of exactly 512 bytes is accepted; 513 bytes overflow', () => {
    const make = (n: number): Uint8Array => {
      const head = '{"bone":"Hips","x":0,"y":0,"z":0,"w":1';
      return ascii(head + ' '.repeat(n - head.length - 1) + '}\n');
    };
    const ok = make(512);
    expect(ok.length).toBe(513); // 512 bytes of line, then the newline
    expect(parseAll(ok).recs).toHaveLength(1);

    const over = parseAll(make(513));
    expect(over.recs).toHaveLength(0);
    expect(over.counters.jsonOverflows).toBe(1);
    // after stepping past the `{`, the rest of the line is rescanned as junk
    expect(over.counters.junkBytes).toBe(513);
    expect(over.buffered).toBe(0);
  });

  it('a long unterminated line overflows, and a record after it is still found', () => {
    const garbage = ascii('{' + 'a'.repeat(700));
    const { recs, counters } = parseAll(concatBytes([garbage, pod(6)]));
    expect(recs.map((r) => (r as PodRec).id)).toEqual([6]);
    expect(counters.jsonOverflows).toBe(1);
    expect(counters.junkBytes).toBe(700);
  });

  it('abandons a line left unterminated for more than 2 s', () => {
    const p = new Parser(CFG);
    const head = phoneLine.subarray(0, 30);
    expect(p.feed(chunk(head, 0))).toEqual([]);
    // still waiting at exactly 2 s (a heartbeat: an empty chunk)
    expect(p.feed(chunk([], 2000))).toEqual([]);
    expect(p.counters.jsonStalls).toBe(0);
    expect(p.buffered).toBe(30);
    // past 2 s: abandoned; the bytes after the `{` are junk
    expect(p.feed(chunk([], 2001))).toEqual([]);
    expect(p.counters.jsonStalls).toBe(1);
    expect(p.counters.junkBytes).toBe(29);
    expect(p.buffered).toBe(0);
    // the stream carries on
    expect(p.feed(chunk(phoneLine, 2002))).toHaveLength(1);
  });

  it('a line that completes within 2 s is kept, and the stall clock restarts for the next line', () => {
    const p = new Parser(CFG);
    p.feed(chunk(phoneLine.subarray(0, 30), 0));
    expect(p.feed(chunk(phoneLine.subarray(30), 1500))).toHaveLength(1);
    p.feed(chunk(phoneLine.subarray(0, 30), 1600));
    expect(p.feed(chunk([], 3500))).toEqual([]);
    expect(p.counters.jsonStalls).toBe(0);
    expect(p.feed(chunk(phoneLine.subarray(30), 3550))).toHaveLength(1);
  });

  it('counts JSON that does not parse', () => {
    const { recs, counters } = parseAll(ascii('{"bone":"Hips","x":0,,}\n'));
    expect(recs).toEqual([]);
    expect(counters.jsonParseErrors).toBe(1);
  });

  it('drops lines whose x, y, z or w is not finite', () => {
    for (const line of [
      '{"bone":"Hips","x":0,"y":0,"z":0}\n',
      '{"bone":"Hips","x":"0","y":0,"z":0,"w":1}\n',
      '{"bone":"Hips","x":1e999,"y":0,"z":0,"w":1}\n',
      '{"bone":"Hips","x":null,"y":0,"z":0,"w":1}\n',
      '{}\n',
    ]) {
      const { recs, counters } = parseAll(ascii(line));
      expect(recs).toEqual([]);
      expect(counters.jsonNonFinite).toBe(1);
    }
  });

  it('counts an unknown bone', () => {
    const { recs, counters } = parseAll(ascii('{"bone":"Tail","x":0,"y":0,"z":0,"w":1}\n'));
    expect(recs).toEqual([]);
    expect(counters.jsonUnknownBone).toBe(1);
  });

  it('accepts a legacy JSON pod line and marks it (brief §2.9)', () => {
    const p = new Parser(CFG);
    const line = ascii('{"bone":"LeftHand","x":0.5,"y":0.5,"z":0.5,"w":0.5}\n');
    const a = p.feed(chunk(line, 1234))[0] as PodRec;
    const b = p.feed(chunk(line, 1300))[0] as PodRec;
    expect(a).toMatchObject({ kind: 'pod', id: 5, name: 'LeftHand', legacy: true, batt: -1, count: 0, ms: 1234 });
    expect(a.q).toEqual({ x: 0.5, y: 0.5, z: 0.5, w: 0.5 });
    expect(b.count).toBe(1);
    expect(p.counters.legacyPodLines).toBe(2);
  });
});

describe('parser: rules 3–5', () => {
  it('counts and skips junk bytes', () => {
    const { recs, counters } = parseAll(concatBytes([Uint8Array.of(1, 2, 3, 0x55), pod(1), Uint8Array.of(9)]));
    expect(recs).toHaveLength(1);
    expect(counters.junkBytes).toBe(5);
  });

  it('the buffer never holds more than 4096 bytes; the oldest bytes are shed and counted', () => {
    const p = new Parser(CFG);
    // 300 complete records (4800 bytes) in one chunk: the oldest 704 bytes are shed.
    const many = concatBytes(Array.from({ length: 300 }, (_, i) => pod(i % 17, i, i)));
    const recs = p.feed(chunk(many));
    expect(p.counters.shedBytes).toBe(4800 - 4096);
    expect(p.counters.bytesIn).toBe(4800);
    expect(recs).toHaveLength(4096 / 16);
    expect((recs[recs.length - 1] as PodRec).count).toBe(299);
    expect(p.buffered).toBe(0);
  });

  it('holds the bound when bytes pile up behind a pending line', () => {
    const p = new Parser({ ...CFG, maxLineBytes: 100000 });
    p.feed(chunk(ascii('{' + 'a'.repeat(3000))));
    expect(p.buffered).toBe(3001);
    p.feed(chunk(ascii('b'.repeat(3000))));
    expect(p.buffered).toBeLessThanOrEqual(4096);
    expect(p.counters.shedBytes).toBe(6001 - 4096);
    // a chunk larger than the whole buffer keeps only its newest 4096 bytes
    const q = new Parser({ ...CFG, maxLineBytes: 100000 });
    q.feed(chunk(ascii('{' + 'a'.repeat(10))));
    q.feed(chunk(ascii('{' + 'c'.repeat(4999))));
    expect(q.buffered).toBeLessThanOrEqual(4096);
    expect(q.counters.shedBytes).toBe(11 + 5000 - 4096);
  });

  it('the reserved ids 0xFF and 0xFC are never decoded', () => {
    for (const id of [0xff, 0xfc]) {
      const { recs, counters } = parseAll(Uint8Array.of(0xaa, 0x55, id, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13));
      expect(recs).toEqual([]);
      expect(counters.reservedIds).toBe(1);
    }
  });
});

describe('parser: chunk boundaries', () => {
  // A stream with every kind of record and every kind of trouble.
  const stream = concatBytes([
    g.pod_lefthand,
    g.status_hello,
    phoneLine,
    Uint8Array.of(0xaa, 0x01, 0x02),
    g.pod_leftleg,
    Uint8Array.of(0xaa, 0x55, 0x40),
    phoneLine.subarray(0, 25),
    pod(9, 77, 88),
    ascii('{"bone":"RightFoot","x":0,"y":0,"z":0,"w":1}\n'),
    encodeStatus('I2 rssi=-51'),
    ascii('{not json}\n'),
    pod(16, 1, 2),
  ]);
  const whole = parseAll(stream);

  it('the reference parse finds every record', () => {
    expect(whole.recs.map((r) => r.kind)).toEqual(['pod', 'status', 'phone', 'pod', 'pod', 'pod', 'status', 'pod']);
    expect(whole.buffered).toBe(0);
  });

  it('records split across chunks at every possible byte boundary decode identically', () => {
    for (let cut = 1; cut < stream.length; cut++) {
      const p = new Parser(CFG);
      const recs = [...p.feed(chunk(stream.subarray(0, cut))), ...p.feed(chunk(stream.subarray(cut)))];
      expect(recs).toEqual(whole.recs);
      expect(p.counters).toEqual(whole.counters);
    }
  });

  it('decodes identically when fed one byte at a time', () => {
    const p = new Parser(CFG);
    const recs: Rec[] = [];
    for (let i = 0; i < stream.length; i++) recs.push(...p.feed(chunk(stream.subarray(i, i + 1))));
    expect(recs).toEqual(whole.recs);
    expect(p.counters).toEqual(whole.counters);
  });

  it('stamps each record with the arrival time of the chunk that completed it', () => {
    const p = new Parser(CFG);
    p.feed(chunk(g.pod_lefthand.subarray(0, 10), 5));
    const recs = p.feed(chunk(g.pod_lefthand.subarray(10), 9));
    expect(recs[0].tArrivalNs).toBe(9_000_000n);
  });
});
