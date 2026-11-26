/**
 * S7: OSC over UDP (brief §3.3).
 *
 * An OSC message is an address ("/mesquite/pod/LeftHand/quat"), a type-tag string (",ffff") and the arguments,
 * each padded to a multiple of four bytes, numbers big-endian. Max reads it with [udpreceive 9000].
 * The codec is written here, small and pinned by tests, so that the published bytes are exactly reproducible
 * (decision D-10). The tests cross-check it against the `osc-min` library.
 */
import dgram from 'node:dgram';
import type { OutMsg, Sink } from '../core/types.js';

export interface OscMessage {
  addr: string;
  types: string;
  args: (number | string | boolean | null)[];
}

/** The length of an OSC string of n characters: a terminating zero, then padding to a multiple of four. */
function padded(n: number): number {
  return (n + 4) & ~3;
}

function checkAscii(s: string, what: string): void {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0 || c > 0x7f) throw new RangeError(`OSC ${what} must be 7-bit ASCII without zero bytes`);
  }
}

/** Encodes one message. `types` has one letter per argument: f (float32), i (int32) or s (string). */
export function encodeOsc(addr: string, types: string, args: (number | string)[]): Uint8Array {
  if (!addr.startsWith('/')) throw new RangeError('an OSC address starts with /');
  if (types.length !== args.length) throw new RangeError('OSC: one type tag per argument');
  checkAscii(addr, 'address');
  let size = padded(addr.length) + padded(types.length + 1);
  for (let i = 0; i < args.length; i++) {
    const t = types[i];
    const a = args[i];
    if (t === 'f' || t === 'i') {
      if (typeof a !== 'number') throw new RangeError(`OSC: argument ${i} must be a number`);
      size += 4;
    } else if (t === 's') {
      if (typeof a !== 'string') throw new RangeError(`OSC: argument ${i} must be a string`);
      checkAscii(a, 'string');
      size += padded(a.length);
    } else {
      throw new RangeError(`OSC: type tag "${t}" is not supported`);
    }
  }
  const out = Buffer.alloc(size);
  let o = 0;
  out.write(addr, o, 'latin1');
  o += padded(addr.length);
  out.write(',' + types, o, 'latin1');
  o += padded(types.length + 1);
  for (let i = 0; i < args.length; i++) {
    const t = types[i];
    const a = args[i];
    if (t === 'f') {
      out.writeFloatBE(a as number, o);
      o += 4;
    } else if (t === 'i') {
      out.writeInt32BE(a as number, o);
      o += 4;
    } else {
      out.write(a as string, o, 'latin1');
      o += padded((a as string).length);
    }
  }
  return out;
}

function readString(b: Buffer, o: number): { s: string; next: number } {
  let end = o;
  while (end < b.length && b[end] !== 0) end++;
  if (end >= b.length) throw new RangeError('OSC: unterminated string');
  return { s: b.toString('latin1', o, end), next: o + padded(end - o) };
}

/** Decodes a packet: one message, or a bundle of messages (flattened). */
export function decodeOsc(packet: Uint8Array): OscMessage[] {
  const b = Buffer.from(packet.buffer, packet.byteOffset, packet.byteLength);
  if (b.length >= 16 && b.toString('latin1', 0, 7) === '#bundle') {
    const out: OscMessage[] = [];
    let o = 16;
    while (o + 4 <= b.length) {
      const n = b.readInt32BE(o);
      o += 4;
      if (n < 0 || o + n > b.length) throw new RangeError('OSC: bad bundle element size');
      out.push(...decodeOsc(b.subarray(o, o + n)));
      o += n;
    }
    return out;
  }
  const a = readString(b, 0);
  if (!a.s.startsWith('/')) throw new RangeError('OSC: an address starts with /');
  if (a.next >= b.length) return [{ addr: a.s, types: '', args: [] }];
  const t = readString(b, a.next);
  if (!t.s.startsWith(',')) throw new RangeError('OSC: a type-tag string starts with a comma');
  const types = t.s.slice(1);
  const args: (number | string | boolean | null)[] = [];
  let o = t.next;
  for (const c of types) {
    switch (c) {
      case 'f':
        args.push(b.readFloatBE(o));
        o += 4;
        break;
      case 'i':
        args.push(b.readInt32BE(o));
        o += 4;
        break;
      case 'd':
        args.push(b.readDoubleBE(o));
        o += 8;
        break;
      case 'h':
        args.push(Number(b.readBigInt64BE(o)));
        o += 8;
        break;
      case 's': {
        const r = readString(b, o);
        args.push(r.s);
        o = r.next;
        break;
      }
      case 'T':
        args.push(true);
        break;
      case 'F':
        args.push(false);
        break;
      case 'N':
        args.push(null);
        break;
      default:
        throw new RangeError(`OSC: type tag "${c}" is not supported`);
    }
  }
  return [{ addr: a.s, types, args }];
}

/** Sends every published message to every target, one datagram per message. */
export class OscSender implements Sink {
  private readonly socket = dgram.createSocket('udp4');
  sent = 0;
  errors = 0;

  constructor(private readonly targets: { host: string; port: number }[]) {
    this.socket.on('error', () => {
      this.errors++;
    });
    this.socket.unref();
  }

  publish(_msg: OutMsg, osc: Uint8Array): void {
    for (const t of this.targets) {
      this.socket.send(osc, t.port, t.host, (err) => {
        if (err) this.errors++;
      });
      this.sent++;
    }
  }

  async close(): Promise<void> {
    await new Promise<void>((r) => this.socket.close(() => r()));
  }
}

/** Listens for OSC control messages (brief §3.3: port 9001). */
export class OscControlListener {
  private readonly socket = dgram.createSocket('udp4');
  malformed = 0;

  constructor(private readonly onMessage: (m: OscMessage) => void) {
    this.socket.on('message', (data) => {
      let msgs: OscMessage[];
      try {
        msgs = decodeOsc(data);
      } catch {
        this.malformed++;
        return;
      }
      for (const m of msgs) this.onMessage(m);
    });
  }

  /** Returns the port actually bound (useful when 0 was asked for). */
  async listen(port: number, host: string): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      this.socket.once('error', reject);
      this.socket.bind(port, host, () => {
        this.socket.off('error', reject);
        resolve();
      });
    });
    return this.socket.address().port;
  }

  async close(): Promise<void> {
    await new Promise<void>((r) => this.socket.close(() => r()));
  }
}
