/**
 * S7: WebSocket (brief §3.3). One server, three paths:
 *
 *   /frames    JSON messages with the same content as OSC, plus the arrival time:
 *              {"addr":"/mesquite/pod/LeftHand/quat","args":[x,y,z,w],"tNs":"123456789"}
 *   /raw       the raw byte stream, unmodified, as binary messages
 *   /control   the same commands as OSC control: send {"addr":"/mesquite/hub/ping","args":[]},
 *              receive {"reply":"/mesquite/hub/ping","ok":true,"message":"…"}
 */
import type { AddressInfo } from 'node:net';
import { type WebSocket, WebSocketServer } from 'ws';
import type { Chunk, OutMsg, Sink } from '../core/types.js';

export interface ControlRequest {
  addr: string;
  args: (number | string)[];
}
export interface ControlReply {
  reply: string;
  ok: boolean;
  message: string;
}

export function frameJson(msg: OutMsg): string {
  return JSON.stringify({ addr: msg.addr, args: msg.args, tNs: msg.tArrivalNs.toString() });
}

/** A client that reads too slowly is skipped rather than allowed to hold the bridge up. */
const MAX_BUFFERED_BYTES = 4 * 1024 * 1024;

export class WsServer implements Sink {
  private wss: WebSocketServer | null = null;
  private readonly frames = new Set<WebSocket>();
  private readonly raws = new Set<WebSocket>();
  private readonly controls = new Set<WebSocket>();
  dropped = 0;

  constructor(
    private readonly opts: { host: string; port: number },
    private readonly onControl?: (req: ControlRequest) => Promise<ControlReply>,
  ) {}

  get clients(): { frames: number; raw: number; control: number } {
    return { frames: this.frames.size, raw: this.raws.size, control: this.controls.size };
  }

  /** Returns the port actually bound. */
  async start(): Promise<number> {
    const wss = new WebSocketServer({ host: this.opts.host, port: this.opts.port });
    this.wss = wss;
    await new Promise<void>((resolve, reject) => {
      wss.once('listening', resolve);
      wss.once('error', reject);
    });
    wss.on('connection', (ws, req) => {
      const path = (req.url ?? '/').split('?')[0];
      const set = path === '/frames' ? this.frames : path === '/raw' ? this.raws : path === '/control' ? this.controls : null;
      if (!set) {
        ws.close(1008, 'unknown path: use /frames, /raw or /control');
        return;
      }
      set.add(ws);
      ws.on('close', () => set.delete(ws));
      ws.on('error', () => set.delete(ws));
      if (set === this.controls) ws.on('message', (data) => void this.control(ws, data.toString()));
    });
    return (wss.address() as AddressInfo).port;
  }

  private async control(ws: WebSocket, text: string): Promise<void> {
    let reply: ControlReply;
    try {
      const req = JSON.parse(text) as Partial<ControlRequest>;
      if (typeof req.addr !== 'string') throw new Error('a control message needs an "addr"');
      const args = Array.isArray(req.args) ? req.args : [];
      reply = this.onControl
        ? await this.onControl({ addr: req.addr, args })
        : { reply: req.addr, ok: false, message: 'no control handler' };
    } catch (e) {
      reply = { reply: '', ok: false, message: e instanceof Error ? e.message : String(e) };
    }
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(reply));
  }

  private sendAll(set: Set<WebSocket>, data: string | Uint8Array): void {
    for (const ws of set) {
      if (ws.readyState !== ws.OPEN) continue;
      if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
        this.dropped++;
        continue;
      }
      ws.send(data);
    }
  }

  publish(msg: OutMsg): void {
    if (this.frames.size > 0) this.sendAll(this.frames, frameJson(msg));
  }

  raw(chunk: Chunk): void {
    if (this.raws.size > 0 && chunk.bytes.length > 0) this.sendAll(this.raws, chunk.bytes);
  }

  async close(): Promise<void> {
    const wss = this.wss;
    if (!wss) return;
    this.wss = null;
    for (const ws of wss.clients) ws.terminate();
    await new Promise<void>((r) => wss.close(() => r()));
  }
}
