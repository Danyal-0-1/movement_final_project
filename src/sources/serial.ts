/**
 * S1: the serial source, the live hub (brief §2.4).
 *
 * The hub is an ESP32-S3 on native USB. Only one program can open a serial port, so the bridge owns it and every
 * consumer reads from the bridge (rule 0.4).
 *
 * - Every read is stamped with the monotonic clock and the wall clock at arrival.
 * - After an unplug the source reconnects by itself. A reconnect never sends anything (§2.4).
 * - The only bytes this source ever writes are the ones handed to `write()` by the S7 hub commands.
 *
 * The port itself sits behind a small interface, so the logic is tested without hardware.
 */
import { type Clock, systemClock } from '../core/time.js';
import type { Chunk, Source } from '../core/types.js';
import { Deferred, EMPTY, splitChunk } from './source.js';

export interface PortInfo {
  path: string;
  manufacturer?: string;
  serialNumber?: string;
  vendorId?: string;
  productId?: string;
}

export interface SerialPortLike {
  on(event: 'data', cb: (data: Uint8Array) => void): unknown;
  on(event: 'close', cb: () => void): unknown;
  on(event: 'error', cb: (err: Error) => void): unknown;
  write(data: Uint8Array, cb: (err?: Error | null) => void): unknown;
  close(cb?: (err?: Error | null) => void): unknown;
}

export interface SerialBackend {
  list(): Promise<PortInfo[]>;
  open(path: string, baudRate: number): Promise<SerialPortLike>;
}

/** The real backend, on the `serialport` package. Loaded only when a serial port is wanted. */
export async function nodeSerialBackend(): Promise<SerialBackend> {
  const { SerialPort } = await import('serialport');
  return {
    list: async () => {
      try {
        return (await SerialPort.list()) as PortInfo[];
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        throw new Error(`cannot list the serial ports (${why}). Name the port yourself with --port <path>.`, { cause: e });
      }
    },
    open: (path, baudRate) =>
      new Promise((resolve, reject) => {
        const port = new SerialPort({ path, baudRate, autoOpen: false });
        port.open((err) => (err ? reject(err) : resolve(port as unknown as SerialPortLike)));
      }),
  };
}

/** Espressif's USB vendor id, as the native USB of an ESP32-S3 reports it. */
const ESPRESSIF_VID = '303a';

/** Does this look like the hub? Typical names: /dev/cu.usbmodem* (macOS), /dev/ttyACM* (Linux), COM* (Windows). */
export function isLikelyHub(p: PortInfo): boolean {
  if (p.vendorId?.toLowerCase() === ESPRESSIF_VID) return true;
  if (/\/dev\/cu\.usbmodem/.test(p.path) || /\/dev\/ttyACM\d+$/.test(p.path)) return true;
  // On Windows every port is COMn, so the name says nothing: ask for the USB vendor instead.
  return false;
}

/**
 * Picks the port: the one asked for, else the remembered one if it is present, else the only likely hub.
 * Throws with the list of ports when the choice is not clear.
 */
export async function choosePort(backend: SerialBackend, wanted: string | null, remembered: string | null): Promise<PortInfo> {
  let ports: PortInfo[];
  try {
    ports = await backend.list();
  } catch (e) {
    // The listing is only needed to choose a port. A port named by hand does not need it.
    if (wanted) return { path: wanted };
    throw e;
  }
  const listing = ports.length ? ports.map((p) => `  ${p.path}${isLikelyHub(p) ? '  (looks like a hub)' : ''}`).join('\n') : '  (none)';
  if (wanted) {
    return ports.find((p) => p.path === wanted) ?? { path: wanted };
  }
  if (remembered) {
    const r = ports.find((p) => p.path === remembered);
    if (r) return r;
  }
  const likely = ports.filter(isLikelyHub);
  if (likely.length === 1) return likely[0];
  throw new Error(
    `${likely.length === 0 ? 'no port looks like a Mesquite hub' : 'more than one port looks like a hub'}; ` +
      `choose one with --port <path>. Ports:\n${listing}`,
  );
}

export type SerialEvent =
  | { type: 'open'; path: string }
  | { type: 'close'; path: string }
  | { type: 'error'; message: string }
  | { type: 'retry'; path: string };

export interface SerialOptions {
  backend: SerialBackend;
  path: string;
  baudRate: number;
  reconnectMs: number;
  heartbeatMs: number;
  maxChunkBytes: number;
  clock?: Clock;
  onEvent?: (e: SerialEvent) => void;
  /** What the port reported when it was chosen; used to find it again if its name changes after a replug. */
  info?: PortInfo;
}

export class SerialSource implements Source {
  private port: SerialPortLike | null = null;
  private onChunk: ((c: Chunk) => void) | null = null;
  private stopped = false;
  private retry: NodeJS.Timeout | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private lastChunkNs = 0n;
  private path: string;
  private readonly clock: Clock;
  private readonly finished = new Deferred();
  /** How many times the port was opened. */
  opens = 0;

  constructor(private readonly opts: SerialOptions) {
    this.path = opts.path;
    this.clock = opts.clock ?? systemClock;
  }

  get done(): Promise<void> {
    return this.finished.promise;
  }

  get connected(): boolean {
    return this.port !== null;
  }

  describe(): string {
    return `serial ${this.path} @ ${this.opts.baudRate}`;
  }

  /** Opens the port. The first open must succeed; after that the source reconnects by itself. */
  async start(onChunk: (c: Chunk) => void): Promise<void> {
    this.onChunk = onChunk;
    await this.open();
    this.lastChunkNs = this.clock.nowNs();
    this.heartbeat = setInterval(() => {
      if (this.stopped) return;
      const now = this.clock.nowNs();
      if (Number(now - this.lastChunkNs) / 1e6 >= this.opts.heartbeatMs) {
        this.lastChunkNs = now;
        this.onChunk?.({ bytes: EMPTY, tArrivalNs: now, tWallMs: this.clock.wallMs() });
      }
    }, Math.max(1, Math.round(this.opts.heartbeatMs / 2)));
  }

  private async open(): Promise<void> {
    const port = await this.opts.backend.open(this.path, this.opts.baudRate);
    if (this.stopped) {
      port.close();
      return;
    }
    this.port = port;
    this.opens++;
    this.opts.onEvent?.({ type: 'open', path: this.path });
    port.on('data', (data) => {
      // Stamp at once: the arrival time is the only clock all pods share.
      const now = this.clock.nowNs();
      const wall = this.clock.wallMs();
      this.lastChunkNs = now;
      for (const c of splitChunk(data, now, wall, this.opts.maxChunkBytes)) this.onChunk?.(c);
    });
    port.on('error', (err) => {
      this.opts.onEvent?.({ type: 'error', message: err.message });
    });
    port.on('close', () => {
      if (this.port !== port) return;
      this.port = null;
      this.opts.onEvent?.({ type: 'close', path: this.path });
      this.scheduleReconnect();
    });
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.retry) return;
    this.retry = setTimeout(() => {
      this.retry = null;
      void this.reconnect();
    }, this.opts.reconnectMs);
  }

  /** Opens the port again. Nothing is written: a reconnect never sends any command. */
  private async reconnect(): Promise<void> {
    if (this.stopped) return;
    this.opts.onEvent?.({ type: 'retry', path: this.path });
    try {
      await this.relocate();
      await this.open();
    } catch {
      this.scheduleReconnect();
    }
  }

  /** After a replug the same hub may come back under another name (Linux: ttyACM0 → ttyACM1). */
  private async relocate(): Promise<void> {
    const info = this.opts.info;
    if (!info?.serialNumber) return;
    let ports: PortInfo[];
    try {
      ports = await this.opts.backend.list();
    } catch {
      return; // cannot list: try the same name again
    }
    if (ports.some((p) => p.path === this.path)) return;
    const same = ports.filter((p) => p.serialNumber === info.serialNumber && p.vendorId === info.vendorId);
    if (same.length === 1) this.path = same[0].path;
  }

  /** Used only by the S7 hub commands. */
  async write(bytes: Uint8Array): Promise<void> {
    const port = this.port;
    if (!port) throw new Error('the serial port is not open');
    await new Promise<void>((resolve, reject) => {
      port.write(bytes, (err) => (err ? reject(err) : resolve()));
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.retry = null;
    this.heartbeat = null;
    const port = this.port;
    this.port = null;
    if (port) await new Promise<void>((r) => port.close(() => r()));
    if (!this.finished.settled) this.finished.resolve();
  }
}
