import { describe, expect, it } from 'vitest';
import { ManualClock } from '../../src/core/time.js';
import type { Chunk } from '../../src/core/types.js';
import { encodePod } from '../../src/protocol/encode.js';
import { Parser } from '../../src/protocol/parser.js';
import {
  type PortInfo,
  type SerialBackend,
  type SerialPortLike,
  SerialSource,
  choosePort,
  isLikelyHub,
} from '../../src/sources/serial.js';

/** A serial port that exists only in the test. */
class FakePort implements SerialPortLike {
  written: Uint8Array[] = [];
  closed = false;
  private handlers: Record<string, ((arg?: unknown) => void)[]> = {};
  on(event: string, cb: (arg: never) => void): this {
    (this.handlers[event] ??= []).push(cb as (arg?: unknown) => void);
    return this;
  }
  emit(event: string, arg?: unknown): void {
    for (const h of this.handlers[event] ?? []) h(arg);
  }
  write(data: Uint8Array, cb: (err?: Error | null) => void): void {
    this.written.push(data);
    cb(null);
  }
  close(cb?: (err?: Error | null) => void): void {
    this.closed = true;
    cb?.(null);
  }
}

class FakeBackend implements SerialBackend {
  ports: PortInfo[] = [{ path: '/dev/ttyACM0', vendorId: '303a', productId: '1001', serialNumber: 'HUB1' }];
  opened: { path: string; baudRate: number; port: FakePort }[] = [];
  failOpen = false;
  async list(): Promise<PortInfo[]> {
    return this.ports;
  }
  async open(path: string, baudRate: number): Promise<SerialPortLike> {
    if (this.failOpen || !this.ports.some((p) => p.path === path)) throw new Error(`cannot open ${path}`);
    const port = new FakePort();
    this.opened.push({ path, baudRate, port });
    return port;
  }
  get last(): FakePort {
    return this.opened[this.opened.length - 1].port;
  }
  allWrites(): Uint8Array[] {
    return this.opened.flatMap((o) => o.port.written);
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function make(backend: FakeBackend, extra: Partial<ConstructorParameters<typeof SerialSource>[0]> = {}) {
  const clock = new ManualClock(1_000_000n, 5000);
  const chunks: Chunk[] = [];
  const events: string[] = [];
  const src = new SerialSource({
    backend,
    path: '/dev/ttyACM0',
    info: backend.ports[0],
    baudRate: 115200,
    reconnectMs: 10,
    heartbeatMs: 20,
    maxChunkBytes: 2048,
    clock,
    onEvent: (e) => events.push(e.type),
    ...extra,
  });
  return { src, clock, chunks, events, start: () => src.start((c) => chunks.push(c)) };
}

describe('serial source (no hardware: a fake port)', () => {
  it('opens at the configured baud rate and sends nothing', async () => {
    const backend = new FakeBackend();
    const { src, start } = make(backend);
    await start();
    expect(backend.opened.map((o) => [o.path, o.baudRate])).toEqual([['/dev/ttyACM0', 115200]]);
    expect(backend.allWrites()).toEqual([]);
    expect(src.connected).toBe(true);
    expect(src.describe()).toBe('serial /dev/ttyACM0 @ 115200');
    await src.stop();
    expect(backend.last.closed).toBe(true);
  });

  it('stamps each read with the monotonic and the wall clock at arrival', async () => {
    const backend = new FakeBackend();
    const { src, clock, chunks, start } = make(backend);
    await start();
    const frame = encodePod({ id: 5, battPercent: 87, q: { x: 0, y: 0, z: 0, w: 1 }, count: 1, ms: 2 });
    clock.advanceMs(3);
    backend.last.emit('data', frame);
    clock.advanceMs(7);
    backend.last.emit('data', frame.subarray(0, 9));
    await src.stop();
    const data = chunks.filter((c) => c.bytes.length > 0);
    expect(data.map((c) => [c.bytes.length, c.tArrivalNs, c.tWallMs])).toEqual([
      [16, 4_000_000n, 5003],
      [9, 11_000_000n, 5010],
    ]);
    expect(new Parser({ maxLineBytes: 512, lineStallMs: 2000, maxBufferBytes: 4096 }).feed(data[0])).toHaveLength(1);
  });

  it('passes a large read on in pieces that fit the parser buffer, all with one arrival time', async () => {
    const backend = new FakeBackend();
    const { src, chunks, start } = make(backend);
    await start();
    const frame = encodePod({ id: 1, battPercent: 50, q: { x: 0, y: 0, z: 0, w: 1 }, count: 0, ms: 0 });
    const big = new Uint8Array(16 * 1000);
    for (let i = 0; i < 1000; i++) big.set(frame, i * 16);
    backend.last.emit('data', big);
    await src.stop();
    const data = chunks.filter((c) => c.bytes.length > 0);
    expect(data.map((c) => c.bytes.length)).toEqual([2048, 2048, 2048, 2048, 2048, 2048, 2048, 1664]);
    expect(new Set(data.map((c) => c.tArrivalNs)).size).toBe(1);
    // nothing is shed: all 1000 records survive
    const p = new Parser({ maxLineBytes: 512, lineStallMs: 2000, maxBufferBytes: 4096 });
    let n = 0;
    for (const c of data) n += p.feed(c).length;
    expect(n).toBe(1000);
    expect(p.counters.shedBytes).toBe(0);
  });

  it('sends heartbeats (empty chunks) while no bytes arrive', async () => {
    const backend = new FakeBackend();
    const { src, clock, chunks, start } = make(backend);
    await start();
    clock.advanceMs(25);
    await sleep(40);
    await src.stop();
    const beats = chunks.filter((c) => c.bytes.length === 0);
    expect(beats.length).toBeGreaterThanOrEqual(1);
    expect(beats[0].tArrivalNs).toBe(26_000_000n);
  });

  it('reconnects after an unplug, and the reconnect never sends anything', async () => {
    const backend = new FakeBackend();
    const { src, chunks, events, start } = make(backend);
    await start();
    const first = backend.last;
    // unplug: the port closes, and for a while it cannot be opened
    backend.failOpen = true;
    first.emit('close');
    expect(src.connected).toBe(false);
    await sleep(60);
    expect(backend.opened).toHaveLength(1);
    // plug in again
    backend.failOpen = false;
    await sleep(60);
    expect(backend.opened).toHaveLength(2);
    expect(src.connected).toBe(true);
    expect(src.opens).toBe(2);
    // data flows again
    backend.last.emit('data', Uint8Array.of(1, 2, 3));
    expect(chunks.some((c) => c.bytes.length === 3)).toBe(true);
    // and nothing was ever written, on either port
    expect(backend.allWrites()).toEqual([]);
    expect(events.filter((e) => e === 'open')).toHaveLength(2);
    expect(events).toContain('close');
    expect(events).toContain('retry');
    await src.stop();
  });

  it('finds the hub again when it comes back under another name', async () => {
    const backend = new FakeBackend();
    const { src, start } = make(backend);
    await start();
    backend.ports = [{ path: '/dev/ttyACM1', vendorId: '303a', productId: '1001', serialNumber: 'HUB1' }];
    backend.last.emit('close');
    await sleep(60);
    expect(backend.opened.map((o) => o.path)).toEqual(['/dev/ttyACM0', '/dev/ttyACM1']);
    expect(src.describe()).toContain('/dev/ttyACM1');
    expect(backend.allWrites()).toEqual([]);
    await src.stop();
  });

  it('keeps trying the same name when the ports cannot be listed', async () => {
    const backend = new FakeBackend();
    const { src, start } = make(backend);
    await start();
    backend.list = async () => {
      throw new Error('no listing');
    };
    backend.last.emit('close');
    await sleep(60);
    expect(backend.opened.map((o) => o.path)).toEqual(['/dev/ttyACM0', '/dev/ttyACM0']);
    await src.stop();
  });

  it('writes only what it is handed, and refuses while unplugged', async () => {
    const backend = new FakeBackend();
    const { src, start } = make(backend);
    await start();
    await src.write(Uint8Array.of(0xaa, 0x55, 0xfc, 0x02, 0x00, 0x02));
    expect(backend.allWrites()).toEqual([Uint8Array.of(0xaa, 0x55, 0xfc, 0x02, 0x00, 0x02)]);
    backend.failOpen = true;
    backend.last.emit('close');
    await expect(src.write(Uint8Array.of(1))).rejects.toThrow(/not open/);
    await src.stop();
  });

  it('does not reconnect after stop', async () => {
    const backend = new FakeBackend();
    const { src, start } = make(backend);
    await start();
    const port = backend.last;
    await src.stop();
    port.emit('close');
    await sleep(40);
    expect(backend.opened).toHaveLength(1);
    await src.done;
  });

  it('fails clearly when the first open fails', async () => {
    const backend = new FakeBackend();
    backend.failOpen = true;
    const { start } = make(backend);
    await expect(start()).rejects.toThrow(/cannot open/);
  });
});

describe('choosing the port (brief §2.4)', () => {
  const backend = (ports: PortInfo[]): SerialBackend => ({ list: async () => ports, open: async () => new FakePort() });

  it('recognises the typical names and the Espressif USB vendor id', () => {
    expect(isLikelyHub({ path: '/dev/cu.usbmodem14101' })).toBe(true);
    expect(isLikelyHub({ path: '/dev/ttyACM0' })).toBe(true);
    expect(isLikelyHub({ path: 'COM7', vendorId: '303A' })).toBe(true);
    expect(isLikelyHub({ path: 'COM1' })).toBe(false);
    expect(isLikelyHub({ path: '/dev/cu.Bluetooth-Incoming-Port' })).toBe(false);
    expect(isLikelyHub({ path: '/dev/ttyS0' })).toBe(false);
  });

  it('takes the port asked for, else the remembered one, else the only likely hub', async () => {
    const ports = [{ path: '/dev/ttyS0' }, { path: '/dev/ttyACM0' }, { path: '/dev/ttyACM3' }];
    expect((await choosePort(backend(ports), '/dev/ttyS0', '/dev/ttyACM3')).path).toBe('/dev/ttyS0');
    expect((await choosePort(backend(ports), null, '/dev/ttyACM3')).path).toBe('/dev/ttyACM3');
    expect((await choosePort(backend(ports.slice(0, 2)), null, '/dev/gone')).path).toBe('/dev/ttyACM0');
    expect((await choosePort(backend(ports), '/dev/not-listed', null)).path).toBe('/dev/not-listed');
  });

  it('a port named by hand works even when the ports cannot be listed', async () => {
    const broken: SerialBackend = {
      list: async () => {
        throw new Error('spawn udevadm ENOENT');
      },
      open: async () => new FakePort(),
    };
    expect((await choosePort(broken, '/dev/ttyACM0', null)).path).toBe('/dev/ttyACM0');
    await expect(choosePort(broken, null, null)).rejects.toThrow(/udevadm/);
  });

  it('refuses to guess between two hubs, or with none, and lists the ports', async () => {
    await expect(choosePort(backend([{ path: '/dev/ttyACM0' }, { path: '/dev/ttyACM1' }]), null, null)).rejects.toThrow(
      /more than one port looks like a hub[\s\S]*ttyACM1/,
    );
    await expect(choosePort(backend([{ path: 'COM1' }]), null, null)).rejects.toThrow(/no port looks like a Mesquite hub[\s\S]*COM1/);
    await expect(choosePort(backend([]), null, null)).rejects.toThrow(/\(none\)/);
  });
});
