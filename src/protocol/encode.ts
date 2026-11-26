/**
 * S3: the encoder of the byte stream (brief §2.2, §2.3).
 *
 * The simulator uses it to produce the stream, and the tests use it to pin the golden vectors.
 * The bridge itself only ever encodes command frames.
 */
import type { Quat } from '../core/types.js';
import {
  CMD_PING,
  CMD_REBOOT_ALL,
  ID_COMMAND,
  ID_STATUS,
  MAX_CMD_PAYLOAD,
  MAX_POD_ID,
  POD_FRAME_BYTES,
  Q_SCALE,
  SYNC0,
  SYNC1,
} from './constants.js';

/** int16 = trunc(x × 32767): truncation toward zero, not rounding. −0.5 encodes as −16383. */
export function encodeComponent(x: number): number {
  const clamped = Math.max(-1, Math.min(1, x));
  return Math.trunc(clamped * Q_SCALE);
}

export interface PodFields {
  id: number;
  /** Battery in percent, 0..100. */
  battPercent: number;
  q: Quat;
  count: number;
  ms: number;
}

/** One 16-byte pod pose, little-endian. */
export function encodePod(f: PodFields): Uint8Array {
  if (!Number.isInteger(f.id) || f.id < 0 || f.id > MAX_POD_ID) throw new RangeError(`pod id ${f.id}`);
  const out = new Uint8Array(POD_FRAME_BYTES);
  const dv = new DataView(out.buffer);
  out[0] = SYNC0;
  out[1] = SYNC1;
  out[2] = f.id;
  out[3] = Math.max(0, Math.min(255, Math.round(f.battPercent)));
  dv.setInt16(4, encodeComponent(f.q.x), true);
  dv.setInt16(6, encodeComponent(f.q.y), true);
  dv.setInt16(8, encodeComponent(f.q.z), true);
  dv.setInt16(10, encodeComponent(f.q.w), true);
  dv.setUint16(12, f.count & 0xffff, true);
  dv.setUint16(14, f.ms & 0xffff, true);
  return out;
}

function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c > 0x7f) throw new RangeError('text must be 7-bit ASCII');
    out[i] = c;
  }
  return out;
}

/** A hub status record: AA 55 FE len, then `len` ASCII bytes. */
export function encodeStatus(text: string): Uint8Array {
  const body = ascii(text);
  if (body.length > 255) throw new RangeError('status text longer than 255 bytes');
  const out = new Uint8Array(4 + body.length);
  out.set([SYNC0, SYNC1, ID_STATUS, body.length]);
  out.set(body, 4);
  return out;
}

/** A JSON line (the phone, or a legacy pod): 7-bit ASCII ending in a newline. */
export function encodeJsonLine(obj: unknown): Uint8Array {
  return ascii(JSON.stringify(obj) + '\n');
}

/**
 * A command frame, computer → hub: AA 55 FC cmd len payload… xor.
 * `xor` is the XOR of cmd, len and every payload byte. Only ping and reboot exist (rule 0.3).
 */
export function encodeCommand(cmd: number, payload: Uint8Array = new Uint8Array(0)): Uint8Array {
  if (cmd !== CMD_PING && cmd !== CMD_REBOOT_ALL) throw new RangeError(`command 0x${cmd.toString(16)} is not allowed`);
  if (payload.length > MAX_CMD_PAYLOAD) throw new RangeError('command payload longer than 16 bytes');
  const out = new Uint8Array(5 + payload.length + 1);
  out.set([SYNC0, SYNC1, ID_COMMAND, cmd, payload.length]);
  out.set(payload, 5);
  let xor = cmd ^ payload.length;
  for (const b of payload) xor ^= b;
  out[out.length - 1] = xor;
  return out;
}

export function concatBytes(parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2) throw new RangeError('odd number of hex digits');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}
