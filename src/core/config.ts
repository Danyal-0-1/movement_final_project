/**
 * S0: configuration.
 *
 * Every default lives in config/default.yaml. A user file and `--set path=value` overrides are merged on top.
 * The resolved configuration and its hash are written into every session (brief §3.1).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import type { Vec3 } from './types.js';
import { ROOT } from './version.js';

export type SimMotion =
  | { kind: 'still' }
  | { kind: 'swing'; axis: Vec3; amplitudeDeg: number; periodS: number; phaseDeg?: number }
  | { kind: 'turn'; axis: Vec3; rateDegPerS: number }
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
}

export interface RestartConfig {
  nominalTxHz: number;
  countTolFraction: number;
  countTolPackets: number;
  msTolMs: number;
  msTolFraction: number;
  identityDeg: number;
}

export interface PodOrientConfig {
  conjugate?: boolean;
  map?: number[][];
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
  channels: { defaultFilter: string };
  filters: {
    slerp: { tauS: number };
    oneeuro: { fMinHz: number; beta: number; dCutoffHz: number };
    deadband: { angleDeg: number };
    holdGuard: boolean;
  };
  osc: { targets: { host: string; port: number }[]; controlHost: string; controlPort: number };
  ws: { host: string; port: number };
  output: { timing: string };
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
  ]);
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
    throw new Error(`configuration: output.timing "${c.output.timing}" arrives in M4; only on-arrival exists`);
  }
  if (c.channels.defaultFilter !== 'none') {
    throw new Error(`configuration: filter "${c.channels.defaultFilter}" arrives in M4; only none exists`);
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
