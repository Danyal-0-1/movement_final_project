/**
 * S0: the shared types of the pipeline (brief §1.4).
 * The names follow the brief. Every change from it is recorded in docs/DECISIONS.md (D-03 for session 1,
 * D-24 for step 2). The step-2 contract is written out in docs/STEP2_INTERFACES.md.
 *
 * Units: radians and seconds inside the bridge. A name that carries another unit says so (`…Deg`, `…Ms`, `…Ns`, `…Hz`).
 */

/** A Hamilton quaternion, stored and sent as (x, y, z, w). See src/core/quat.ts for the conventions. */
export type Quat = { x: number; y: number; z: number; w: number };
export type Vec3 = [number, number, number];
/** Three rows of three numbers. `m[i][j]` is row i, column j; it acts on a column vector: (M·v)ᵢ = Σⱼ m[i][j]·vⱼ. */
export type Mat3 = [Vec3, Vec3, Vec3];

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
  /**
   * S4 holds this packet as a suspect: its counters jumped while its orientation is not near identity. The next
   * packet decides between a restart (flagged there) and a corrupt packet (a glitch). Not a measurement (D-25).
   */
  suspect?: boolean;
  status: PodStatus;
}

/** Where an interval on the sample timeline came from. */
export type DtSource =
  /** The pod's own decode clock (`ms`), unwrapped and checked against the arrival clock. */
  | 'pod-ms'
  /** The arrival clock. A fallback: a legacy JSON pod, or a pod clock that failed its check. */
  | 'arrival'
  /** No interval: the first packet of a boot epoch, or a held frame. */
  | 'none';

/**
 * S4b output (step 2): where a packet sits on its pod's sample timeline. Filters take their Δt from here.
 * Scheduling, replay and output age use the arrival timeline (`tArrivalNs`) instead. See D-25.
 */
export interface SampleTiming {
  /** The pod's boot epoch: 0 when the pod is first seen, +1 at every detected restart. */
  epoch: number;
  /**
   * This packet is a new measurement. False for a held frame, a suspect packet, and a binary packet whose `ms` is a
   * duplicate, out of order, or contradicted by the arrival clock (docs/STEP2_INTERFACES.md §2).
   */
  fresh: boolean;
  /**
   * Seconds on this pod's sample timeline, counted from the first packet of the epoch (which is 0).
   * It advances by `dtS` at every fresh sample and stands still otherwise. Never decreases within an epoch.
   */
  tSampleS: number;
  /**
   * Seconds since this pod's previous fresh sample in the same epoch.
   * null at the first packet of an epoch (no interval exists). 0 when `fresh` is false.
   * A channel never passes this on: it measures its own Δt from `tSampleS` (§5).
   */
  dtS: number | null;
  dtSource: DtSource;
}

/** S5, first half: a unit quaternion in the app frame (+Y up), after the frame map of brief §2.7. */
export interface Mapped {
  name: string;
  qApp: Quat;
  tArrivalNs: bigint;
}

/**
 * The state of a reference (a zero, or a heading registration).
 * - `ok`: captured and valid.
 * - `none`: never captured.
 * - `recal`: it was captured, and a restart of the pod made it invalid. Recalibration is required.
 */
export type RefState = 'ok' | 'none' | 'recal';

/** What S6 needs to know about a pod's calibration at one sample. */
export interface CalInfo {
  /** The pod's boot epoch (as in SampleTiming). */
  epoch: number;
  /**
   * Increases whenever the frame the pod's samples are expressed in changes: a registration applied or cleared,
   * a restart. A channel resets its filter and its buffers when this changes.
   */
  frameGen: number;
  /** Increases whenever the pod's default zero changes: captured, cleared or invalidated. */
  zeroGen: number;
  registration: RefState;
  zero: RefState;
}

/** S5 output: a pod sample, mapped, registered, and (when the pod has a zero) as a delta. */
export interface Oriented extends Mapped {
  /** K ⊗ qApp: after heading registration. Equal to qApp while the pod is not registered. */
  qReg: Quat;
  /** D = qReg ⊗ qZero⁻¹: the rotation since the pod's default zero, in the registered world frame. Absent without a valid zero. */
  delta?: Quat;
  cal: CalInfo;
}

/** S6: the four rotation filters (brief §3.5). Deadband and hold guard are modifiers of a channel, not kinds. */
export const FILTER_KINDS = ['none', 'slerp', 'oneeuro', 'kalman'] as const;
export type FilterKind = (typeof FILTER_KINDS)[number];

/**
 * S6: the parameters of each filter kind, in the order a control message gives them
 * (`/mesquite/channel/<name>/filter oneeuro 1.0 0.02`). Units are in the names; see docs/FILTERS.md.
 */
export const FILTER_PARAMS = {
  none: [],
  slerp: ['tauS'],
  oneeuro: ['minCutoffHz', 'beta', 'dCutoffHz'],
  kalman: ['measNoiseRad', 'accelNoiseRadS2RtHz', 'maxPredictS', 'initAngleSigmaRad', 'initRateSigmaRadS', 'innovationGateRad'],
} as const satisfies Record<FilterKind, readonly string[]>;

/** S6: one input to a rotation filter. */
export interface FilterInput {
  /** A unit quaternion: the channel's calibrated orientation (absolute, or the delta since its zero). q and −q are the same input. */
  q: Quat;
  /**
   * Seconds since the previous input with `fresh: true` that this filter was given.
   * null: no interval is defined (the first fresh input after a reset).
   */
  dtS: number | null;
  /** false: a held or duplicate frame. It causes no measurement update and no new velocity estimate. */
  fresh: boolean;
}

/**
 * What a filter did with an input.
 * - `init`: it had no state; it took the input as its estimate.
 * - `update`: a normal step.
 * - `hold`: nothing was updated (a held frame, or a Δt below the allowed range).
 * - `reinit`: the Δt was above the allowed range; the state was dropped and the input taken as the estimate.
 */
export type FilterAction = 'init' | 'update' | 'hold' | 'reinit';

/** S6: a filter's estimate. */
export interface FilterResult {
  /** A unit quaternion. */
  q: Quat;
  /** Angular velocity in rad/s, as a vector in the frame q is expressed in (the world side), when the filter estimates it. */
  omega?: Vec3;
  action: FilterAction;
}

/** S6: a prediction read from a copy of the filter's state. */
export interface FilterPrediction {
  q: Quat;
  omega?: Vec3;
  /** The horizon asked for was beyond the filter's maximum; the prediction is for the maximum instead. */
  clamped: boolean;
}

/** S6: a stateful filter on rotations. One instance per channel. */
export interface Filter {
  readonly kind: FilterKind;
  /** Drops all state. The next fresh input is taken as the estimate (`init`). */
  reset(): void;
  step(input: FilterInput): FilterResult;
  /**
   * The estimate `aheadS` seconds after the last update. It reads a copy of the state and never changes the filter.
   * A filter without a motion model returns its current estimate. null while the filter has no state.
   */
  predict(aheadS: number): FilterPrediction | null;
}

/** S6: a channel's filter settings. */
export interface FilterSpec {
  kind: FilterKind;
  /** Parameters of the kind, by name; a missing one takes its default from the configuration (`filters.<kind>`). */
  params: Record<string, number>;
  /** Output deadband, radians of geodesic angle. 0 is off. */
  deadbandRad: number;
  /** Keep held frames out of the measurement update and the velocity estimate. */
  holdGuard: boolean;
}

/** S6: which part of a rotation a mapping keeps. The axis is a unit vector in the frame the rotation acts in. */
export type RotationPart = { kind: 'full' } | { kind: 'twist'; axis: Vec3 } | { kind: 'swing'; axis: Vec3 };

export const VALUE_KINDS = ['twist', 'tilt', 'speed', 'energy'] as const;
export type ValueKind = (typeof VALUE_KINDS)[number];

/** S6: a number derived from a channel, for sound or controls. */
export interface ValueSpec {
  kind: ValueKind;
  /** twist: the axis of the twist. tilt: the axis whose lean is measured. Unused by speed and energy. Unit length. */
  axis: Vec3;
  /** The input that maps to 0, in the kind's own unit (rad, rad/s, or (rad/s)²). */
  min: number;
  /** The input that maps to `scale`. */
  max: number;
  /** The top of the output range: 1 for 0–1, 127 for 0–127. */
  scale: 1 | 127;
}

/** S6: the per-object mapping, applied in this order: invert → part → gain → clamp → offset. */
export interface MappingSpec {
  invert: boolean;
  part: RotationPart;
  /** The rotation angle is multiplied by this: Exp(g · Log(D)). */
  gain: number;
  /** The largest rotation angle, radians. null is off. */
  clampRad: number | null;
  /** A fixed unit quaternion composed last. See D-28 for the side it is composed on. */
  offset: Quat;
  value: ValueSpec | null;
}

/** S6/S7: when a channel publishes. */
export type TimingSpec =
  | { kind: 'on-arrival' }
  | {
      kind: 'fixed';
      rateHz: number;
      /** interpolate: the pose at (tick − delayS), between two buffered poses. predict: the filter's prediction at the tick. */
      method: 'interpolate' | 'predict';
      delayS: number;
      maxPredictS: number;
    };

export type ChannelMode = 'absolute' | 'delta';
export type ZeroSource = 'pod' | 'own';

/** S6: everything that defines a named channel. */
export interface ChannelSpec {
  name: string;
  pod: string;
  mode: ChannelMode;
  /** A delta channel uses the pod's default zero, or a zero of its own. */
  zeroSource: ZeroSource;
  filter: FilterSpec;
  mapping: MappingSpec;
  timing: TimingSpec;
}

/**
 * S6 output, S7 input. The pipeline routes by `kind`, never by name: channel names and pod names are separate
 * namespaces, and a channel may be called like a pod.
 */
export interface ChannelOut {
  /** 'pod': the pod's own stream, /mesquite/pod/<channel>/quat. 'channel': a named channel, /mesquite/channel/<channel>/quat and /value. */
  kind: 'pod' | 'channel';
  /** The pod name (kind 'pod') or the channel name (kind 'channel'). */
  channel: string;
  q: Quat;
  value?: number;
  /** on-arrival: the arrival time of the packet. fixed-rate: the grid time of the tick. */
  tArrivalNs: bigint;
  /** fixed-rate only: the time the pose is an estimate for, on the arrival timeline. */
  tEstimateNs?: bigint;
  /** false: the pose is a held one, because no valid estimate exists (stale input, horizon exhausted, no bracketing samples). */
  valid?: boolean;
  /** For scoring and diagnostics, never published: the boot epoch and sample time of the newest sample used, and the filter's action. */
  epoch?: number;
  tSampleS?: number;
  action?: FilterAction;
}

/** S6: what /mesquite/channel/<name>/state reports, `ssssf` (docs/STEP2_INTERFACES.md §9). */
export interface ChannelState {
  channel: string;
  pod: string;
  /** The pod's status; `lost` for a pod never seen; `stale` while the channel's newest output had valid: false. */
  status: PodStatus;
  /** The channel's effective zero: ok, none or recal; `off` in absolute mode. */
  zero: RefState | 'off';
  /** The pod's heading registration: ok, none or recal. */
  registration: RefState;
  filter: FilterKind;
  /** Seconds since the pod's newest fresh sample in its current epoch; −1 when there is none. */
  ageS: number;
}

/** S6/S7: one row of /mesquite/channel/list. */
export interface ChannelSummary {
  name: string;
  pod: string;
  mode: ChannelMode;
}

/** S6/S7: the reply data of /mesquite/channel/<name>/info. Angles in radians, as in ChannelSpec. */
export interface ChannelInfo {
  spec: ChannelSpec;
  state: ChannelState;
}

/**
 * S7: a control command, after parsing and validation of its shape. OSC and WebSocket both produce these, and one
 * handler applies them (D-30). Angles are radians here; the wire uses degrees where docs/PROTOCOL.md says so.
 */
export type Command =
  | { op: 'hub.ping' }
  | { op: 'channel.create'; name: string; pod: string; mode: ChannelMode | null }
  | { op: 'channel.delete'; name: string }
  | { op: 'channel.list' }
  | { op: 'channel.info'; name: string }
  | { op: 'channel.pod'; name: string; pod: string }
  | { op: 'channel.mode'; name: string; mode: ChannelMode }
  | { op: 'channel.zero'; name: string }
  | { op: 'channel.zero-source'; name: string; source: ZeroSource }
  | { op: 'channel.filter'; name: string; kind: FilterKind; params: Record<string, number> }
  | { op: 'channel.deadband'; name: string; deadbandRad: number }
  | { op: 'channel.hold-guard'; name: string; on: boolean }
  | { op: 'channel.gain'; name: string; gain: number }
  | { op: 'channel.part'; name: string; part: RotationPart }
  | { op: 'channel.invert'; name: string; on: boolean }
  | { op: 'channel.clamp'; name: string; clampRad: number | null }
  | { op: 'channel.offset'; name: string; q: Quat }
  | { op: 'channel.value'; name: string; value: ValueSpec | null }
  | { op: 'channel.timing'; name: string; timing: TimingSpec }
  | { op: 'pod.zero'; pod: string }
  | { op: 'zero.all' }
  | { op: 'register.box'; reference: string | null; pods: string[] | null }
  | { op: 'register.clear' };

/** S7: every command but hub.ping waits in the queue and is applied at a chunk boundary (§6). */
export type QueuedCommand = Exclude<Command, { op: 'hub.ping' }>;

/** S7: the outcome of parsing a control message. */
export type ParsedCommand = { ok: true; command: Command } | { ok: false; error: string };

/** S7: one argument of a control message, as OSC (i f d h s T F N) or JSON delivers it. */
export type ControlArg = number | string | boolean | null;

/**
 * S7: where a command came from. Only 'osc' and 'ws' are a person (or their program) acting now; only they may run
 * hub.ping. 'script' is config control.script; 'replay' is a control.csv row (§6).
 */
export type ControlOrigin = 'osc' | 'ws' | 'script' | 'replay';

/** S7: the answer to one control command. */
export interface ControlReply {
  /** The address of the command answered. */
  command: string;
  ok: boolean;
  message: string;
  /** info: ChannelInfo. list: ChannelSummary[]. Sent as "data" on the WebSocket; over OSC see §6. */
  data?: ChannelInfo | ChannelSummary[];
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
