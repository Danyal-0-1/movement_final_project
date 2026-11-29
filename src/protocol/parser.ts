/**
 * S3: the parser. It cuts the hub's byte stream into records by the rules of brief §2.2, exactly.
 *
 * Three kinds of record are interleaved on one stream:
 *   - a 16-byte pod pose:      AA 55 id batt qx qy qz qw count ms
 *   - a hub status record:     AA 55 FE len, then `len` ASCII bytes
 *   - a JSON line (the phone): `{ … }` ending in a newline
 *
 * The parser never guesses. When it cannot decide yet, it waits for more bytes. Everything it drops, it counts.
 * It reads no clock: time comes from the chunks.
 */
import type { Chunk, PhoneRec, PodRec, Quat, Rec } from '../core/types.js';
import {
  BYTE_LBRACE,
  BYTE_NEWLINE,
  ID_COMMAND,
  ID_RESERVED,
  ID_STATUS,
  MAX_POD_ID,
  PHONE_BONE,
  POD_FRAME_BYTES,
  POD_NAMES,
  Q_SCALE,
  SYNC0,
  SYNC1,
  podIdByName,
} from './constants.js';

export interface ParserConfig {
  maxLineBytes: number;
  lineStallMs: number;
  maxBufferBytes: number;
}

export interface ParserCounters {
  bytesIn: number;
  podFrames: number;
  statusRecords: number;
  phoneLines: number;
  legacyPodLines: number;
  /** 0xAA not followed by 0x55, or AA 55 followed by an id of 17 or more (other than 0xFE). One byte skipped. */
  falseSyncs: number;
  /** Of those, the ids 0xFF and 0xFC, which are reserved for control traffic. */
  reservedIds: number;
  /** Bytes that start no record. */
  junkBytes: number;
  /** Bytes shed from the front because the buffer would exceed its bound. */
  shedBytes: number;
  jsonParseErrors: number;
  /** Lines that parse but whose x, y, z or w is not a finite number. */
  jsonNonFinite: number;
  /** Lines with finite x, y, z, w but a bone that is neither the phone nor a known pod. */
  jsonUnknownBone: number;
  /** Lines abandoned because a sync word appeared before the newline. */
  jsonAbandonedAtSync: number;
  /** Lines abandoned because they ran past the maximum length. */
  jsonOverflows: number;
  /** Lines abandoned because they stayed unterminated too long. */
  jsonStalls: number;
}

function zeroCounters(): ParserCounters {
  return {
    bytesIn: 0,
    podFrames: 0,
    statusRecords: 0,
    phoneLines: 0,
    legacyPodLines: 0,
    falseSyncs: 0,
    reservedIds: 0,
    junkBytes: 0,
    shedBytes: 0,
    jsonParseErrors: 0,
    jsonNonFinite: 0,
    jsonUnknownBone: 0,
    jsonAbandonedAtSync: 0,
    jsonOverflows: 0,
    jsonStalls: 0,
  };
}

function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Decodes the 16 bytes of a pod pose that start at `o`. */
export function decodePod(b: Uint8Array, o: number, tArrivalNs: bigint): PodRec {
  const dv = new DataView(b.buffer, b.byteOffset + o, POD_FRAME_BYTES);
  const id = b[o + 2];
  const q: Quat = {
    x: dv.getInt16(4, true) / Q_SCALE,
    y: dv.getInt16(6, true) / Q_SCALE,
    z: dv.getInt16(8, true) / Q_SCALE,
    w: dv.getInt16(10, true) / Q_SCALE,
  };
  return {
    kind: 'pod',
    id,
    name: POD_NAMES[id],
    batt: b[o + 3] / 100,
    q,
    count: dv.getUint16(12, true),
    ms: dv.getUint16(14, true),
    tArrivalNs,
  };
}

export class Parser {
  readonly counters: ParserCounters = zeroCounters();
  private readonly buf: Uint8Array;
  private len = 0;
  /** When the `{` at the head of the buffer first had to wait for its newline. */
  private lineStartNs: bigint | null = null;
  /** Counters for legacy JSON pods, which send no `count`. */
  private readonly legacyCount = new Map<number, number>();
  private readonly stallNs: bigint;

  constructor(private readonly cfg: ParserConfig) {
    this.buf = new Uint8Array(cfg.maxBufferBytes);
    this.stallNs = BigInt(Math.round(cfg.lineStallMs * 1e6));
  }

  /** Bytes waiting for the rest of their record. */
  get buffered(): number {
    return this.len;
  }

  /** Rule 4: the buffer never holds more than its bound. The oldest bytes are shed, and counted. */
  private append(bytes: Uint8Array): void {
    const max = this.buf.length;
    this.counters.bytesIn += bytes.length;
    const shed = this.len + bytes.length - max;
    let src = bytes;
    if (shed > 0) {
      this.counters.shedBytes += shed;
      this.lineStartNs = null;
      if (shed >= this.len) {
        src = bytes.subarray(shed - this.len);
        this.len = 0;
      } else {
        this.buf.copyWithin(0, shed, this.len);
        this.len -= shed;
      }
    }
    this.buf.set(src, this.len);
    this.len += src.length;
  }

  /** Feeds one chunk and returns the records it completed. An empty chunk only lets time pass. */
  feed(chunk: Chunk): Rec[] {
    const out: Rec[] = [];
    const now = chunk.tArrivalNs;
    if (chunk.bytes.length > 0) this.append(chunk.bytes);
    const b = this.buf;
    const end = this.len;
    const c = this.counters;
    let pos = 0;

    scan: while (pos < end) {
      const b0 = b[pos];

      if (b0 === SYNC0) {
        // Rule 1: the sync word.
        if (end - pos < 2) break;
        if (b[pos + 1] !== SYNC1) {
          c.falseSyncs++;
          pos += 1;
          continue;
        }
        if (end - pos < 3) break;
        const id = b[pos + 2];
        if (id === ID_STATUS) {
          if (end - pos < 4) break;
          const n = b[pos + 3];
          if (end - pos < 4 + n) break;
          out.push({
            kind: 'status',
            text: Buffer.from(b.buffer, b.byteOffset + pos + 4, n).toString('latin1'),
            tArrivalNs: now,
          });
          c.statusRecords++;
          pos += 4 + n;
          continue;
        }
        if (id > MAX_POD_ID) {
          // Not a pose. Skip one byte only; do not consume 16.
          c.falseSyncs++;
          if (id === ID_RESERVED || id === ID_COMMAND) c.reservedIds++;
          pos += 1;
          continue;
        }
        if (end - pos < POD_FRAME_BYTES) break;
        out.push(decodePod(b, pos, now));
        c.podFrames++;
        pos += POD_FRAME_BYTES;
        continue;
      }

      if (b0 === BYTE_LBRACE) {
        // Rule 2: a JSON line. Its newline, or a sync word, must come within maxLineBytes.
        const last = pos + this.cfg.maxLineBytes;
        let wait = false;
        let i = pos + 1;
        for (; i <= last; i++) {
          if (i >= end) {
            wait = true;
            break;
          }
          const bi = b[i];
          if (bi === BYTE_NEWLINE) {
            this.finishLine(b, pos, i, now, out);
            pos = i + 1;
            this.lineStartNs = null;
            continue scan;
          }
          if (bi === SYNC0) {
            if (i + 1 >= end) {
              // The sync word may be cut in two by the chunk boundary. Wait for the next byte.
              wait = true;
              break;
            }
            if (b[i + 1] === SYNC1) {
              c.jsonAbandonedAtSync++;
              pos = i;
              this.lineStartNs = null;
              continue scan;
            }
          }
        }
        if (!wait) {
          // More than maxLineBytes without a newline: abandon, step past the `{`, rescan.
          c.jsonOverflows++;
          pos += 1;
          this.lineStartNs = null;
          continue;
        }
        if (this.lineStartNs === null) this.lineStartNs = now;
        if (now - this.lineStartNs > this.stallNs) {
          c.jsonStalls++;
          pos += 1;
          this.lineStartNs = null;
          continue;
        }
        break;
      }

      // Rule 3: any other byte is junk.
      c.junkBytes++;
      pos += 1;
    }

    if (pos > 0) {
      b.copyWithin(0, pos, end);
      this.len = end - pos;
    }
    return out;
  }

  /** A complete line b[start..newline). */
  private finishLine(b: Uint8Array, start: number, newline: number, now: bigint, out: Rec[]): void {
    const c = this.counters;
    const text = Buffer.from(b.buffer, b.byteOffset + start, newline - start).toString('latin1');
    let o: Record<string, unknown>;
    try {
      o = JSON.parse(text) as Record<string, unknown>;
    } catch {
      c.jsonParseErrors++;
      return;
    }
    if (typeof o !== 'object' || o === null || !finite(o.x) || !finite(o.y) || !finite(o.z) || !finite(o.w)) {
      c.jsonNonFinite++;
      return;
    }
    const q: Quat = { x: o.x, y: o.y, z: o.z, w: o.w };
    if (o.bone === PHONE_BONE) {
      const rec: PhoneRec = { kind: 'phone', q, tArrivalNs: now };
      if (finite(o.px) && finite(o.py) && finite(o.pz)) rec.pos = [o.px, o.py, o.pz];
      out.push(rec);
      c.phoneLines++;
      return;
    }
    const id = typeof o.bone === 'string' ? podIdByName(o.bone) : -1;
    if (id < 0) {
      c.jsonUnknownBone++;
      return;
    }
    // A legacy JSON pod (brief §2.9). It sends no battery, count or ms, so the parser supplies stand-ins:
    // a per-pod line counter, and the arrival clock in milliseconds.
    const count = this.legacyCount.get(id) ?? 0;
    this.legacyCount.set(id, (count + 1) & 0xffff);
    out.push({
      kind: 'pod',
      id,
      name: POD_NAMES[id],
      batt: -1,
      q,
      count,
      ms: Number((now / 1_000_000n) & 0xffffn),
      legacy: true,
      tArrivalNs: now,
    });
    c.legacyPodLines++;
  }
}
