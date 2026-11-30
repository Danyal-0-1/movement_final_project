/**
 * S0: configuration.
 *
 * Every default lives in config/default.yaml. A user file and `--set path=value` overrides are merged on top.
 * The resolved configuration and its hash are written into every session (brief §3.1).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { FILTER_KINDS, type Vec3 } from './types.js';
import { ROOT } from './version.js';

export type SimMotion =
  | { kind: 'still' }
  | { kind: 'swing'; axis: Vec3; amplitudeDeg: number; periodS: number; phaseDeg?: number }
  | { kind: 'turn'; axis: Vec3; rateDegPerS: number }
  /**
   * Still until `atS`, then turned by `angleDeg` (0 < |angleDeg| < 180) about `axis`, at once (step 2, D-38).
   * With `periodS`: a square wave from `atS` on, turned for the first half of every period, at rest for the second.
   */
  | { kind: 'step'; axis: Vec3; angleDeg: number; atS: number; periodS?: number }
  /** Each pose held for `holdS` seconds, jumping from one to the next; after the last, `loop` starts again (D-38). */
  | { kind: 'sequence'; holdS: number; poses: { axis: Vec3; angleDeg: number }[]; loop?: boolean }
  | { kind: 'csv'; path: string; loop?: boolean };

export interface SimPodConfig {
  id: number;
  motion?: SimMotion;
  /** The pod's rest orientation (x, y, z, w) in the pod frame. The motion is applied in the pod's own axes. */
  orientation?: [number, number, number, number];
  driftDegPerMin?: number;
  noiseDegRms?: number;
  lossPercent?: number;
  sensorDropout?: number;
  /** The packet counter at the start, 0..65535. Unset: random. Set it near 65535 to plant a wrap (D-38). */
  startCount?: number;
  /** The low 16 bits of the pod's millisecond clock at the start, 0..65535. Unset: random (D-38). */
  startMs?: number;
}

/** The sensor of one pod decodes nothing for a while; its radio keeps sending. That plants a run of held frames (D-38). */
export interface SimStall {
  id: number;
  atS: number;
  durationS: number;
}

export interface SimRestart {
  id: number;
  atS: number;
  offlineS?: number;
}

export interface SimulatorConfig {
  seed: number;
  startWallMs: number | null;
  chunkMs: number;
  splitProb: number;
  radioLatencyMs: number;
  radioJitterMs: number;
  sensorHz: number;
  txHz: number;
  sensorDropout: number;
  lossPercent: number;
  noiseDegRms: number;
  driftDegPerMin: number;
  warmupDriftDegPerMin: number;
  warmupTauS: number;
  restartTauS: number;
  restartOfflineS: number;
  battery: { startPercent: number; decayPercentPerHour: number };
  hubStatus: { enabled: boolean };
  phone: { enabled: boolean; hz: number; position: boolean };
  pods: SimPodConfig[] | null;
  restarts: SimRestart[];
  stalls: SimStall[];
}

export interface RestartConfig {
  nominalTxHz: number;
  countTolFraction: number;
  countTolPackets: number;
  msTolMs: number;
  msTolFraction: number;
  /** A packet may arrive this much later than its `ms` implies (a host or USB stall) without being a jump (D-25). */
  maxDelayMs: number;
  identityDeg: number;
}

export interface PodOrientConfig {
  conjugate?: boolean;
  map?: number[][];
}

/** S5: the still window that a zero and a box registration are taken from (D-26). */
export interface CalibrationConfig {
  /** How far back the still window reaches, seconds. */
  windowS: number;
  /** The fewest fresh samples a still window may hold. */
  minSamples: number;
  /** The newest fresh sample must be at most this old, seconds. */
  maxAgeS: number;
  /** Still: every sample of the window is within this angle of the window's representative, degrees. */
  stillDeg: number;
  /** A zero taken while the pod moves: false uses the newest sample and says so; true refuses. */
  zeroRequireStill: boolean;
  /** Registration is refused when a pod's "up" differs from the reference pod's by more than this, degrees (the twist is then ill-defined). */
  maxTiltDeg: number;
  /** The smallest eigenvalue gap (0..1) of the quaternion average that a reference is accepted with. */
  minConcentration: number;
}

/** S6: the error-state Kalman filter (D-34). */
export interface KalmanConfig {
  /** σ of the attitude measurement, radians per axis. R = σ²·I (rad²). */
  measNoiseRad: number;
  /** √ of the power spectral density of the angular-acceleration noise, (rad/s²)/√Hz. Q is built from its square (rad²/s³). */
  accelNoiseRadS2RtHz: number;
  /** σ of the attitude error at initialisation, radians per axis. */
  initAngleSigmaRad: number;
  /** σ of the angular velocity at initialisation, rad/s per axis. */
  initRateSigmaRadS: number;
  /**
   * The longest propagation without a measurement, seconds. A longer gap between fresh inputs is a reinit, and
   * predict() clamps at it. Must not exceed filters.dt.maxS (D-34).
   */
  maxPredictS: number;
  /** An innovation (attitude residual) larger than this angle, radians, is a reinit rather than an update (D-34). */
  innovationGateRad: number;
}

/** S6: defaults and ranges of the scalar values (D-29). */
export interface ValueConfig {
  /** The angular speed that maps to the top of the range, rad/s. */
  speedMaxRadS: number;
  /** Energy is the squared angular speed smoothed with this time constant, seconds. */
  energyTauS: number;
  /** The energy that maps to the top of the range, (rad/s)². */
  energyMaxRad2S2: number;
}

/** S7: the ranges a control command's numbers must lie in (D-30). */
export interface ControlLimits {
  nameMaxLength: number;
  gainMax: number;
  rateHzMin: number;
  rateHzMax: number;
  delaySMax: number;
  maxPredictSMax: number;
  tauSMin: number;
  tauSMax: number;
  cutoffHzMin: number;
  cutoffHzMax: number;
  betaMax: number;
}

/** S7: one scripted control message (D-31). `msg` is an address followed by its arguments. */
export interface ScriptedControl {
  /** Seconds after the first chunk. The message is applied at the first chunk that arrives at or after this time. */
  atS: number;
  msg: (string | number)[];
}

export interface Config {
  serial: { path: string | null; baudRate: number; reconnectMs: number; maxChunkBytes: number };
  sources: { heartbeatMs: number };
  log: { dir: string; fsyncMs: number };
  parser: { maxLineBytes: number; lineStallMs: number; maxBufferBytes: number };
  state: {
    freshMs: number;
    staleMs: number;
    lostMs: number;
    rateWindowS: number;
    publishMs: number;
    restart: RestartConfig;
  };
  orient: {
    podToApp: number[][];
    pods: Record<string, PodOrientConfig>;
    phone: { halfTurnY: boolean };
  };
  calibration: CalibrationConfig;
  channels: { defaultFilter: string; maxChannels: number; value: ValueConfig };
  filters: {
    slerp: { tauS: number };
    oneeuro: { minCutoffHz: number; beta: number; dCutoffHz: number };
    kalman: KalmanConfig;
    deadband: { angleDeg: number };
    holdGuard: boolean;
    /** A filter's Δt must lie in this range: below it the sample is held, above it the filter starts again (D-32). */
    dt: { minS: number; maxS: number };
  };
  osc: { targets: { host: string; port: number }[]; controlHost: string; controlPort: number };
  ws: { host: string; port: number };
  output: {
    /** The timing of a channel that has not been given one. Only `on-arrival`; a channel is switched to fixed-rate by a control message. */
    timing: string;
    /** The defaults of a channel switched to fixed-rate output (D-37). */
    fixed: { rateHz: number; method: string; delayS: number; maxPredictS: number; bufferS: number; maxGapS: number };
  };
  control: { script: ScriptedControl[]; maxQueue: number; limits: ControlLimits };
  simulator: SimulatorConfig;
}

export const DEFAULT_CONFIG_PATH = ROOT + 'config/default.yaml';

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Objects merge key by key. Everything else, arrays included, is replaced. */
export function deepMerge<T>(base: T, over: unknown, path = ''): T {
  if (!isPlainObject(base) || !isPlainObject(over)) return over as T;
  const out: Record<string, unknown> = { ...base };
  const freeForm = Object.keys(base).length === 0;
  for (const [k, v] of Object.entries(over)) {
    if (!freeForm && !(k in base)) {
      throw new Error(`unknown configuration key: ${path}${k}`);
    }
    out[k] = k in base ? deepMerge((base as Record<string, unknown>)[k], v, `${path}${k}.`) : v;
  }
  return out as T;
}

/** Applies one `path=value` override. Path segments are separated by dots; a number indexes a list. */
export function applySet(config: unknown, assignment: string): void {
  const eq = assignment.indexOf('=');
  if (eq < 1) throw new Error(`--set needs path=value, got: ${assignment}`);
  const path = assignment.slice(0, eq).split('.');
  const value: unknown = parseYaml(assignment.slice(eq + 1));
  let node = config as Record<string, unknown>;
  for (let i = 0; i < path.length - 1; i++) {
    const next = node[path[i]];
    if (typeof next !== 'object' || next === null) {
      throw new Error(`unknown configuration key: ${path.slice(0, i + 1).join('.')}`);
    }
    node = next as Record<string, unknown>;
  }
  const last = path[path.length - 1];
  const freeForm = isPlainObject(node) && Object.keys(node).length === 0;
  if (!(last in node) && !freeForm && !Array.isArray(node)) {
    throw new Error(`unknown configuration key: ${path.join('.')}`);
  }
  node[last] = value;
}

/** JSON with the keys of every object sorted, so that equal configurations give equal text. */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (isPlainObject(v)) {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v as Json);
}

export function hashConfig(config: Config): string {
  return createHash('sha256').update(stableStringify(config)).digest('hex');
}

function positive(config: unknown, paths: string[]): void {
  for (const p of paths) {
    let v: unknown = config;
    for (const k of p.split('.')) v = (v as Record<string, unknown>)[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      throw new Error(`configuration: ${p} must be a positive number, got ${JSON.stringify(v)}`);
    }
  }
}

function port(name: string, v: unknown): void {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 65535) {
    throw new Error(`configuration: ${name} must be a port number, got ${JSON.stringify(v)}`);
  }
}

export function validateConfig(c: Config): void {
  positive(c, [
    'serial.baudRate',
    'serial.reconnectMs',
    'serial.maxChunkBytes',
    'sources.heartbeatMs',
    'log.fsyncMs',
    'parser.maxLineBytes',
    'parser.lineStallMs',
    'parser.maxBufferBytes',
    'state.freshMs',
    'state.staleMs',
    'state.lostMs',
    'state.rateWindowS',
    'state.publishMs',
    'state.restart.nominalTxHz',
    'state.restart.msTolMs',
    'state.restart.identityDeg',
    'simulator.chunkMs',
    'simulator.sensorHz',
    'simulator.txHz',
    'simulator.restartTauS',
    'simulator.phone.hz',
    'calibration.windowS',
    'calibration.minSamples',
    'calibration.maxAgeS',
    'calibration.stillDeg',
    'calibration.maxTiltDeg',
    'channels.maxChannels',
    'channels.value.speedMaxRadS',
    'channels.value.energyTauS',
    'channels.value.energyMaxRad2S2',
    'filters.slerp.tauS',
    'filters.oneeuro.minCutoffHz',
    'filters.oneeuro.dCutoffHz',
    'filters.kalman.measNoiseRad',
    'filters.kalman.accelNoiseRadS2RtHz',
    'filters.kalman.initAngleSigmaRad',
    'filters.kalman.initRateSigmaRadS',
    'filters.kalman.maxPredictS',
    'filters.kalman.innovationGateRad',
    'filters.dt.minS',
    'filters.dt.maxS',
    'output.fixed.rateHz',
    'output.fixed.bufferS',
    'output.fixed.maxGapS',
    'control.maxQueue',
    'state.restart.maxDelayMs',
    ...Object.keys(c.control.limits).map((k) => `control.limits.${k}`),
  ]);
  if (!(c.filters.dt.minS < c.filters.dt.maxS)) throw new Error('configuration: filters needs dt.minS < dt.maxS');
  if (!(c.filters.kalman.maxPredictS <= c.filters.dt.maxS)) {
    throw new Error('configuration: filters.kalman.maxPredictS must not exceed filters.dt.maxS');
  }
  const L = c.control.limits;
  if (!(L.rateHzMin < L.rateHzMax && L.tauSMin < L.tauSMax && L.cutoffHzMin < L.cutoffHzMax)) {
    throw new Error('configuration: control.limits needs rateHzMin < rateHzMax, tauSMin < tauSMax, cutoffHzMin < cutoffHzMax');
  }
  integer('control.limits.nameMaxLength', L.nameMaxLength, 1, 64);
  integer('channels.maxChannels', c.channels.maxChannels, 1, 256);
  integer('control.maxQueue', c.control.maxQueue, 1, 65536);
  integer('calibration.minSamples', c.calibration.minSamples, 1, 10000);
  for (const t of c.osc.targets ?? []) {
    if (t?.port === c.osc.controlPort && t?.host === c.osc.controlHost) {
      throw new Error('configuration: an OSC target must not be the control port itself');
    }
  }
  if (!(c.filters.oneeuro.beta >= 0)) throw new Error('configuration: filters.oneeuro.beta must not be negative');
  if (!(c.filters.deadband.angleDeg >= 0)) throw new Error('configuration: filters.deadband.angleDeg must not be negative');
  if (!(c.calibration.minConcentration >= 0 && c.calibration.minConcentration <= 1)) {
    throw new Error('configuration: calibration.minConcentration must lie in 0..1');
  }
  if (!['interpolate', 'predict'].includes(c.output.fixed.method)) {
    throw new Error(`configuration: output.fixed.method must be interpolate or predict, got "${c.output.fixed.method}"`);
  }
  if (!(c.output.fixed.delayS >= 0) || !(c.output.fixed.maxPredictS >= 0)) {
    throw new Error('configuration: output.fixed.delayS and maxPredictS must not be negative');
  }
  if (!Array.isArray(c.control.script)) throw new Error('configuration: control.script must be a list');
  for (const e of c.control.script) {
    const ok =
      typeof e?.atS === 'number' &&
      Number.isFinite(e.atS) &&
      e.atS >= 0 &&
      Array.isArray(e.msg) &&
      typeof e.msg[0] === 'string' &&
      e.msg.every((a) => typeof a === 'string' || (typeof a === 'number' && Number.isFinite(a)));
    if (!ok) throw new Error('configuration: every control.script entry is { atS: seconds, msg: [address, arguments…] }');
    if ((e.msg[0] as string).startsWith('/mesquite/hub/')) {
      throw new Error('configuration: control.script cannot hold hub commands; they are human actions');
    }
  }
  if (!(c.state.freshMs <= c.state.staleMs && c.state.staleMs < c.state.lostMs)) {
    throw new Error('configuration: state needs freshMs <= staleMs < lostMs');
  }
  if (c.serial.maxChunkBytes + c.parser.maxLineBytes > c.parser.maxBufferBytes) {
    throw new Error('configuration: serial.maxChunkBytes + parser.maxLineBytes must fit in parser.maxBufferBytes');
  }
  port('osc.controlPort', c.osc.controlPort);
  port('ws.port', c.ws.port);
  if (!Array.isArray(c.osc.targets)) throw new Error('configuration: osc.targets must be a list');
  for (const t of c.osc.targets) {
    if (typeof t?.host !== 'string') throw new Error('configuration: every osc target needs a host');
    port('osc.targets[].port', t.port);
  }
  if (c.output.timing !== 'on-arrival') {
    throw new Error(
      `configuration: output.timing must be on-arrival, got "${c.output.timing}"; ` +
        'fixed-rate output is set per channel with /mesquite/channel/<name>/timing',
    );
  }
  if (!(FILTER_KINDS as readonly string[]).includes(c.channels.defaultFilter)) {
    throw new Error(`configuration: unknown filter "${c.channels.defaultFilter}"; use ${FILTER_KINDS.join(', ')}`);
  }
  validateSimulator(c.simulator);
}

function integer(name: string, v: unknown, min: number, max: number): void {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new Error(`configuration: ${name} must be an integer in ${min}..${max}, got ${JSON.stringify(v)}`);
  }
}

function finite(name: string, v: unknown): v is number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`configuration: ${name} must be a number, got ${JSON.stringify(v)}`);
  return true;
}

function axis(name: string, v: unknown): void {
  const ok = Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x));
  if (!ok || Math.hypot(...(v as number[])) < 1e-6) throw new Error(`configuration: ${name} must be three numbers, not all zero`);
}

function validateMotion(where: string, m: SimMotion | undefined): void {
  if (!m) return;
  if (m.kind === 'step') {
    axis(`${where}.axis`, m.axis);
    finite(`${where}.angleDeg`, m.angleDeg);
    finite(`${where}.atS`, m.atS);
    if (!(Math.abs(m.angleDeg) > 0 && Math.abs(m.angleDeg) < 180)) {
      throw new Error(`configuration: ${where}.angleDeg must lie strictly between 0 and ±180 (the shortest arc must be unique)`);
    }
    if (m.atS < 0) throw new Error(`configuration: ${where}.atS must not be negative`);
    if (m.periodS !== undefined && !(finite(`${where}.periodS`, m.periodS) && m.periodS > 0)) {
      throw new Error(`configuration: ${where}.periodS must be positive`);
    }
  } else if (m.kind === 'sequence') {
    if (!(finite(`${where}.holdS`, m.holdS) && m.holdS > 0)) throw new Error(`configuration: ${where}.holdS must be positive`);
    if (!Array.isArray(m.poses) || m.poses.length === 0) throw new Error(`configuration: ${where}.poses must be a non-empty list`);
    m.poses.forEach((p, i) => {
      axis(`${where}.poses.${i}.axis`, p?.axis);
      finite(`${where}.poses.${i}.angleDeg`, p?.angleDeg);
    });
  }
}

function validateSimulator(s: SimulatorConfig): void {
  if (!Array.isArray(s.stalls)) throw new Error('configuration: simulator.stalls must be a list');
  for (const st of s.stalls) {
    integer('simulator.stalls[].id', st?.id, 0, 16);
    finite('simulator.stalls[].atS', st.atS);
    if (!(st.atS >= 0) || !(finite('simulator.stalls[].durationS', st.durationS) && st.durationS > 0)) {
      throw new Error('configuration: a simulator stall needs atS ≥ 0 and durationS > 0');
    }
  }
  for (const p of s.pods ?? []) {
    validateMotion(`simulator.pods[id ${p?.id}].motion`, p?.motion);
    if (p.startCount !== undefined) integer('simulator.pods[].startCount', p.startCount, 0, 65535);
    if (p.startMs !== undefined) integer('simulator.pods[].startMs', p.startMs, 0, 65535);
  }
}

export interface LoadOptions {
  /** A YAML or JSON file merged over the defaults. */
  file?: string;
  /** An object merged over the file. */
  overrides?: unknown;
  /** `path=value` assignments applied last. */
  sets?: string[];
}

export function loadConfig(opts: LoadOptions = {}): { config: Config; hash: string } {
  let config = parseYaml(readFileSync(DEFAULT_CONFIG_PATH, 'utf8')) as Config;
  if (opts.file) config = deepMerge(config, parseYaml(readFileSync(opts.file, 'utf8')) ?? {});
  if (opts.overrides) config = deepMerge(config, opts.overrides);
  for (const s of opts.sets ?? []) applySet(config, s);
  validateConfig(config);
  return { config, hash: hashConfig(config) };
}
