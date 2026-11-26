/**
 * S0: the shared types of the pipeline (brief §1.4).
 * The names follow the brief. Every change from it is recorded in docs/DECISIONS.md.
 */

/** A Hamilton quaternion, stored and sent as (x, y, z, w). See src/core/quat.ts for the conventions. */
export type Quat = { x: number; y: number; z: number; w: number };
export type Vec3 = [number, number, number];

/** S1 output: bytes with the time they arrived. An empty chunk is a heartbeat: time passed, no bytes came. */
export interface Chunk {
  bytes: Uint8Array;
  /** Monotonic arrival time. The only clock shared by all pods. */
  tArrivalNs: bigint;
  /** Wall-clock time at arrival, in milliseconds since the Unix epoch. */
  tWallMs: number;
}

/** S1: anything that delivers chunks. */
export interface Source {
  start(onChunk: (c: Chunk) => void): Promise<void>;
  stop(): Promise<void>;
  /** Serial only. Used by the S7 hub commands. */
  write?(bytes: Uint8Array): Promise<void>;
  /** Resolves when a finite source (replay, a timed simulation) has delivered its last chunk. */
  readonly done: Promise<void>;
  /** A short human-readable description, written into the session's meta.json. */
  describe(): string;
}

/** S3 output: one record cut from the stream. `tArrivalNs` is the arrival time of the chunk that completed it. */
export type PodRec = {
  kind: 'pod';
  id: number;
  name: string;
  /** Battery as a fraction, 0–1. −1 for a legacy JSON pod, which sends none. */
  batt: number;
  /** As decoded (int16 / 32767). Not normalised here; S5 normalises. */
  q: Quat;
  count: number;
  ms: number;
  /** A JSON pod line of the older firmware (brief §2.9). */
  legacy?: boolean;
  tArrivalNs: bigint;
};
export type StatusRec = { kind: 'status'; text: string; tArrivalNs: bigint };
export type PhoneRec = { kind: 'phone'; q: Quat; pos?: Vec3; tArrivalNs: bigint };
export type Rec = PodRec | StatusRec | PhoneRec;

export type PodStatus = 'fresh' | 'held' | 'stale' | 'lost';

/** S4 output: a pod record with what the bridge knows about it. */
export interface PodSample {
  rec: PodRec;
  /** Same sensor sample as the previous packet from this pod. */
  held: boolean;
  /** Packets lost in the radio just before this one. */
  gap: number;
  /** A restart of this pod was detected at this packet. */
  restart: boolean;
  status: PodStatus;
}

/** S5 output: a unit quaternion in the app frame (+Y up). */
export interface Oriented {
  name: string;
  qApp: Quat;
  /** The rotation since the zero, in the world frame. Arrives in M3. */
  delta?: Quat;
  tArrivalNs: bigint;
}

/** S6: a filter on rotations. */
export interface Filter {
  reset(): void;
  step(q: Quat, dtS: number): Quat;
}

/** S6 output, S7 input. */
export interface ChannelOut {
  channel: string;
  q: Quat;
  value?: number;
  tArrivalNs: bigint;
}

/** S4: one pod's health at a moment. */
export interface PodHealth {
  id: number;
  name: string;
  status: PodStatus;
  batt: number;
  packetsPerS: number;
  /** Unique sensor samples per second (distinct `ms` values). */
  samplesPerS: number;
  heldFraction: number;
  lossFraction: number;
  /** Totals since the bridge started. */
  packets: number;
  held: number;
  lost: number;
  restarts: number;
  glitches: number;
  lastArrivalNs: bigint;
  legacy: boolean;
}

export interface Health {
  tNs: bigint;
  pods: PodHealth[];
  hub: { lines: number; lastText: string | null; lastArrivalNs: bigint | null };
  phone: { lines: number; lastArrivalNs: bigint | null };
}

/** S7: one published message. `types` is the OSC type-tag string without the comma, e.g. "ffff". */
export interface OutMsg {
  addr: string;
  types: string;
  args: (number | string)[];
  tArrivalNs: bigint;
}

/** S7: anything that takes published messages. `osc` is the message already encoded as an OSC packet. */
export interface Sink {
  publish(msg: OutMsg, osc: Uint8Array): void;
  /** The raw byte stream, unmodified. */
  raw?(chunk: Chunk): void;
  close?(): Promise<void>;
}

/** Thrown by the stubs of stages that a later session implements. */
export class NotImplementedError extends Error {
  constructor(what: string, where: string) {
    super(`${what} is not implemented yet (${where})`);
    this.name = 'NotImplementedError';
  }
}
