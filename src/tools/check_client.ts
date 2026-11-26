/**
 * A test client. It subscribes to the bridge like any consumer (OSC over UDP, and the WebSocket /frames path),
 * checks every message it receives, and reports what arrived for each pod.
 *
 * `mesquite-bridge check` runs it from the command line; the walking-skeleton test runs it in-process.
 */
import dgram from 'node:dgram';
import { WebSocket } from 'ws';
import { type OscMessage, decodeOsc } from '../outputs/osc.js';
import { POD_NAMES } from '../protocol/constants.js';

const STATUSES = ['fresh', 'held', 'stale', 'lost'];
const POD_ADDR = /^\/mesquite\/pod\/([A-Za-z]+)\/(quat|raw|state|restart)$/;

export interface Received {
  addr: string;
  args: (number | string | boolean | null)[];
  /** WebSocket only: the arrival time, in nanoseconds. */
  tNs?: bigint;
}

export interface PodSeen {
  quat: number;
  raw: number;
  state: number;
  restart: number;
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Checks one message. Returns a description of what is wrong with it, or null. */
export function checkMessage(m: Received): string | null {
  const pod = POD_ADDR.exec(m.addr);
  if (pod) {
    if (!(POD_NAMES as readonly string[]).includes(pod[1])) return `unknown pod ${pod[1]}`;
    const kind = pod[2];
    if (kind === 'quat' || kind === 'raw') {
      if (m.args.length !== 4 || !m.args.every(isNum)) return `${m.addr}: needs four numbers`;
      const n = Math.hypot(...(m.args as number[]));
      // `quat` is normalised. `raw` is as decoded: unit within the int16 resolution for a binary pod, and only
      // within two decimals for a legacy JSON pod.
      if (Math.abs(n - 1) > (kind === 'raw' ? 2e-2 : 1e-5)) return `${m.addr}: norm ${n}`;
      return null;
    }
    if (kind === 'state') {
      const [status, batt, pps, held] = m.args;
      if (m.args.length !== 4 || typeof status !== 'string' || !STATUSES.includes(status)) return `${m.addr}: bad status`;
      if (!isNum(batt) || !isNum(pps) || !isNum(held)) return `${m.addr}: needs three numbers`;
      if (batt < -1 || batt > 2.55 || pps < 0 || held < 0 || held > 1) return `${m.addr}: out of range`;
      return null;
    }
    return m.args.length === 0 ? null : `${m.addr}: takes no arguments`;
  }
  if (m.addr === '/mesquite/phone/quat') {
    return m.args.length === 4 && m.args.every(isNum) ? null : `${m.addr}: needs four numbers`;
  }
  if (m.addr === '/mesquite/phone/pos') {
    return m.args.length === 3 && m.args.every(isNum) ? null : `${m.addr}: needs three numbers`;
  }
  if (m.addr === '/mesquite/hub/status') {
    return m.args.length === 1 && typeof m.args[0] === 'string' ? null : `${m.addr}: needs one string`;
  }
  if (m.addr === '/mesquite/control/reply') return null;
  return `unexpected address ${m.addr}`;
}

export class Tally {
  readonly pods = new Map<string, PodSeen>();
  readonly problems: string[] = [];
  messages = 0;
  other = new Map<string, number>();

  add(m: Received): void {
    this.messages++;
    const problem = checkMessage(m);
    if (problem) {
      if (this.problems.length < 20) this.problems.push(problem);
      return;
    }
    const pod = POD_ADDR.exec(m.addr);
    if (pod) {
      let p = this.pods.get(pod[1]);
      if (!p) {
        p = { quat: 0, raw: 0, state: 0, restart: 0 };
        this.pods.set(pod[1], p);
      }
      p[pod[2] as keyof PodSeen]++;
    } else {
      this.other.set(m.addr, (this.other.get(m.addr) ?? 0) + 1);
    }
  }

  /** Pods for which quat, raw and state have all arrived. */
  complete(): string[] {
    return [...this.pods].filter(([, p]) => p.quat > 0 && p.raw > 0 && p.state > 0).map(([name]) => name);
  }
}

export class CheckClient {
  readonly osc = new Tally();
  readonly ws = new Tally();
  /** Every message, in order of arrival, when `keep` is on. */
  readonly oscLog: OscMessage[] = [];
  readonly wsLog: Received[] = [];
  private socket: dgram.Socket | null = null;
  private wsClient: WebSocket | null = null;

  constructor(private readonly keep = false) {}

  /** Listens for OSC on a UDP port. Returns the port actually bound. */
  async listenOsc(port: number, host = '127.0.0.1'): Promise<number> {
    const socket = dgram.createSocket('udp4');
    this.socket = socket;
    socket.on('message', (data) => {
      let msgs: OscMessage[];
      try {
        msgs = decodeOsc(data);
      } catch (e) {
        this.osc.messages++;
        this.osc.problems.push(`undecodable OSC packet: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
      for (const m of msgs) {
        if (this.keep) this.oscLog.push(m);
        this.osc.add(m);
      }
    });
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(port, host, () => {
        socket.off('error', reject);
        resolve();
      });
    });
    return socket.address().port;
  }

  /** Connects to the bridge's /frames path. */
  async connectWs(url: string): Promise<void> {
    const ws = new WebSocket(url);
    this.wsClient = ws;
    ws.on('message', (data) => {
      try {
        const o = JSON.parse(data.toString()) as { addr: string; args: (number | string)[]; tNs: string };
        const m: Received = { addr: o.addr, args: o.args, tNs: BigInt(o.tNs) };
        if (this.keep) this.wsLog.push(m);
        this.ws.add(m);
      } catch (e) {
        this.ws.messages++;
        this.ws.problems.push(`undecodable frame: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
  }

  async close(): Promise<void> {
    const socket = this.socket;
    if (socket) await new Promise<void>((r) => socket.close(() => r()));
    this.socket = null;
    const ws = this.wsClient;
    if (ws && ws.readyState !== ws.CLOSED) {
      await new Promise<void>((r) => {
        ws.once('close', () => r());
        ws.close();
      });
    }
    this.wsClient = null;
  }

  report(): string {
    const lines: string[] = [];
    const names = [...new Set([...this.osc.pods.keys(), ...this.ws.pods.keys()])].sort(
      (a, b) => (POD_NAMES as readonly string[]).indexOf(a) - (POD_NAMES as readonly string[]).indexOf(b),
    );
    lines.push('pod             OSC quat   raw  state   WS quat   raw  state');
    for (const n of names) {
      const o = this.osc.pods.get(n) ?? { quat: 0, raw: 0, state: 0, restart: 0 };
      const w = this.ws.pods.get(n) ?? { quat: 0, raw: 0, state: 0, restart: 0 };
      const f = (v: number, width: number): string => String(v).padStart(width);
      lines.push(`${n.padEnd(15)}${f(o.quat, 9)}${f(o.raw, 6)}${f(o.state, 7)}${f(w.quat, 10)}${f(w.raw, 6)}${f(w.state, 7)}`);
    }
    for (const [addr, n] of new Map([...this.osc.other, ...this.ws.other])) lines.push(`${addr}: ${n}`);
    lines.push(`OSC: ${this.osc.messages} messages, ${this.osc.problems.length} problems`);
    lines.push(`WebSocket: ${this.ws.messages} messages, ${this.ws.problems.length} problems`);
    for (const p of [...this.osc.problems, ...this.ws.problems].slice(0, 10)) lines.push(`  problem: ${p}`);
    return lines.join('\n');
  }
}
