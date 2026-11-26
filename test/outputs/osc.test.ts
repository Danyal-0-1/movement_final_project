import dgram from 'node:dgram';
import * as oscMin from 'osc-min';
import { describe, expect, it } from 'vitest';
import { OscControlListener, OscSender, decodeOsc, encodeOsc } from '../../src/outputs/osc.js';
import { frameJson } from '../../src/outputs/ws.js';
import { bytesToHex } from '../../src/protocol/encode.js';

const f32 = (v: number): number => Math.fround(v);

describe('OSC codec', () => {
  it('encodes a quaternion message exactly', () => {
    const bytes = encodeOsc('/mesquite/pod/Head/quat', 'ffff', [0, 0, 0, 1]);
    // address (23 chars + zero = 24), ",ffff" + zeros (8), four big-endian float32
    expect(bytes.length).toBe(24 + 8 + 16);
    expect(Buffer.from(bytes).toString('latin1', 0, 23)).toBe('/mesquite/pod/Head/quat');
    expect(bytesToHex(bytes.subarray(24, 32))).toBe('2C 66 66 66 66 00 00 00');
    expect(bytesToHex(bytes.subarray(32))).toBe('00 00 00 00 00 00 00 00 00 00 00 00 3F 80 00 00');
  });

  it('pads strings to a multiple of four, always with at least one zero', () => {
    expect(encodeOsc('/a', '', []).length).toBe(8);
    expect(encodeOsc('/abc', '', []).length).toBe(12);
    expect(bytesToHex(encodeOsc('/abc', 's', ['hey']))).toBe('2F 61 62 63 00 00 00 00 2C 73 00 00 68 65 79 00');
  });

  it('round-trips floats, ints and strings', () => {
    const m = decodeOsc(encodeOsc('/mesquite/pod/LeftHand/state', 'sfff', ['fresh', 0.87, 31.5, 0.125]));
    expect(m).toEqual([{ addr: '/mesquite/pod/LeftHand/state', types: 'sfff', args: ['fresh', f32(0.87), 31.5, 0.125] }]);
    expect(decodeOsc(encodeOsc('/x', 'ifs', [-7, 1.5, '']))).toEqual([{ addr: '/x', types: 'ifs', args: [-7, 1.5, ''] }]);
    expect(decodeOsc(encodeOsc('/mesquite/pod/Head/restart', '', []))).toEqual([{ addr: '/mesquite/pod/Head/restart', types: '', args: [] }]);
  });

  it('agrees with the osc-min library, in both directions', () => {
    const cases: [string, string, (number | string)[]][] = [
      ['/mesquite/pod/RightForeArm/quat', 'ffff', [0.1, -0.2, 0.3, 0.9273618]],
      ['/mesquite/pod/Head/state', 'sfff', ['held', 1, 32, 0.5]],
      ['/mesquite/hub/status', 's', ['I1 rx=531']],
      ['/mesquite/phone/pos', 'fff', [0.12, 1.02, -0.3]],
      ['/mesquite/pod/Head/restart', '', []],
    ];
    for (const [addr, types, args] of cases) {
      const mine = encodeOsc(addr, types, args);
      const theirs = oscMin.toBuffer({
        address: addr,
        args: args.map((v, i) => ({ type: types[i] === 'f' ? 'float' : types[i] === 'i' ? 'integer' : 'string', value: v })),
      } as never);
      expect(bytesToHex(mine)).toBe(bytesToHex(new Uint8Array(theirs.buffer, theirs.byteOffset, theirs.byteLength)));
      const back = oscMin.fromBuffer(Buffer.from(mine)) as unknown as { address: string; args: { value: number | string }[] };
      expect(back.address).toBe(addr);
      expect(back.args.map((a) => a.value)).toEqual(args.map((v) => (typeof v === 'number' ? f32(v) : v)));
    }
  });

  it('decodes what Max sends: plain messages, other number types, and bundles', () => {
    const a = encodeOsc('/mesquite/hub/ping', '', []);
    const b = encodeOsc('/mesquite/pod/Head/zero', 'i', [1]);
    const bundle = Buffer.concat([
      Buffer.from('#bundle\0', 'latin1'),
      Buffer.alloc(8),
      Buffer.from([0, 0, 0, a.length]),
      a,
      Buffer.from([0, 0, 0, b.length]),
      b,
    ]);
    expect(decodeOsc(bundle).map((m) => m.addr)).toEqual(['/mesquite/hub/ping', '/mesquite/pod/Head/zero']);
    const mixed = oscMin.toBuffer({
      address: '/m',
      args: [
        { type: 'double', value: 2.5 },
        { type: 'true', value: true },
        { type: 'false', value: false },
        { type: 'null', value: null },
      ],
    } as never);
    expect(decodeOsc(new Uint8Array(mixed.buffer, mixed.byteOffset, mixed.byteLength))[0].args).toEqual([2.5, true, false, null]);
    // an address with no type-tag string at all (some senders do this)
    expect(decodeOsc(Buffer.from('/ping\0\0\0', 'latin1'))).toEqual([{ addr: '/ping', types: '', args: [] }]);
  });

  it('refuses what it cannot encode or decode', () => {
    expect(() => encodeOsc('nope', '', [])).toThrow();
    expect(() => encodeOsc('/a', 'f', [])).toThrow();
    expect(() => encodeOsc('/a', 'f', ['x'])).toThrow();
    expect(() => encodeOsc('/a', 's', [1])).toThrow();
    expect(() => encodeOsc('/a', 'b', [1])).toThrow();
    expect(() => encodeOsc('/a', 's', ['é'])).toThrow();
    expect(() => decodeOsc(Buffer.from('junk'))).toThrow();
    expect(() => decodeOsc(Buffer.from('/a\0\0,b\0\0', 'latin1'))).toThrow();
  });

  it('frames on the WebSocket carry the same content, plus the arrival time', () => {
    expect(frameJson({ addr: '/mesquite/pod/Head/quat', types: 'ffff', args: [0, 0, 0, 1], tArrivalNs: 12_345_678_901_234_567_890n })).toBe(
      '{"addr":"/mesquite/pod/Head/quat","args":[0,0,0,1],"tNs":"12345678901234567890"}',
    );
  });
});

describe('OSC over UDP', () => {
  it('sends each message to every target as one datagram', async () => {
    const got: string[] = [];
    const sockets = [dgram.createSocket('udp4'), dgram.createSocket('udp4')];
    const ports: number[] = [];
    for (const s of sockets) {
      await new Promise<void>((r) => s.bind(0, '127.0.0.1', r));
      ports.push(s.address().port);
      s.on('message', (d) => got.push(`${s.address().port}:${decodeOsc(d)[0].addr}`));
    }
    const sender = new OscSender(ports.map((port) => ({ host: '127.0.0.1', port })));
    const osc = encodeOsc('/mesquite/hub/status', 's', ['hello']);
    sender.publish({ addr: '/mesquite/hub/status', types: 's', args: ['hello'], tArrivalNs: 0n }, osc);
    await new Promise((r) => setTimeout(r, 50));
    expect(got.sort()).toEqual(ports.map((p) => `${p}:/mesquite/hub/status`).sort());
    expect(sender.sent).toBe(2);
    await sender.close();
    for (const s of sockets) s.close();
  });

  it('the control listener decodes messages and counts malformed packets', async () => {
    const seen: string[] = [];
    const listener = new OscControlListener((m) => seen.push(m.addr));
    const port = await listener.listen(0, '127.0.0.1');
    const s = dgram.createSocket('udp4');
    s.send(encodeOsc('/mesquite/hub/ping', '', []), port, '127.0.0.1');
    s.send(Buffer.from('garbage'), port, '127.0.0.1');
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toEqual(['/mesquite/hub/ping']);
    expect(listener.malformed).toBe(1);
    s.close();
    await listener.close();
  });
});
