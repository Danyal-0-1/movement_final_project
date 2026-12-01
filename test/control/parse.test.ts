/**
 * S7: the wire grammar of control messages (docs/STEP2_INTERFACES.md §6), pinned row by row.
 *
 * Every expected command is written out by hand from the contract's table; none is computed by the parser. The
 * limits and defaults the grammar depends on are set in this file (BASE), so retuning config/default.yaml does not
 * move these tests; the shipped configuration has its own block.
 *
 * Declared tolerances:
 * - REL  = 1e-15, relative: an angle after one multiplication by π/180 (about 4 ulp).
 * - UNIT = 1e-15: |norm − 1| of a normalised axis or offset.
 * - TURN = 1e-12, per component: a basis vector turned through a parsed angle.
 * Everything else is exact (toStrictEqual, which also tells −0 from 0): copied numbers, and 180°, 90° and 45°, whose
 * radians are π, π/2 and π/4 exactly.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as oscMin from 'osc-min';
import { describe, expect, it } from 'vitest';
import { COMMAND_DOCS, isChannelName, parseCommand } from '../../src/control/parse.js';
import { type Config, loadConfig } from '../../src/core/config.js';
import { AXIS_X, AXIS_Z, fromAxisAngle, rotate } from '../../src/core/quat.js';
import { makeRng } from '../../src/core/rng.js';
import { type Command, type ControlArg, FILTER_KINDS, FILTER_PARAMS, type ParsedCommand, VALUE_KINDS, type Vec3 } from '../../src/core/types.js';
import { ROOT } from '../../src/core/version.js';
import { decodeOsc } from '../../src/outputs/osc.js';
import { POD_NAMES } from '../../src/protocol/constants.js';

const REL = 1e-15;
const UNIT = 1e-15;
const TURN = 1e-12;
const PI = Math.PI;

type Args = readonly ControlArg[];

function deepFreeze<T>(o: T): T {
  if (typeof o === 'object' && o !== null && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** The numbers of config/default.yaml that the grammar reads, written here so that the tests state what they rely on. */
const LIMITS = {
  nameMaxLength: 32,
  gainMax: 16,
  rateHzMin: 1,
  rateHzMax: 240,
  delaySMax: 1,
  maxPredictSMax: 0.25,
  tauSMin: 0.001,
  tauSMax: 10,
  cutoffHzMin: 0.001,
  cutoffHzMax: 1000,
  betaMax: 100,
};
const FIXED = { rateHz: 60, method: 'interpolate', delayS: 0.05, maxPredictS: 0.05 } as const;
const SPEED_MAX = 6.283185307179586;
const ENERGY_MAX = 39.47841760435743;
const BASE = {
  filters: { deadband: { angleDeg: 0.5 } },
  channels: { value: { speedMaxRadS: SPEED_MAX, energyMaxRad2S2: ENERGY_MAX } },
  output: { fixed: FIXED },
  control: { limits: LIMITS },
};

/** Frozen: a parser that wrote to its configuration would throw (modules are strict). */
const cfg: Config = deepFreeze(loadConfig({ overrides: BASE }).config);

/** A second configuration in which every default and limit the grammar reads is different. */
const OTHER_LIMITS = {
  nameMaxLength: 8,
  gainMax: 4,
  rateHzMin: 10,
  rateHzMax: 100,
  delaySMax: 0.5,
  maxPredictSMax: 0.125,
  tauSMin: 0.01,
  tauSMax: 2,
  cutoffHzMin: 0.1,
  cutoffHzMax: 50,
  betaMax: 5,
};
const other: Config = deepFreeze(
  loadConfig({
    overrides: {
      filters: { deadband: { angleDeg: 2 } },
      channels: { value: { speedMaxRadS: 3, energyMaxRad2S2: 12 } },
      output: { fixed: { rateHz: 90, method: 'predict', delayS: 0.25, maxPredictS: 0.0625 } },
      control: { limits: OTHER_LIMITS },
    },
  }).config,
);

/** The base configuration with some values replaced, without validateConfig: for defaults that break their own limits. */
function patched(change: (c: Config) => void): Config {
  const c = structuredClone(cfg);
  change(c);
  return deepFreeze(c);
}

const REBOOT_TEXT = 'not implemented yet: M5 (human action only, with a confirmation)';
const NAME_STARTS = 'a channel name starts with a letter or _';

/** Table 1.1 of docs/PROTOCOL.md, ids 0 to 16, written out here and not taken from the code. */
const TABLE_1_1 = [
  'Head',
  'Spine',
  'HipsAlt',
  'LeftArm',
  'LeftForeArm',
  'LeftHand',
  'RightArm',
  'RightForeArm',
  'RightHand',
  'LeftUpLeg',
  'LeftLeg',
  'LeftFoot',
  'RightUpLeg',
  'RightLeg',
  'RightFoot',
  'LeftShoulder',
  'RightShoulder',
];

/** Every op of the Command union. */
const OPS = [
  'hub.ping',
  'channel.create',
  'channel.delete',
  'channel.list',
  'channel.info',
  'channel.pod',
  'channel.mode',
  'channel.zero',
  'channel.zero-source',
  'channel.filter',
  'channel.deadband',
  'channel.hold-guard',
  'channel.gain',
  'channel.part',
  'channel.invert',
  'channel.clamp',
  'channel.offset',
  'channel.value',
  'channel.timing',
  'pod.zero',
  'zero.all',
  'register.box',
  'register.clear',
] as const satisfies readonly Command['op'][];
/** Compile-time: `true` is assignable only while OPS lists the whole union. */
const OPS_ARE_ALL: Exclude<Command['op'], (typeof OPS)[number]> extends never ? true : never = true;

function parse(addr: string, args: readonly unknown[] = [], config: Config = cfg): ParsedCommand {
  return parseCommand(addr, args as Args, config);
}

/** The command of a message that must be accepted. */
function command(addr: string, args: readonly unknown[] = [], config: Config = cfg): Command {
  const r = parse(addr, args, config);
  if (!r.ok) throw new Error(`${addr} ${JSON.stringify(args)} was refused: ${r.error}`);
  return r.command;
}

/** The same, narrowed to the op it must have. */
function commandOf<K extends Command['op']>(op: K, addr: string, args: readonly unknown[] = [], config: Config = cfg): Extract<Command, { op: K }> {
  const c = command(addr, args, config);
  if (c.op !== op) throw new Error(`${addr} gave ${c.op}, expected ${op}`);
  return c as Extract<Command, { op: K }>;
}

/** The error of a message that must be refused. */
function refusal(addr: string, args: readonly unknown[] = [], config: Config = cfg): string {
  const r = parse(addr, args, config);
  if (r.ok) throw new Error(`${addr} ${JSON.stringify(args)} was accepted: ${JSON.stringify(r.command)}`);
  return r.error;
}

function expectNear(got: number, want: number): void {
  expect(Math.abs(got - want)).toBeLessThanOrEqual(REL * Math.max(1, Math.abs(want)));
}

function expectVec(got: Vec3, want: Vec3, tol: number): void {
  for (let i = 0; i < 3; i++) expect(Math.abs(got[i] - want[i])).toBeLessThanOrEqual(tol);
}

const C = '/mesquite/channel/cube';
const UP: Vec3 = [0, 1, 0];
const cube = { name: 'cube' } as const;

/** Every row of the grammar table in every valid form, with the exact command. */
const VALID: [addr: string, args: Args, expected: Command][] = [
  // /mesquite/hub/ping —
  ['/mesquite/hub/ping', [], { op: 'hub.ping' }],
  // /mesquite/channel/create name pod [absolute|delta]
  ['/mesquite/channel/create', ['cube', 'LeftHand'], { op: 'channel.create', name: 'cube', pod: 'LeftHand', mode: null }],
  ['/mesquite/channel/create', ['cube', 'LeftHand', 'absolute'], { op: 'channel.create', name: 'cube', pod: 'LeftHand', mode: 'absolute' }],
  ['/mesquite/channel/create', ['cube', 'LeftHand', 'delta'], { op: 'channel.create', name: 'cube', pod: 'LeftHand', mode: 'delta' }],
  // /mesquite/channel/list —
  ['/mesquite/channel/list', [], { op: 'channel.list' }],
  // /mesquite/channel/<name>/info — and /delete —
  [`${C}/info`, [], { op: 'channel.info', ...cube }],
  [`${C}/delete`, [], { op: 'channel.delete', ...cube }],
  // /mesquite/channel/<name>/pod pod
  [`${C}/pod`, ['RightFoot'], { op: 'channel.pod', ...cube, pod: 'RightFoot' }],
  // /mesquite/channel/<name>/mode absolute|delta
  [`${C}/mode`, ['absolute'], { op: 'channel.mode', ...cube, mode: 'absolute' }],
  [`${C}/mode`, ['delta'], { op: 'channel.mode', ...cube, mode: 'delta' }],
  // /mesquite/channel/<name>/zero —
  [`${C}/zero`, [], { op: 'channel.zero', ...cube }],
  // /mesquite/channel/<name>/zero-source pod|own
  [`${C}/zero-source`, ['pod'], { op: 'channel.zero-source', ...cube, source: 'pod' }],
  [`${C}/zero-source`, ['own'], { op: 'channel.zero-source', ...cube, source: 'own' }],
  // /mesquite/channel/<name>/filter none · slerp [tauS] · oneeuro [...] · kalman [...] · deadband [deg] · hold-guard 0|1
  [`${C}/filter`, ['none'], { op: 'channel.filter', ...cube, kind: 'none', params: {} }],
  [`${C}/filter`, ['slerp'], { op: 'channel.filter', ...cube, kind: 'slerp', params: {} }],
  [`${C}/filter`, ['slerp', 0.2], { op: 'channel.filter', ...cube, kind: 'slerp', params: { tauS: 0.2 } }],
  [`${C}/filter`, ['oneeuro'], { op: 'channel.filter', ...cube, kind: 'oneeuro', params: {} }],
  [`${C}/filter`, ['oneeuro', 2], { op: 'channel.filter', ...cube, kind: 'oneeuro', params: { minCutoffHz: 2 } }],
  [`${C}/filter`, ['oneeuro', 2, 0.5], { op: 'channel.filter', ...cube, kind: 'oneeuro', params: { minCutoffHz: 2, beta: 0.5 } }],
  [`${C}/filter`, ['oneeuro', 2, 0.5, 3], { op: 'channel.filter', ...cube, kind: 'oneeuro', params: { minCutoffHz: 2, beta: 0.5, dCutoffHz: 3 } }],
  [`${C}/filter`, ['kalman'], { op: 'channel.filter', ...cube, kind: 'kalman', params: {} }],
  [`${C}/filter`, ['kalman', 0.01], { op: 'channel.filter', ...cube, kind: 'kalman', params: { measNoiseRad: 0.01 } }],
  [`${C}/filter`, ['kalman', 0.01, 20], { op: 'channel.filter', ...cube, kind: 'kalman', params: { measNoiseRad: 0.01, accelNoiseRadS2RtHz: 20 } }],
  [
    `${C}/filter`,
    ['kalman', 0.01, 20, 0.2],
    { op: 'channel.filter', ...cube, kind: 'kalman', params: { measNoiseRad: 0.01, accelNoiseRadS2RtHz: 20, maxPredictS: 0.2 } },
  ],
  [
    `${C}/filter`,
    ['kalman', 0.01, 20, 0.2, 0.1],
    { op: 'channel.filter', ...cube, kind: 'kalman', params: { measNoiseRad: 0.01, accelNoiseRadS2RtHz: 20, maxPredictS: 0.2, initAngleSigmaRad: 0.1 } },
  ],
  [
    `${C}/filter`,
    ['kalman', 0.01, 20, 0.2, 0.1, 5],
    {
      op: 'channel.filter',
      ...cube,
      kind: 'kalman',
      params: { measNoiseRad: 0.01, accelNoiseRadS2RtHz: 20, maxPredictS: 0.2, initAngleSigmaRad: 0.1, initRateSigmaRadS: 5 },
    },
  ],
  [
    `${C}/filter`,
    ['kalman', 0.01, 20, 0.2, 0.1, 5, 0.7],
    {
      op: 'channel.filter',
      ...cube,
      kind: 'kalman',
      params: { measNoiseRad: 0.01, accelNoiseRadS2RtHz: 20, maxPredictS: 0.2, initAngleSigmaRad: 0.1, initRateSigmaRadS: 5, innovationGateRad: 0.7 },
    },
  ],
  [`${C}/filter`, ['deadband', 0], { op: 'channel.deadband', ...cube, deadbandRad: 0 }],
  [`${C}/filter`, ['deadband', 45], { op: 'channel.deadband', ...cube, deadbandRad: PI / 4 }],
  [`${C}/filter`, ['deadband', 180], { op: 'channel.deadband', ...cube, deadbandRad: PI }],
  [`${C}/filter`, ['hold-guard', 0], { op: 'channel.hold-guard', ...cube, on: false }],
  [`${C}/filter`, ['hold-guard', 1], { op: 'channel.hold-guard', ...cube, on: true }],
  // /mesquite/channel/<name>/gain g (0 ≤ g ≤ gainMax)
  [`${C}/gain`, [0], { op: 'channel.gain', ...cube, gain: 0 }],
  [`${C}/gain`, [0.5], { op: 'channel.gain', ...cube, gain: 0.5 }],
  [`${C}/gain`, [1], { op: 'channel.gain', ...cube, gain: 1 }],
  [`${C}/gain`, [2], { op: 'channel.gain', ...cube, gain: 2 }],
  [`${C}/gain`, [16], { op: 'channel.gain', ...cube, gain: 16 }],
  // /mesquite/channel/<name>/axis-lock x y z · off, and /swing-only x y z · off
  [`${C}/axis-lock`, [0, 0, 1], { op: 'channel.part', ...cube, part: { kind: 'twist', axis: [0, 0, 1] } }],
  [`${C}/axis-lock`, ['off'], { op: 'channel.part', ...cube, part: { kind: 'full' } }],
  [`${C}/swing-only`, [1, 0, 0], { op: 'channel.part', ...cube, part: { kind: 'swing', axis: [1, 0, 0] } }],
  [`${C}/swing-only`, ['off'], { op: 'channel.part', ...cube, part: { kind: 'full' } }],
  // /mesquite/channel/<name>/invert 0|1
  [`${C}/invert`, [0], { op: 'channel.invert', ...cube, on: false }],
  [`${C}/invert`, [1], { op: 'channel.invert', ...cube, on: true }],
  // /mesquite/channel/<name>/clamp deg (0 < deg ≤ 180) · off
  [`${C}/clamp`, [90], { op: 'channel.clamp', ...cube, clampRad: PI / 2 }],
  [`${C}/clamp`, [180], { op: 'channel.clamp', ...cube, clampRad: PI }],
  [`${C}/clamp`, ['off'], { op: 'channel.clamp', ...cube, clampRad: null }],
  // /mesquite/channel/<name>/offset x y z w (normalised)
  [`${C}/offset`, [0, 0, 0, 1], { op: 'channel.offset', ...cube, q: { x: 0, y: 0, z: 0, w: 1 } }],
  [`${C}/offset`, [1, 0, 0, 0], { op: 'channel.offset', ...cube, q: { x: 1, y: 0, z: 0, w: 0 } }],
  // /mesquite/channel/<name>/value off · twist|tilt [x y z [minDeg maxDeg [1|127]]] · speed [...] · energy [...]
  [`${C}/value`, ['off'], { op: 'channel.value', ...cube, value: null }],
  [`${C}/value`, ['twist'], { op: 'channel.value', ...cube, value: { kind: 'twist', axis: UP, min: -PI, max: PI, scale: 1 } }],
  [`${C}/value`, ['twist', 1, 0, 0], { op: 'channel.value', ...cube, value: { kind: 'twist', axis: [1, 0, 0], min: -PI, max: PI, scale: 1 } }],
  [
    `${C}/value`,
    ['twist', 1, 0, 0, -90, 90],
    { op: 'channel.value', ...cube, value: { kind: 'twist', axis: [1, 0, 0], min: -PI / 2, max: PI / 2, scale: 1 } },
  ],
  [
    `${C}/value`,
    ['twist', 1, 0, 0, -90, 90, 127],
    { op: 'channel.value', ...cube, value: { kind: 'twist', axis: [1, 0, 0], min: -PI / 2, max: PI / 2, scale: 127 } },
  ],
  [`${C}/value`, ['tilt'], { op: 'channel.value', ...cube, value: { kind: 'tilt', axis: UP, min: 0, max: PI, scale: 1 } }],
  [`${C}/value`, ['tilt', 0, 0, 1], { op: 'channel.value', ...cube, value: { kind: 'tilt', axis: [0, 0, 1], min: 0, max: PI, scale: 1 } }],
  [`${C}/value`, ['tilt', 0, 0, 1, 0, 45], { op: 'channel.value', ...cube, value: { kind: 'tilt', axis: [0, 0, 1], min: 0, max: PI / 4, scale: 1 } }],
  [`${C}/value`, ['tilt', 0, 0, 1, 0, 45, 1], { op: 'channel.value', ...cube, value: { kind: 'tilt', axis: [0, 0, 1], min: 0, max: PI / 4, scale: 1 } }],
  [`${C}/value`, ['speed'], { op: 'channel.value', ...cube, value: { kind: 'speed', axis: UP, min: 0, max: SPEED_MAX, scale: 1 } }],
  [`${C}/value`, ['speed', 0.5, 3], { op: 'channel.value', ...cube, value: { kind: 'speed', axis: UP, min: 0.5, max: 3, scale: 1 } }],
  [`${C}/value`, ['speed', 0.5, 3, 127], { op: 'channel.value', ...cube, value: { kind: 'speed', axis: UP, min: 0.5, max: 3, scale: 127 } }],
  [`${C}/value`, ['energy'], { op: 'channel.value', ...cube, value: { kind: 'energy', axis: UP, min: 0, max: ENERGY_MAX, scale: 1 } }],
  [`${C}/value`, ['energy', 1, 9], { op: 'channel.value', ...cube, value: { kind: 'energy', axis: UP, min: 1, max: 9, scale: 1 } }],
  [`${C}/value`, ['energy', 1, 9, 127], { op: 'channel.value', ...cube, value: { kind: 'energy', axis: UP, min: 1, max: 9, scale: 127 } }],
  // /mesquite/channel/<name>/timing on-arrival · fixed [rateHz [interpolate|predict [delayS [maxPredictS]]]]
  [`${C}/timing`, ['on-arrival'], { op: 'channel.timing', ...cube, timing: { kind: 'on-arrival' } }],
  [`${C}/timing`, ['fixed'], { op: 'channel.timing', ...cube, timing: { kind: 'fixed', ...FIXED } }],
  [`${C}/timing`, ['fixed', 30], { op: 'channel.timing', ...cube, timing: { kind: 'fixed', ...FIXED, rateHz: 30 } }],
  [`${C}/timing`, ['fixed', 30, 'predict'], { op: 'channel.timing', ...cube, timing: { kind: 'fixed', ...FIXED, rateHz: 30, method: 'predict' } }],
  [
    `${C}/timing`,
    ['fixed', 30, 'predict', 0.02],
    { op: 'channel.timing', ...cube, timing: { kind: 'fixed', rateHz: 30, method: 'predict', delayS: 0.02, maxPredictS: 0.05 } },
  ],
  [
    `${C}/timing`,
    ['fixed', 30, 'predict', 0.02, 0.1],
    { op: 'channel.timing', ...cube, timing: { kind: 'fixed', rateHz: 30, method: 'predict', delayS: 0.02, maxPredictS: 0.1 } },
  ],
  [
    `${C}/timing`,
    ['fixed', 120, 'interpolate', 0.1, 0],
    { op: 'channel.timing', ...cube, timing: { kind: 'fixed', rateHz: 120, method: 'interpolate', delayS: 0.1, maxPredictS: 0 } },
  ],
  // /mesquite/pod/<pod>/zero —
  ['/mesquite/pod/Head/zero', [], { op: 'pod.zero', pod: 'Head' }],
  // /mesquite/zero —
  ['/mesquite/zero', [], { op: 'zero.all' }],
  // /mesquite/register box [reference [pod …]] · clear
  ['/mesquite/register', ['box'], { op: 'register.box', reference: null, pods: null }],
  ['/mesquite/register', ['box', 'Spine'], { op: 'register.box', reference: 'Spine', pods: null }],
  ['/mesquite/register', ['box', 'Spine', 'LeftHand'], { op: 'register.box', reference: 'Spine', pods: ['Spine', 'LeftHand'] }],
  [
    '/mesquite/register',
    ['box', 'Spine', 'LeftHand', 'RightHand'],
    { op: 'register.box', reference: 'Spine', pods: ['Spine', 'LeftHand', 'RightHand'] },
  ],
  ['/mesquite/register', ['clear'], { op: 'register.clear' }],
];

describe('control grammar: every row in every valid form gives exactly its command', () => {
  it.each(VALID)('%s %j', (addr, args, expected) => {
    expect(parseCommand(addr, args, cfg)).toStrictEqual({ ok: true, command: expected });
  });

  it('the forms above produce every op of the Command union', () => {
    expect(OPS_ARE_ALL).toBe(true);
    expect([...new Set(VALID.map(([, , c]) => c.op))].sort()).toEqual([...OPS].sort());
  });

  it('create leaves the mode null when it is not given', () => {
    expect(commandOf('channel.create', '/mesquite/channel/create', ['cube', 'Head']).mode).toBeNull();
  });

  it('every pod of table 1.1 is a pod, in create, channel pod, pod zero and register', () => {
    expect([...POD_NAMES]).toEqual(TABLE_1_1);
    for (const pod of TABLE_1_1) {
      expect(command('/mesquite/channel/create', ['c', pod])).toStrictEqual({ op: 'channel.create', name: 'c', pod, mode: null });
      expect(command(`${C}/pod`, [pod])).toStrictEqual({ op: 'channel.pod', name: 'cube', pod });
      expect(command(`/mesquite/pod/${pod}/zero`)).toStrictEqual({ op: 'pod.zero', pod });
      expect(command('/mesquite/register', ['box', pod])).toStrictEqual({ op: 'register.box', reference: pod, pods: null });
    }
  });

  it('a channel may be called like a pod, like create or list, or like a verb: the addresses differ by their segments', () => {
    for (const name of ['LeftHand', 'create', 'list', 'info', 'zero', 'gain', 'pod', 'hub', 'mesquite']) {
      expect(command('/mesquite/channel/create', [name, 'Head'])).toStrictEqual({ op: 'channel.create', name, pod: 'Head', mode: null });
      expect(command(`/mesquite/channel/${name}/info`)).toStrictEqual({ op: 'channel.info', name });
      expect(command(`/mesquite/channel/${name}/gain`, [2])).toStrictEqual({ op: 'channel.gain', name, gain: 2 });
    }
    expect(command('/mesquite/channel/create/delete')).toStrictEqual({ op: 'channel.delete', name: 'create' });
    expect(command('/mesquite/channel/list/zero')).toStrictEqual({ op: 'channel.zero', name: 'list' });
  });

  it('the name is the one of the address, case-sensitive, with every allowed character', () => {
    for (const name of ['a', 'A', '_', '_9', 'Cube', 'cube', 'a.b', 'a-b', 'a_b', 'x9.-_', 'x'.repeat(32)]) {
      expect(command(`/mesquite/channel/${name}/zero`)).toStrictEqual({ op: 'channel.zero', name });
    }
  });

  it('filter parameters: only those given, by FILTER_PARAMS name and order, for every kind and count', () => {
    for (const kind of FILTER_KINDS) {
      const names: readonly string[] = FILTER_PARAMS[kind];
      // 0.2 is inside every limit of the base configuration.
      for (let n = 0; n <= names.length; n++) {
        const given = Array.from({ length: n }, (_, i) => 0.2 - i / 64);
        const params = Object.fromEntries(given.map((v, i) => [names[i], v]));
        const c = commandOf('channel.filter', `${C}/filter`, [kind, ...given]);
        expect(c).toStrictEqual({ op: 'channel.filter', name: 'cube', kind, params });
        expect(Object.keys(c.params)).toEqual(names.slice(0, n));
      }
      expect(refusal(`${C}/filter`, [kind, ...names.map(() => 0.2), 0.2])).toMatch(/^too many arguments/);
    }
  });

  it("a filter's own domain is not the parser's: a negative Kalman noise passes, to be refused by createFilter at apply time", () => {
    expect(command(`${C}/filter`, ['kalman', -1, -2])).toStrictEqual({
      op: 'channel.filter',
      name: 'cube',
      kind: 'kalman',
      params: { measNoiseRad: -1, accelNoiseRadS2RtHz: -2 },
    });
  });

  it('register box: the reference counts as one of the pods, first, and each pod once', () => {
    expect(command('/mesquite/register', ['box', 'Spine', 'LeftHand', 'Spine', 'LeftHand', 'Head'])).toStrictEqual({
      op: 'register.box',
      reference: 'Spine',
      pods: ['Spine', 'LeftHand', 'Head'],
    });
    expect(command('/mesquite/register', ['box', 'Spine', 'Spine'])).toStrictEqual({ op: 'register.box', reference: 'Spine', pods: ['Spine'] });
    expect(command('/mesquite/register', ['box', ...TABLE_1_1])).toStrictEqual({ op: 'register.box', reference: 'Head', pods: TABLE_1_1 });
  });

  it('the control messages of the M3 gate and of the brief parse (two channels on one pod, a zero, two gains, an axis)', () => {
    const script: [string, ...ControlArg[]][] = [
      ['/mesquite/channel/create', 'full', 'LeftHand'],
      ['/mesquite/channel/create', 'half', 'LeftHand'],
      ['/mesquite/pod/LeftHand/zero'],
      ['/mesquite/channel/full/gain', 1],
      ['/mesquite/channel/half/gain', 0.5],
      ['/mesquite/channel/half/axis-lock', 0, 1, 0],
      ['/mesquite/channel/half/zero'],
      ['/mesquite/channel/full/filter', 'oneeuro', 1.0, 0.02],
      ['/mesquite/register', 'box'],
    ];
    expect(script.map(([addr, ...args]) => command(addr, args).op)).toEqual([
      'channel.create',
      'channel.create',
      'pod.zero',
      'channel.gain',
      'channel.gain',
      'channel.part',
      'channel.zero',
      'channel.filter',
      'register.box',
    ]);
  });
});

describe('control grammar: the switches and the sub-forms, one test each', () => {
  it('filter deadband and filter hold-guard set the channel, not a new filter: they give channel.deadband and channel.hold-guard', () => {
    expect(command(`${C}/filter`, ['deadband', 90])).toStrictEqual({ op: 'channel.deadband', name: 'cube', deadbandRad: PI / 2 });
    expect(command(`${C}/filter`, ['hold-guard', 1])).toStrictEqual({ op: 'channel.hold-guard', name: 'cube', on: true });
    expect(command(`${C}/filter`, ['hold-guard', 0])).toStrictEqual({ op: 'channel.hold-guard', name: 'cube', on: false });
  });

  it('axis-lock keeps the twist about its axis, swing-only the swing: part twist and part swing, with the axis given', () => {
    expect(command(`${C}/axis-lock`, [0, 1, 0])).toStrictEqual({ op: 'channel.part', name: 'cube', part: { kind: 'twist', axis: [0, 1, 0] } });
    expect(command(`${C}/swing-only`, [0, 1, 0])).toStrictEqual({ op: 'channel.part', name: 'cube', part: { kind: 'swing', axis: [0, 1, 0] } });
  });

  it('axis-lock off and swing-only off both return to the full rotation, which has no axis', () => {
    for (const verb of ['axis-lock', 'swing-only']) {
      expect(command(`${C}/${verb}`, ['off'])).toStrictEqual({ op: 'channel.part', name: 'cube', part: { kind: 'full' } });
    }
  });

  it('clamp off removes the limit: clampRad null', () => {
    expect(command(`${C}/clamp`, ['off'])).toStrictEqual({ op: 'channel.clamp', name: 'cube', clampRad: null });
  });

  it('value off stops the value: value null', () => {
    expect(command(`${C}/value`, ['off'])).toStrictEqual({ op: 'channel.value', name: 'cube', value: null });
  });

  it('timing on-arrival carries nothing else; timing fixed carries all four settings', () => {
    expect(commandOf('channel.timing', `${C}/timing`, ['on-arrival']).timing).toStrictEqual({ kind: 'on-arrival' });
    expect(Object.keys(commandOf('channel.timing', `${C}/timing`, ['fixed']).timing).sort()).toEqual(['delayS', 'kind', 'maxPredictS', 'method', 'rateHz']);
  });

  it('register clear removes the registration; register box with a reference alone registers every fresh pod to it', () => {
    expect(command('/mesquite/register', ['clear'])).toStrictEqual({ op: 'register.clear' });
    expect(command('/mesquite/register', ['box', 'LeftHand'])).toStrictEqual({ op: 'register.box', reference: 'LeftHand', pods: null });
  });
});

describe('control grammar: units', () => {
  /** Where a turn of `deg` degrees about +Z takes +X: textbook values, written without π/180. */
  const TURNS: [deg: number, image: Vec3][] = [
    [30, [Math.sqrt(3) / 2, 0.5, 0]],
    [45, [Math.SQRT1_2, Math.SQRT1_2, 0]],
    [60, [0.5, Math.sqrt(3) / 2, 0]],
    [90, [0, 1, 0]],
    [120, [-0.5, Math.sqrt(3) / 2, 0]],
    [180, [-1, 0, 0]],
  ];
  const turned = (rad: number): Vec3 => rotate(fromAxisAngle(AXIS_Z, rad), AXIS_X);

  it('clamp is in degrees on the wire and radians in the command: it turns +X where a protractor says', () => {
    for (const [deg, image] of TURNS) {
      const rad = commandOf('channel.clamp', `${C}/clamp`, [deg]).clampRad as number;
      expectVec(turned(rad), image, TURN);
      expectNear(rad, (deg / 180) * PI);
    }
  });

  it('deadband is in degrees on the wire and radians in the command', () => {
    for (const [deg, image] of TURNS) {
      const rad = commandOf('channel.deadband', `${C}/filter`, ['deadband', deg]).deadbandRad;
      expectVec(turned(rad), image, TURN);
      expectNear(rad, (deg / 180) * PI);
    }
    expectNear(commandOf('channel.deadband', `${C}/filter`, ['deadband', 0.25]).deadbandRad, PI / 720);
  });

  it('the twist and tilt bounds are in degrees on the wire and radians in the command, signs kept', () => {
    for (const kind of ['twist', 'tilt'] as const) {
      for (const [deg, [x, y]] of TURNS) {
        const v = commandOf('channel.value', `${C}/value`, [kind, 0, 1, 0, -deg, deg]).value;
        if (!v) throw new Error('expected a value');
        expectVec(turned(v.max), [x, y, 0], TURN);
        // The lower bound is the mirror turn.
        expectVec(turned(v.min), [x, -y, 0], TURN);
        expectNear(v.max, (deg / 180) * PI);
        expectNear(v.min, (-deg / 180) * PI);
      }
    }
  });

  it('180 degrees is exactly π: the largest clamp and deadband are the largest geodesic angle, not a rounding above it', () => {
    expect(commandOf('channel.clamp', `${C}/clamp`, [180]).clampRad).toBe(PI);
    expect(commandOf('channel.deadband', `${C}/filter`, ['deadband', 180]).deadbandRad).toBe(PI);
    const v = commandOf('channel.value', `${C}/value`, ['twist', 0, 1, 0, -180, 180]).value;
    expect(v).toStrictEqual(commandOf('channel.value', `${C}/value`, ['twist']).value);
  });

  it('nothing else is converted: numbers that look like angles keep their value in the unit of their name', () => {
    expect(commandOf('channel.gain', `${C}/gain`, [1.25]).gain).toBe(1.25);
    expect(commandOf('channel.value', `${C}/value`, ['speed', 90, 180]).value).toMatchObject({ min: 90, max: 180 });
    expect(commandOf('channel.value', `${C}/value`, ['energy', 45, 180]).value).toMatchObject({ min: 45, max: 180 });
    expect(commandOf('channel.filter', `${C}/filter`, ['kalman', 90, 180, 0.25, 45, 180, 90]).params).toStrictEqual({
      measNoiseRad: 90,
      accelNoiseRadS2RtHz: 180,
      maxPredictS: 0.25,
      initAngleSigmaRad: 45,
      initRateSigmaRadS: 180,
      innovationGateRad: 90,
    });
    expect(commandOf('channel.filter', `${C}/filter`, ['oneeuro', 90, 45, 180]).params).toStrictEqual({ minCutoffHz: 90, beta: 45, dCutoffHz: 180 });
    expect(commandOf('channel.filter', `${C}/filter`, ['slerp', 9]).params).toStrictEqual({ tauS: 9 });
    expect(commandOf('channel.timing', `${C}/timing`, ['fixed', 180, 'interpolate', 0.5, 0.25]).timing).toStrictEqual({
      kind: 'fixed',
      rateHz: 180,
      method: 'interpolate',
      delayS: 0.5,
      maxPredictS: 0.25,
    });
  });

  it('twist and tilt bounds have no range of their own: any finite angles with min < max', () => {
    const v = commandOf('channel.value', `${C}/value`, ['twist', 0, 1, 0, -720, 720]).value;
    if (!v) throw new Error('expected a value');
    expectNear(v.min, -4 * PI);
    expectNear(v.max, 4 * PI);
  });
});

describe('control grammar: axes and offsets are normalised', () => {
  it('an axis of any length becomes the unit vector of its direction', () => {
    expect(commandOf('channel.part', `${C}/axis-lock`, [0, 5, 0]).part).toStrictEqual({ kind: 'twist', axis: [0, 1, 0] });
    expect(commandOf('channel.part', `${C}/swing-only`, [0, 0, -3]).part).toStrictEqual({ kind: 'swing', axis: [0, 0, -1] });
    // A 3-4-5 triangle: the direction is (0.6, 0.8, 0).
    const p = commandOf('channel.part', `${C}/axis-lock`, [3, 4, 0]).part;
    if (p.kind !== 'twist') throw new Error('expected a twist');
    expectVec(p.axis, [0.6, 0.8, 0], UNIT);
    for (const axis of [
      [1, 1, 1],
      [-2, 0.5, 7],
      [1e-6, 0, 0],
      [1e150, -1e150, 1e150],
      [0.001, 0.002, -0.003],
    ]) {
      for (const [addr, args] of [
        [`${C}/axis-lock`, axis],
        [`${C}/swing-only`, axis],
        [`${C}/value`, ['twist', ...axis]],
        [`${C}/value`, ['tilt', ...axis, 0, 90]],
      ] as [string, ControlArg[]][]) {
        const c = command(addr, args);
        const u = c.op === 'channel.part' && c.part.kind !== 'full' ? c.part.axis : c.op === 'channel.value' && c.value ? c.value.axis : null;
        if (!u) throw new Error('expected an axis');
        expect(Math.abs(Math.hypot(...u) - 1)).toBeLessThanOrEqual(UNIT);
        // The same direction: the cross product with the given axis is zero and the dot product is positive.
        const n = Math.hypot(...axis);
        const cross = [u[1] * axis[2] - u[2] * axis[1], u[2] * axis[0] - u[0] * axis[2], u[0] * axis[1] - u[1] * axis[0]];
        expect(Math.hypot(...cross) / n).toBeLessThanOrEqual(UNIT);
        expect(u[0] * axis[0] + u[1] * axis[1] + u[2] * axis[2]).toBeGreaterThan(0);
      }
    }
  });

  it('an offset of any length becomes the unit quaternion of the same rotation, sign kept', () => {
    expect(commandOf('channel.offset', `${C}/offset`, [0, 0, 0, 2]).q).toStrictEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(commandOf('channel.offset', `${C}/offset`, [0, 0, 0, -2]).q).toStrictEqual({ x: 0, y: 0, z: 0, w: -1 });
    expect(commandOf('channel.offset', `${C}/offset`, [0, -5, 0, 0]).q).toStrictEqual({ x: 0, y: -1, z: 0, w: 0 });
    // (1, 1, 1, 1) / 2 is exact.
    expect(commandOf('channel.offset', `${C}/offset`, [1, 1, 1, 1]).q).toStrictEqual({ x: 0.5, y: 0.5, z: 0.5, w: 0.5 });
    // A quarter turn about +Y, scaled by 3: it still takes +X to −Z.
    const q = commandOf('channel.offset', `${C}/offset`, [0, 3 * Math.SQRT1_2, 0, 3 * Math.SQRT1_2]).q;
    expect(Math.abs(Math.hypot(q.x, q.y, q.z, q.w) - 1)).toBeLessThanOrEqual(UNIT);
    expectVec(rotate(q, [1, 0, 0]), [0, 0, -1], TURN);
  });

  it('a zero axis, or one whose norm is below 1e-6, is refused, in every command that takes an axis', () => {
    const tiny = 0.9e-6;
    for (const axis of [
      [0, 0, 0],
      [tiny, 0, 0],
      [0, -tiny, 0],
      [5e-7, 5e-7, 5e-7],
      [5e-324, 0, -5e-324],
    ]) {
      for (const [addr, args] of [
        [`${C}/axis-lock`, axis],
        [`${C}/swing-only`, axis],
        [`${C}/value`, ['twist', ...axis]],
        [`${C}/value`, ['tilt', ...axis, 0, 90, 127]],
      ] as [string, ControlArg[]][]) {
        expect(refusal(addr, args)).toMatch(/^the axis x y z must have a norm of at least 0\.000001, got /);
      }
    }
    expect(refusal(`${C}/axis-lock`, [0, 0, 0])).toBe('the axis x y z must have a norm of at least 0.000001, got 0 0 0');
    // At the threshold itself the axis is accepted.
    expect(commandOf('channel.part', `${C}/axis-lock`, [0, 0, 1e-6]).part).toStrictEqual({ kind: 'twist', axis: [0, 0, 1] });
  });

  it('a zero offset, or one whose norm is below 1e-6, is refused', () => {
    for (const q of [
      [0, 0, 0, 0],
      [0.9e-6, 0, 0, 0],
      [4e-7, 4e-7, 4e-7, 4e-7],
      [0, 5e-324, 0, 0],
    ]) {
      expect(refusal(`${C}/offset`, q)).toMatch(/^the offset x y z w must have a norm of at least 0\.000001, got /);
    }
    expect(refusal(`${C}/offset`, [0, 0, 0, 0])).toBe('the offset x y z w must have a norm of at least 0.000001, got 0 0 0 0');
    expect(commandOf('channel.offset', `${C}/offset`, [0, 0, 0, 1e-6]).q).toStrictEqual({ x: 0, y: 0, z: 0, w: 1 });
  });

  it('an axis or an offset whose norm overflows a double is a long vector, not a bad one: it is normalised', () => {
    const M = Number.MAX_VALUE;
    // The norm of each is above MAX_VALUE: Math.hypot (quat.ts norm) gives Infinity, yet §6 refuses only a norm below 1e-6.
    for (const v of [
      [M, M, 0],
      [M, 1e-300, -M],
      [M, 0, 0, M],
      [M, M, M, M],
    ]) {
      expect(Math.hypot(...v), JSON.stringify(v)).toBe(Infinity);
    }
    // (M, M, 0) points along (1, 1, 0): its unit axis is (√½, √½, 0).
    for (const [addr, args] of [
      [`${C}/axis-lock`, [M, M, 0]],
      [`${C}/swing-only`, [M, M, 0]],
      [`${C}/value`, ['twist', M, M, 0]],
      [`${C}/value`, ['tilt', M, M, 0, 0, 90]],
    ] as [string, ControlArg[]][]) {
      const c = command(addr, args);
      const u = c.op === 'channel.part' && c.part.kind !== 'full' ? c.part.axis : c.op === 'channel.value' && c.value ? c.value.axis : null;
      if (!u) throw new Error('expected an axis');
      expectVec(u, [Math.SQRT1_2, Math.SQRT1_2, 0], UNIT);
    }
    // (M, 1e-300, −M) points along (1, 0, −1): the middle component is too small to count beside the others
    // (1e-300 / M underflows) and becomes exactly 0, not −0.
    const p = commandOf('channel.part', `${C}/axis-lock`, [M, 1e-300, -M]).part;
    if (p.kind !== 'twist') throw new Error('expected a twist');
    expectVec(p.axis, [Math.SQRT1_2, 0, -Math.SQRT1_2], UNIT);
    expect(Object.is(p.axis[1], 0)).toBe(true);
    // (M, 0, 0, M) is a quarter turn about +X, scaled: it takes +Y to +Z and +Z to −Y.
    const q = commandOf('channel.offset', `${C}/offset`, [M, 0, 0, M]).q;
    expect(Math.abs(Math.hypot(q.x, q.y, q.z, q.w) - 1)).toBeLessThanOrEqual(UNIT);
    expectVec(rotate(q, [0, 1, 0]), [0, 0, 1], TURN);
    expectVec(rotate(q, [0, 0, 1]), [0, -1, 0], TURN);
    // Four equal components of MAX_VALUE: (½, ½, ½, ½).
    const h = commandOf('channel.offset', `${C}/offset`, [M, M, M, M]).q;
    for (const c of [h.x, h.y, h.z, h.w]) expect(Math.abs(c - 0.5)).toBeLessThanOrEqual(UNIT);
  });

  it('an axis or an offset with a large but finite norm, up to MAX_VALUE itself, is normalised the ordinary way', () => {
    const M = Number.MAX_VALUE;
    for (const v of [
      [1e-300, 0, -M],
      [M / 3, M / 3, M / 3, M / 3],
      [1e300, 1e300, 1e300, 1e300],
    ]) {
      expect(Number.isFinite(Math.hypot(...v)), JSON.stringify(v)).toBe(true);
    }
    // −M along z, with a component too small to count beside it (1e-300 / M underflows): exactly −Z.
    expect(commandOf('channel.part', `${C}/axis-lock`, [1e-300, 0, -M]).part).toStrictEqual({ kind: 'twist', axis: [0, 0, -1] });
    // Four equal components: (½, ½, ½, ½).
    for (const v of [M / 3, 1e300]) {
      const h = commandOf('channel.offset', `${C}/offset`, [v, v, v, v]).q;
      for (const c of [h.x, h.y, h.z, h.w]) expect(Math.abs(c - 0.5)).toBeLessThanOrEqual(UNIT);
    }
  });
});

describe('control grammar: defaults come from the configuration', () => {
  it('filter deadband without a number takes filters.deadband.angleDeg; 0 is off', () => {
    expectNear(commandOf('channel.deadband', `${C}/filter`, ['deadband']).deadbandRad, PI / 360);
    expectNear(commandOf('channel.deadband', `${C}/filter`, ['deadband'], other).deadbandRad, PI / 90);
    expect(commandOf('channel.deadband', `${C}/filter`, ['deadband', 0]).deadbandRad).toBe(0);
    expect(commandOf('channel.deadband', `${C}/filter`, ['deadband', 0], other).deadbandRad).toBe(0);
  });

  it('timing fixed takes what it is not given from output.fixed, argument by argument', () => {
    const fixed = (config: Config, ...args: ControlArg[]) => commandOf('channel.timing', `${C}/timing`, ['fixed', ...args], config).timing;
    expect(fixed(cfg)).toStrictEqual({ kind: 'fixed', rateHz: 60, method: 'interpolate', delayS: 0.05, maxPredictS: 0.05 });
    expect(fixed(other)).toStrictEqual({ kind: 'fixed', rateHz: 90, method: 'predict', delayS: 0.25, maxPredictS: 0.0625 });
    expect(fixed(other, 50)).toStrictEqual({ kind: 'fixed', rateHz: 50, method: 'predict', delayS: 0.25, maxPredictS: 0.0625 });
    expect(fixed(other, 50, 'interpolate')).toStrictEqual({ kind: 'fixed', rateHz: 50, method: 'interpolate', delayS: 0.25, maxPredictS: 0.0625 });
    expect(fixed(other, 50, 'interpolate', 0.5)).toStrictEqual({ kind: 'fixed', rateHz: 50, method: 'interpolate', delayS: 0.5, maxPredictS: 0.0625 });
    expect(fixed(other, 50, 'interpolate', 0.5, 0.125)).toStrictEqual({ kind: 'fixed', rateHz: 50, method: 'interpolate', delayS: 0.5, maxPredictS: 0.125 });
  });

  it('value: the axis +Y, twist −π..π, tilt 0..π, speed 0..speedMaxRadS, energy 0..energyMaxRad2S2, scale 1', () => {
    const value = (config: Config, ...args: ControlArg[]) => commandOf('channel.value', `${C}/value`, args, config).value;
    expect(value(cfg, 'twist')).toStrictEqual({ kind: 'twist', axis: [0, 1, 0], min: -PI, max: PI, scale: 1 });
    expect(value(cfg, 'tilt')).toStrictEqual({ kind: 'tilt', axis: [0, 1, 0], min: 0, max: PI, scale: 1 });
    expect(value(cfg, 'speed')).toStrictEqual({ kind: 'speed', axis: [0, 1, 0], min: 0, max: SPEED_MAX, scale: 1 });
    expect(value(cfg, 'energy')).toStrictEqual({ kind: 'energy', axis: [0, 1, 0], min: 0, max: ENERGY_MAX, scale: 1 });
    expect(value(other, 'speed')).toStrictEqual({ kind: 'speed', axis: [0, 1, 0], min: 0, max: 3, scale: 1 });
    expect(value(other, 'energy')).toStrictEqual({ kind: 'energy', axis: [0, 1, 0], min: 0, max: 12, scale: 1 });
    // An axis alone keeps the default bounds; bounds alone keep the default scale.
    expect(value(cfg, 'tilt', 1, 0, 0)).toStrictEqual({ kind: 'tilt', axis: [1, 0, 0], min: 0, max: PI, scale: 1 });
    expect(value(cfg, 'twist', 0, 0, 1, -45, 45)).toStrictEqual({ kind: 'twist', axis: [0, 0, 1], min: -PI / 4, max: PI / 4, scale: 1 });
  });

  it('a filter kind without parameters carries none: createFilter fills filters.<kind> at apply time', () => {
    for (const kind of FILTER_KINDS) {
      expect(commandOf('channel.filter', `${C}/filter`, [kind], other).params).toStrictEqual({});
    }
  });

  it('a default outside control.limits is refused like a given value, and the error names the configuration key', () => {
    const fastDefault = patched((c) => (c.output.fixed.rateHz = 500));
    expect(refusal(`${C}/timing`, ['fixed'], fastDefault)).toBe('output.fixed.rateHz must satisfy 1 <= output.fixed.rateHz <= 240, got 500');
    expect(commandOf('channel.timing', `${C}/timing`, ['fixed', 120], fastDefault).timing).toMatchObject({ rateHz: 120 });

    const longDelay = patched((c) => (c.output.fixed.delayS = 2));
    expect(refusal(`${C}/timing`, ['fixed', 60, 'interpolate'], longDelay)).toBe('output.fixed.delayS must satisfy 0 <= output.fixed.delayS <= 1, got 2');
    expect(commandOf('channel.timing', `${C}/timing`, ['fixed', 60, 'interpolate', 0.1], longDelay).timing).toMatchObject({ delayS: 0.1 });

    const farHorizon = patched((c) => (c.output.fixed.maxPredictS = 0.5));
    expect(refusal(`${C}/timing`, ['fixed', 60, 'predict', 0], farHorizon)).toBe(
      'output.fixed.maxPredictS must satisfy 0 <= output.fixed.maxPredictS <= 0.25, got 0.5',
    );
    expect(commandOf('channel.timing', `${C}/timing`, ['fixed', 60, 'predict', 0, 0.2], farHorizon).timing).toMatchObject({ maxPredictS: 0.2 });

    const badMethod = patched((c) => (c.output.fixed.method = 'guess'));
    expect(refusal(`${C}/timing`, ['fixed', 60], badMethod)).toBe('output.fixed.method must be interpolate or predict, got "guess"');
    expect(commandOf('channel.timing', `${C}/timing`, ['fixed', 60, 'predict'], badMethod).timing).toMatchObject({ method: 'predict' });

    const wideDeadband = patched((c) => (c.filters.deadband.angleDeg = 200));
    expect(refusal(`${C}/filter`, ['deadband'], wideDeadband)).toBe('filters.deadband.angleDeg must satisfy 0 <= filters.deadband.angleDeg <= 180, got 200');
    expectNear(commandOf('channel.deadband', `${C}/filter`, ['deadband', 1], wideDeadband).deadbandRad, PI / 180);
  });

  it('a filter parameter left out is held to control.limits under its configuration key, and stays out of the command', () => {
    // createFilter fills a parameter left out from filters.<kind> and checks only the filter's own domain; tauS = 20
    // passes that domain (> 0) and validateConfig, so this check is the only one between it and a running filter.
    const slow = patched((c) => (c.filters.slerp.tauS = 20));
    expect(refusal(`${C}/filter`, ['slerp'], slow)).toBe('filters.slerp.tauS must satisfy 0.001 <= filters.slerp.tauS <= 10, got 20');
    expect(command(`${C}/filter`, ['slerp', 0.2], slow)).toStrictEqual({ op: 'channel.filter', name: 'cube', kind: 'slerp', params: { tauS: 0.2 } });

    const eager = patched((c) => (c.filters.oneeuro.beta = 500));
    expect(refusal(`${C}/filter`, ['oneeuro'], eager)).toBe('filters.oneeuro.beta must satisfy 0 <= filters.oneeuro.beta <= 100, got 500');
    expect(refusal(`${C}/filter`, ['oneeuro', 2], eager)).toBe('filters.oneeuro.beta must satisfy 0 <= filters.oneeuro.beta <= 100, got 500');
    expect(command(`${C}/filter`, ['oneeuro', 2, 0.5], eager)).toStrictEqual({
      op: 'channel.filter',
      name: 'cube',
      kind: 'oneeuro',
      params: { minCutoffHz: 2, beta: 0.5 },
    });

    const sharp = patched((c) => (c.filters.oneeuro.dCutoffHz = 2000));
    expect(refusal(`${C}/filter`, ['oneeuro', 1, 0.02], sharp)).toBe(
      'filters.oneeuro.dCutoffHz must satisfy 0.001 <= filters.oneeuro.dCutoffHz <= 1000, got 2000',
    );

    const far = patched((c) => (c.filters.kalman.maxPredictS = 0.4));
    expect(refusal(`${C}/filter`, ['kalman', 0.003, 30], far)).toBe('filters.kalman.maxPredictS must satisfy 0 <= filters.kalman.maxPredictS <= 0.25, got 0.4');
    expect(commandOf('channel.filter', `${C}/filter`, ['kalman', 0.003, 30, 0.2], far).params).toStrictEqual({
      measNoiseRad: 0.003,
      accelNoiseRadS2RtHz: 30,
      maxPredictS: 0.2,
    });

    // A Kalman default with no control limit must still be a finite number.
    const unset = patched((c) => (c.filters.kalman.innovationGateRad = NaN));
    expect(refusal(`${C}/filter`, ['kalman'], unset)).toBe('filters.kalman.innovationGateRad must be a finite number, got NaN');
  });

  it('a speed or energy default range must have min < max like given bounds, and the error names the key', () => {
    const flat = patched((c) => (c.channels.value.speedMaxRadS = 0));
    expect(refusal(`${C}/value`, ['speed'], flat)).toBe('minRadS must be less than channels.value.speedMaxRadS, got 0 and 0');
    expect(refusal(`${C}/value`, ['speed', 127], flat)).toMatch(/^speed takes 0, 2 or 3 arguments/);
    expect(commandOf('channel.value', `${C}/value`, ['speed', 0, 2], flat).value).toStrictEqual({ kind: 'speed', axis: UP, min: 0, max: 2, scale: 1 });
    const unset = patched((c) => (c.channels.value.energyMaxRad2S2 = NaN));
    expect(refusal(`${C}/value`, ['energy'], unset)).toBe('channels.value.energyMaxRad2S2 must be a finite number, got NaN');
    expect(commandOf('channel.value', `${C}/value`, ['energy', 0, 2], unset).value).toStrictEqual({ kind: 'energy', axis: UP, min: 0, max: 2, scale: 1 });
  });
});

describe('control grammar: limits come from control.limits', () => {
  const L = LIMITS;
  const O = OTHER_LIMITS;

  /** [address, the arguments before the number, the argument's name, lowest allowed, highest allowed] for each configuration. */
  const bounded = (X: typeof LIMITS): [addr: string, before: ControlArg[], what: string, lo: number, hi: number][] => [
    [`${C}/gain`, [], 'g', 0, X.gainMax],
    [`${C}/filter`, ['slerp'], 'tauS', X.tauSMin, X.tauSMax],
    [`${C}/filter`, ['oneeuro'], 'minCutoffHz', X.cutoffHzMin, X.cutoffHzMax],
    [`${C}/filter`, ['oneeuro', 1], 'beta', 0, X.betaMax],
    [`${C}/filter`, ['oneeuro', 1, 0.02], 'dCutoffHz', X.cutoffHzMin, X.cutoffHzMax],
    [`${C}/filter`, ['kalman', 0.003, 30], 'maxPredictS', 0, X.maxPredictSMax],
    [`${C}/timing`, ['fixed'], 'rateHz', X.rateHzMin, X.rateHzMax],
    [`${C}/timing`, ['fixed', 60, 'interpolate'], 'delayS', 0, X.delaySMax],
    [`${C}/timing`, ['fixed', 60, 'predict', 0], 'maxPredictS', 0, X.maxPredictSMax],
    [`${C}/filter`, ['deadband'], 'deg', 0, 180],
  ];

  it.each([
    ['the base configuration', cfg, L],
    ['another configuration', other, O],
  ] as const)('each bounded number accepts both ends of its range and nothing beyond, in %s', (_label, config, X) => {
    for (const [addr, before, what, lo, hi] of bounded(X)) {
      const at = (v: number): ParsedCommand => parse(addr, [...before, v], config);
      expect(at(lo).ok, `${what} = ${lo}`).toBe(true);
      expect(at(hi).ok, `${what} = ${hi}`).toBe(true);
      expect(at((lo + hi) / 2).ok, `${what} in the middle`).toBe(true);
      const above = hi * 1.001;
      expect(at(above), `${what} = ${above}`).toStrictEqual({ ok: false, error: `${what} must satisfy ${lo} <= ${what} <= ${hi}, got ${above}` });
      const below = lo > 0 ? lo * 0.999 : -0.001;
      expect(at(below), `${what} = ${below}`).toStrictEqual({ ok: false, error: `${what} must satisfy ${lo} <= ${what} <= ${hi}, got ${below}` });
    }
  });

  it('what one configuration refuses the other accepts: the limits are read, not built in', () => {
    expect(parse(`${C}/gain`, [8], cfg).ok).toBe(true);
    expect(refusal(`${C}/gain`, [8], other)).toBe('g must satisfy 0 <= g <= 4, got 8');
    expect(parse(`${C}/timing`, ['fixed', 5], cfg).ok).toBe(true);
    expect(refusal(`${C}/timing`, ['fixed', 5], other)).toBe('rateHz must satisfy 10 <= rateHz <= 100, got 5');
    expect(parse('/mesquite/channel/create', ['ninechars', 'Head'], cfg).ok).toBe(true);
    expect(refusal('/mesquite/channel/create', ['ninechars', 'Head'], other)).toBe('a channel name has 1..8 characters, got 9');
    expect(parse('/mesquite/channel/ninechars/info', [], cfg).ok).toBe(true);
    expect(refusal('/mesquite/channel/ninechars/info', [], other)).toBe('a channel name has 1..8 characters, got 9');
  });

  it('clamp: 0 < deg <= 180, with 0 itself and anything above 180 refused', () => {
    expect(refusal(`${C}/clamp`, [0])).toBe('deg must satisfy 0 < deg <= 180, got 0');
    expect(refusal(`${C}/clamp`, [-10])).toBe('deg must satisfy 0 < deg <= 180, got -10');
    expect(refusal(`${C}/clamp`, [180.001])).toBe('deg must satisfy 0 < deg <= 180, got 180.001');
    expect(parse(`${C}/clamp`, [0.001]).ok).toBe(true);
    expect(parse(`${C}/clamp`, [180]).ok).toBe(true);
  });

  it('a clamp too small for a double is refused: the command never holds a clamp of 0 rad', () => {
    // 1e-323 degrees times π/180 rounds to 0.
    expect(refusal(`${C}/clamp`, [1e-323])).toBe('deg is too small to be an angle: 1e-323 degrees is 0 rad');
    expect(commandOf('channel.clamp', `${C}/clamp`, [1e-300]).clampRad).toBeGreaterThan(0);
  });

  it('value bounds: min < max, checked on what the command holds', () => {
    expect(refusal(`${C}/value`, ['twist', 0, 1, 0, 90, 90])).toBe('minDeg must be less than maxDeg, got 90 and 90');
    expect(refusal(`${C}/value`, ['tilt', 0, 1, 0, 90, -90])).toBe('minDeg must be less than maxDeg, got 90 and -90');
    expect(refusal(`${C}/value`, ['speed', 3, 3])).toBe('minRadS must be less than maxRadS, got 3 and 3');
    expect(refusal(`${C}/value`, ['speed', 5, 1])).toBe('minRadS must be less than maxRadS, got 5 and 1');
    expect(refusal(`${C}/value`, ['energy', 9, 1, 127])).toBe('minRad2S2 must be less than maxRad2S2, got 9 and 1');
    // Two different angles in degrees whose radians are the same double (both round to 0).
    expect(refusal(`${C}/value`, ['twist', 0, 1, 0, 0, 1e-323])).toBe('minDeg must be less than maxDeg, got 0 and 1e-323');
  });

  it('a speed or energy range wider than the largest double is refused: §5 divides by max − min', () => {
    const M = Number.MAX_VALUE;
    // Why: 1 rad/s in −1e308..1e308 is the fraction ½, but in doubles the width is ∞ and every reading gives 0.
    expect((1 - -1e308) / (1e308 - -1e308)).toBe(0);
    expect(refusal(`${C}/value`, ['speed', -1e308, 1e308])).toBe('maxRadS - minRadS must be a finite number, got -1e+308 and 1e+308');
    expect(refusal(`${C}/value`, ['energy', -1e308, 1e308, 127])).toBe('maxRad2S2 - minRad2S2 must be a finite number, got -1e+308 and 1e+308');
    expect(refusal(`${C}/value`, ['speed', -M, M])).toMatch(/^maxRadS - minRadS must be a finite number/);
    // The edge: the ulp of MAX_VALUE is 2^971, so MAX_VALUE + h rounds to ∞ from h = 2^970 on (the tie rounds to the
    // even 2^1024) and to MAX_VALUE just below it (2^970 − 2^918 is the next double down).
    expect(refusal(`${C}/value`, ['speed', -(2 ** 970), M])).toMatch(/^maxRadS - minRadS must be a finite number/);
    expect(commandOf('channel.value', `${C}/value`, ['speed', -(2 ** 970 - 2 ** 918), M]).value).toStrictEqual({
      kind: 'speed',
      axis: UP,
      min: -(2 ** 970 - 2 ** 918),
      max: M,
      scale: 1,
    });
    // A wide range that is accepted keeps its fraction: 1 rad/s in −8.9e307..8.9e307 is exactly ½.
    const wide = commandOf('channel.value', `${C}/value`, ['speed', -8.9e307, 8.9e307]).value;
    if (!wide) throw new Error('expected a value');
    expect((1 - wide.min) / (wide.max - wide.min)).toBe(0.5);
    // Angle bounds cannot get there: in radians each is at most MAX_VALUE · π/180, so the widest span is finite.
    const angles = commandOf('channel.value', `${C}/value`, ['twist', 0, 1, 0, -M, M]).value;
    if (!angles) throw new Error('expected a value');
    expect(Number.isFinite(angles.max - angles.min)).toBe(true);
  });

  it('the scale of a value is 1 or 127 and nothing else', () => {
    for (const s of [0, 2, 126, 128, 1.5, -1, 255]) {
      expect(refusal(`${C}/value`, ['twist', 0, 1, 0, -90, 90, s])).toBe(`the scale must be 1 or 127, got ${s}`);
      expect(refusal(`${C}/value`, ['speed', 0, 3, s])).toBe(`the scale must be 1 or 127, got ${s}`);
    }
  });
});

/** For each form: more arguments than the grammar allows, and the counts of leading arguments that are valid. */
const COUNTS: [addr: string, args: Args, valid: number[]][] = [
  ['/mesquite/hub/ping', [1, 2], [0]],
  ['/mesquite/channel/create', ['cube', 'LeftHand', 'delta', 'absolute', 1], [2, 3]],
  ['/mesquite/channel/list', [1, 2], [0]],
  [`${C}/info`, [1, 2], [0]],
  [`${C}/delete`, [1, 2], [0]],
  [`${C}/pod`, ['Spine', 'Head', 1], [1]],
  [`${C}/mode`, ['delta', 'absolute', 1], [1]],
  [`${C}/zero`, [1, 2], [0]],
  [`${C}/zero-source`, ['own', 'pod', 1], [1]],
  [`${C}/filter`, ['none', 1, 2], [1]],
  [`${C}/filter`, ['slerp', 0.1, 0.2, 0.3], [1, 2]],
  [`${C}/filter`, ['oneeuro', 1, 0.02, 1, 1, 1], [1, 2, 3, 4]],
  [`${C}/filter`, ['kalman', 0.003, 30, 0.1, 0.05, 3, 1, 1, 1], [1, 2, 3, 4, 5, 6, 7]],
  [`${C}/filter`, ['deadband', 1, 2, 3], [1, 2]],
  [`${C}/filter`, ['hold-guard', 1, 0, 1], [2]],
  [`${C}/gain`, [1, 2, 3], [1]],
  [`${C}/axis-lock`, [0, 1, 0, 1, 1], [3]],
  [`${C}/axis-lock`, ['off', 1, 2], [1]],
  [`${C}/swing-only`, [0, 1, 0, 1, 1], [3]],
  [`${C}/swing-only`, ['off', 1, 2], [1]],
  [`${C}/invert`, [1, 0, 1], [1]],
  [`${C}/clamp`, [90, 45, 1], [1]],
  [`${C}/clamp`, ['off', 45, 1], [1]],
  [`${C}/offset`, [0, 0, 0, 1, 1, 1], [4]],
  [`${C}/value`, ['off', 1, 2], [1]],
  [`${C}/value`, ['twist', 0, 1, 0, -90, 90, 127, 1, 1], [1, 4, 6, 7]],
  [`${C}/value`, ['tilt', 0, 1, 0, 0, 90, 127, 1, 1], [1, 4, 6, 7]],
  [`${C}/value`, ['speed', 0, 3, 127, 1, 1], [1, 3, 4]],
  [`${C}/value`, ['energy', 0, 9, 1, 1, 1], [1, 3, 4]],
  [`${C}/timing`, ['on-arrival', 60, 1], [1]],
  [`${C}/timing`, ['fixed', 30, 'predict', 0.02, 0.1, 1, 1], [1, 2, 3, 4, 5]],
  ['/mesquite/pod/LeftHand/zero', [1, 2], [0]],
  ['/mesquite/zero', [1, 2], [0]],
  ['/mesquite/register', ['clear', 1, 2], [1]],
  // box takes any number of pods.
  ['/mesquite/register', ['box', 'Spine', 'LeftHand', 'RightHand', 'Head', 'LeftFoot'], [1, 2, 3, 4, 5, 6]],
];

describe('control grammar: argument counts', () => {
  it.each(COUNTS)('%s %j is accepted with exactly %j leading arguments', (addr, args, valid) => {
    for (let n = 0; n <= args.length; n++) {
      const r = parseCommand(addr, args.slice(0, n), cfg);
      expect(r.ok, `${n} arguments`).toBe(valid.includes(n));
      // A wrong count is a count error of this address, never "unknown command".
      if (!r.ok) expect(r.error, `${n} arguments`).toMatch(/arguments/);
    }
  });

  it('the count table covers every documented address but the reboot', () => {
    const covered = new Set(COUNTS.map(([addr]) => addr.replace('/cube/', '/<name>/').replace('/LeftHand/', '/<pod>/')));
    expect([...covered].sort()).toEqual(
      COMMAND_DOCS.map((d) => d.address)
        .filter((a) => a !== '/mesquite/hub/reboot')
        .sort(),
    );
  });

  it('a count error names the count and the grammar of the form', () => {
    expect(refusal('/mesquite/hub/ping', [1])).toBe('too many arguments (1): expected none');
    expect(refusal('/mesquite/zero', ['now'])).toBe('too many arguments (1): expected none');
    expect(refusal('/mesquite/channel/create', ['cube'])).toBe('missing arguments (1 of 2): expected name pod [absolute|delta]');
    expect(refusal('/mesquite/channel/create', ['cube', 'Head', 'delta', 1])).toBe('too many arguments (4): expected name pod [absolute|delta]');
    expect(refusal(`${C}/gain`)).toBe('missing arguments (0 of 1): expected g');
    expect(refusal(`${C}/gain`, [1, 2])).toBe('too many arguments (2): expected g');
    expect(refusal(`${C}/offset`, [0, 0, 1])).toBe('missing arguments (3 of 4): expected x y z w');
    expect(refusal(`${C}/axis-lock`, [0, 1])).toBe('missing arguments (2 of 3): expected x y z or off');
    expect(refusal(`${C}/axis-lock`, ['off', 1])).toBe('too many arguments (2): expected off');
    expect(refusal(`${C}/clamp`)).toBe('missing arguments (0 of 1): expected deg or off');
    expect(refusal(`${C}/filter`)).toMatch(/^missing arguments \(0 of 1\): expected none or slerp \[tauS\] or oneeuro /);
    expect(refusal(`${C}/filter`, ['slerp', 0.1, 0.2])).toBe('too many arguments (3): expected slerp [tauS]');
    expect(refusal(`${C}/filter`, ['oneeuro', 1, 0.02, 1, 1])).toBe('too many arguments (5): expected oneeuro [minCutoffHz [beta [dCutoffHz]]]');
    expect(refusal(`${C}/filter`, ['none', 1])).toBe('too many arguments (2): expected none');
    expect(refusal(`${C}/filter`, ['deadband', 1, 2])).toBe('too many arguments (3): expected deadband [deg]');
    expect(refusal(`${C}/filter`, ['hold-guard'])).toBe('missing arguments (1 of 2): expected hold-guard 0|1');
    expect(refusal(`${C}/value`, ['twist', 0, 1])).toBe('twist takes 0, 3, 5 or 6 arguments after its kind (x y z [minDeg maxDeg [1|127]]), got 2');
    expect(refusal(`${C}/value`, ['tilt', 0, 1, 0, 90])).toBe('tilt takes 0, 3, 5 or 6 arguments after its kind (x y z [minDeg maxDeg [1|127]]), got 4');
    expect(refusal(`${C}/value`, ['speed', 1])).toBe('speed takes 0, 2 or 3 arguments after its kind (minRadS maxRadS [1|127]), got 1');
    expect(refusal(`${C}/value`, ['energy', 0, 9, 1, 1])).toBe('energy takes 0, 2 or 3 arguments after its kind (minRad2S2 maxRad2S2 [1|127]), got 4');
    expect(refusal(`${C}/value`, ['off', 1])).toBe('too many arguments (2): expected off');
    expect(refusal(`${C}/timing`, ['on-arrival', 60])).toBe('too many arguments (2): expected on-arrival');
    expect(refusal(`${C}/timing`, ['fixed', 60, 'predict', 0, 0.1, 1])).toBe(
      'too many arguments (6): expected fixed [rateHz [interpolate|predict [delayS [maxPredictS]]]]',
    );
    expect(refusal('/mesquite/register')).toBe('missing arguments (0 of 1): expected box [reference [pod ...]] or clear');
    expect(refusal('/mesquite/register', ['clear', 'Spine'])).toBe('too many arguments (2): expected clear');
    expect(refusal('/mesquite/pod/Head/zero', [1])).toBe('too many arguments (1): expected none');
  });
});

describe('control grammar: argument types', () => {
  it('a string is never read as a number: every number of every valid form, sent as a string, is refused', () => {
    const accepted: string[] = [];
    for (const [addr, args] of VALID) {
      args.forEach((a, i) => {
        if (typeof a !== 'number') return;
        const r = parse(addr, args.map((x, k) => (k === i ? String(a) : x)));
        if (r.ok) accepted.push(`${addr} ${JSON.stringify(args)} with argument ${i} as a string`);
      });
    }
    expect(accepted).toEqual([]);
  });

  it('null, a list, an object, nothing, NaN or an infinity in place of any number is refused, in every form', () => {
    const accepted: string[] = [];
    let tried = 0;
    for (const [addr, args] of VALID) {
      args.forEach((a, i) => {
        if (typeof a !== 'number') return;
        for (const wrong of [null, [a], { value: a }, undefined, NaN, Infinity, -Infinity, '']) {
          tried++;
          const r = parse(addr, args.map((x, k) => (k === i ? wrong : x)));
          if (r.ok || r.error === 'unknown command') accepted.push(`${addr} ${JSON.stringify(args)} with ${String(wrong)} at ${i}`);
        }
      });
    }
    expect(accepted).toEqual([]);
    expect(tried).toBeGreaterThan(500);
  });

  it('a boolean is a number only for a 0|1 argument', () => {
    const wrong: string[] = [];
    for (const [addr, args, expected] of VALID) {
      const isFlag = expected.op === 'channel.invert' || expected.op === 'channel.hold-guard';
      args.forEach((a, i) => {
        if (typeof a !== 'number') return;
        for (const b of [true, false]) {
          const r = parse(addr, args.map((x, k) => (k === i ? b : x)));
          if (r.ok !== isFlag) wrong.push(`${addr} ${JSON.stringify(args)} with ${b} at ${i}`);
        }
      });
    }
    expect(wrong).toEqual([]);
  });

  it('a number, null, a boolean or a list in place of any word, name or pod is refused, in every form', () => {
    const accepted: string[] = [];
    for (const [addr, args] of VALID) {
      args.forEach((a, i) => {
        if (typeof a !== 'string') return;
        // −1 is outside every numeric rule too, so `clamp off` turned into `clamp -1` is still an error.
        for (const wrong of [-1, null, true, false, [a], undefined]) {
          const r = parse(addr, args.map((x, k) => (k === i ? wrong : x)));
          if (r.ok) accepted.push(`${addr} ${JSON.stringify(args)} with ${String(wrong)} at ${i}`);
        }
      });
    }
    expect(accepted).toEqual([]);
  });

  it('a type error names the argument, the rule and what was sent', () => {
    expect(refusal(`${C}/gain`, ['1'])).toBe('g must be a number, got "1"');
    expect(refusal(`${C}/gain`, [null])).toBe('g must be a number, got null');
    expect(refusal(`${C}/gain`, [true])).toBe('g must be a number, got true');
    expect(refusal(`${C}/gain`, [[1]])).toBe('g must be a number, got <list>');
    expect(refusal(`${C}/gain`, [{ g: 1 }])).toBe('g must be a number, got <object>');
    expect(refusal(`${C}/gain`, [NaN])).toBe('g must be a finite number, got NaN');
    expect(refusal(`${C}/gain`, [Infinity])).toBe('g must be a finite number, got Infinity');
    expect(refusal(`${C}/invert`, ['1'])).toBe('invert must be 0 or 1 (or true/false), got "1"');
    expect(refusal(`${C}/invert`, [2])).toBe('invert must be 0 or 1 (or true/false), got 2');
    expect(refusal(`${C}/invert`, [0.5])).toBe('invert must be 0 or 1 (or true/false), got 0.5');
    expect(refusal(`${C}/invert`, [null])).toBe('invert must be 0 or 1 (or true/false), got null');
    expect(refusal(`${C}/filter`, ['hold-guard', 'on'])).toBe('hold-guard must be 0 or 1 (or true/false), got "on"');
    expect(refusal(`${C}/clamp`, ['90'])).toBe('deg must be a number or off, got "90"');
    expect(refusal(`${C}/clamp`, ['on'])).toBe('deg must be a number or off, got "on"');
    expect(refusal(`${C}/clamp`, [null])).toBe('deg must be a number or off, got null');
    expect(refusal(`${C}/offset`, [0, 0, 0, '1'])).toBe('w must be a number, got "1"');
    expect(refusal(`${C}/axis-lock`, [0, '1', 0])).toBe('y must be a number, got "1"');
    expect(refusal(`${C}/axis-lock`, ['on'])).toBe('the axis must be x y z or off, got "on"');
    expect(refusal(`${C}/swing-only`, [0, 1, null])).toBe('z must be a number, got null');
    expect(refusal(`${C}/filter`, ['slerp', '0.1'])).toBe('tauS must be a number, got "0.1"');
    expect(refusal(`${C}/filter`, ['oneeuro', 1, 'fast'])).toBe('beta must be a number, got "fast"');
    expect(refusal(`${C}/filter`, ['kalman', 0.01, 20, 0.1, 0.05, 3, 'x'])).toBe('innovationGateRad must be a number, got "x"');
    expect(refusal(`${C}/filter`, ['kalman', NaN])).toBe('measNoiseRad must be a finite number, got NaN');
    expect(refusal(`${C}/filter`, ['deadband', 'off'])).toBe('deg must be a number, got "off"');
    expect(refusal(`${C}/value`, ['twist', 0, 1, 0, '-90', 90])).toBe('minDeg must be a number, got "-90"');
    expect(refusal(`${C}/value`, ['speed', 0, null])).toBe('maxRadS must be a number, got null');
    expect(refusal(`${C}/value`, ['twist', 0, 1, 0, -90, 90, '127'])).toBe('the scale must be 1 or 127, got "127"');
    expect(refusal(`${C}/value`, ['speed', 0, 3, true])).toBe('the scale must be 1 or 127, got true');
    expect(refusal(`${C}/timing`, ['fixed', '60'])).toBe('rateHz must be a number, got "60"');
    expect(refusal(`${C}/timing`, ['fixed', 60, 1])).toBe('method must be interpolate or predict, got 1');
    expect(refusal(`${C}/timing`, ['fixed', 60, 'predict', '0'])).toBe('delayS must be a number, got "0"');
    expect(refusal(`${C}/timing`, ['fixed', 60, 'predict', 0, null])).toBe('maxPredictS must be a number, got null');
  });

  it('null is never taken for "use the default": an optional argument sent as null is refused', () => {
    expect(refusal(`${C}/filter`, ['slerp', null])).toBe('tauS must be a number, got null');
    expect(refusal(`${C}/filter`, ['deadband', null])).toBe('deg must be a number, got null');
    expect(refusal(`${C}/timing`, ['fixed', null])).toBe('rateHz must be a number, got null');
    expect(refusal(`${C}/timing`, ['fixed', 60, null])).toBe('method must be interpolate or predict, got null');
    expect(refusal('/mesquite/channel/create', ['cube', 'Head', null])).toBe('mode must be absolute or delta, got null');
    expect(refusal('/mesquite/register', ['box', null])).toMatch(/^the reference must be a pod name \(.*\), got null$/);
    expect(refusal(`${C}/value`, ['twist', null, null, null])).toBe('x must be a number, got null');
  });

  it('a hole in a sparse argument list is no argument: it is refused in every slot of every form', () => {
    const list = TABLE_1_1.join(', ');
    /** `args` with slot `hole` left empty, as `[a, , b]` leaves it (a hole, not a stored undefined). */
    const holed = (args: Args, hole: number): Args => {
      const out = new Array<ControlArg>(args.length);
      args.forEach((a, k) => {
        if (k !== hole) out[k] = a;
      });
      return out;
    };
    expect(refusal('/mesquite/register', holed(['box', 'Spine', 'Head'], 1))).toBe(`the reference must be a pod name (${list}), got <undefined>`);
    expect(refusal('/mesquite/register', holed(['box', 'Spine', 'LeftHand', 'Head'], 2))).toBe(`pod must be a pod name (${list}), got <undefined>`);
    expect(refusal('/mesquite/register', new Array<ControlArg>(3).fill('box', 0, 1))).toBe(`the reference must be a pod name (${list}), got <undefined>`);
    const accepted: string[] = [];
    let tried = 0;
    for (const [addr, args] of VALID) {
      for (let i = 0; i < args.length; i++) {
        const sparse = holed(args, i);
        expect(i in sparse).toBe(false);
        tried++;
        const r = parse(addr, sparse);
        if (r.ok) accepted.push(`${addr} ${JSON.stringify(args)} with a hole at ${i}: ${JSON.stringify(r.command)}`);
      }
    }
    expect(accepted).toEqual([]);
    expect(tried).toBeGreaterThan(150);
  });

  it('−0 on the wire is the number 0: no command holds a negative zero', () => {
    expect(Object.is(commandOf('channel.gain', `${C}/gain`, [-0]).gain, 0)).toBe(true);
    expect(commandOf('channel.part', `${C}/axis-lock`, [-0, 1, -0]).part).toStrictEqual({ kind: 'twist', axis: [0, 1, 0] });
    expect(commandOf('channel.offset', `${C}/offset`, [-0, -0, -0, 1]).q).toStrictEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(commandOf('channel.value', `${C}/value`, ['tilt', 0, 1, 0, -0, 90]).value).toStrictEqual({ kind: 'tilt', axis: [0, 1, 0], min: 0, max: PI / 2, scale: 1 });
    expect(commandOf('channel.value', `${C}/value`, ['speed', -0, 3]).value).toStrictEqual({ kind: 'speed', axis: [0, 1, 0], min: 0, max: 3, scale: 1 });
    expect(Object.is(commandOf('channel.deadband', `${C}/filter`, ['deadband', -0]).deadbandRad, 0)).toBe(true);
    expect(commandOf('channel.timing', `${C}/timing`, ['fixed', 60, 'predict', -0, -0]).timing).toStrictEqual({
      kind: 'fixed',
      rateHz: 60,
      method: 'predict',
      delayS: 0,
      maxPredictS: 0,
    });
    expect(commandOf('channel.invert', `${C}/invert`, [-0]).on).toBe(false);
    // A negative bound so small that its radians underflow is 0, not −0.
    expect(Object.is(commandOf('channel.value', `${C}/value`, ['twist', 0, 1, 0, -1e-323, 90]).value?.min, 0)).toBe(true);
  });
});

describe('control grammar: names, pods and words', () => {
  it('a number where a name is expected is refused with the text of the contract', () => {
    expect(parse('/mesquite/channel/create', [5, 'LeftHand'])).toStrictEqual({ ok: false, error: NAME_STARTS });
    expect(parse('/mesquite/channel/create', [0, 'LeftHand'])).toStrictEqual({ ok: false, error: NAME_STARTS });
    expect(parse('/mesquite/channel/create', [1.5, 'LeftHand', 'delta'])).toStrictEqual({ ok: false, error: NAME_STARTS });
    expect(parse('/mesquite/channel/5/gain', [1])).toStrictEqual({ ok: false, error: NAME_STARTS });
  });

  it('a name with a leading digit, or another leading character that is not a letter or _, is refused', () => {
    for (const name of ['9lives', '0', '1cube', '-x', '.x', ' cube', '*', '?', '#1', '[a]', '{a}', 'école']) {
      expect(refusal('/mesquite/channel/create', [name, 'LeftHand'])).toBe(NAME_STARTS);
      expect(refusal(`/mesquite/channel/${name}/info`)).toBe(NAME_STARTS);
    }
    for (const notText of [true, false, null, ['cube'], { name: 'cube' }, undefined]) {
      expect(refusal('/mesquite/channel/create', [notText, 'LeftHand'])).toBe(NAME_STARTS);
    }
  });

  it('a name has 1..nameMaxLength characters', () => {
    expect(refusal('/mesquite/channel/create', ['', 'LeftHand'])).toBe('a channel name has 1..32 characters, got 0');
    expect(refusal('/mesquite/channel//info')).toBe('a channel name has 1..32 characters, got 0');
    expect(refusal('/mesquite/channel/create', ['x'.repeat(33), 'LeftHand'])).toBe('a channel name has 1..32 characters, got 33');
    expect(refusal(`/mesquite/channel/${'x'.repeat(33)}/gain`, [1])).toBe('a channel name has 1..32 characters, got 33');
    expect(refusal('/mesquite/channel/create', ['x'.repeat(5000), 'LeftHand'])).toBe('a channel name has 1..32 characters, got 5000');
    expect(parse('/mesquite/channel/create', ['x'.repeat(32), 'LeftHand']).ok).toBe(true);
    expect(parse('/mesquite/channel/create', ['x', 'LeftHand']).ok).toBe(true);
  });

  it('a name has only ASCII letters, digits, _, . and -', () => {
    for (const name of ['a b', 'a/b', 'café', 'a*', 'a?', 'a#b', 'a,b', 'a[1]', 'a{b}', 'a:b', 'a\n', 'a\u0000', 'a\\b', 'a"b', 'a+b', 'a@b']) {
      expect(refusal('/mesquite/channel/create', [name, 'LeftHand'])).toMatch(/^a channel name has only ASCII letters, digits, _, \. and -, got "/);
    }
    for (const name of ['a b', 'café', 'a*', 'a?', 'a#b', 'a,b', 'a[1]', 'a{b}', 'a:b', 'a\n']) {
      expect(refusal(`/mesquite/channel/${name}/info`)).toMatch(/^a channel name has only ASCII letters, digits, _, \. and -, got "/);
    }
    expect(refusal('/mesquite/channel/create', ['a b', 'LeftHand'])).toBe('a channel name has only ASCII letters, digits, _, . and -, got "a b"');
  });

  it('an unknown pod is refused, and the error lists the pods: the phone, another case and a pod id are not pod names', () => {
    const list = TABLE_1_1.join(', ');
    expect(refusal('/mesquite/channel/create', ['cube', 'Hips'])).toBe(`pod must be a pod name (${list}), got "Hips"`);
    expect(refusal('/mesquite/channel/create', ['cube', 'lefthand'])).toBe(`pod must be a pod name (${list}), got "lefthand"`);
    expect(refusal('/mesquite/channel/create', ['cube', 5])).toBe(`pod must be a pod name (${list}), got 5`);
    expect(refusal('/mesquite/channel/create', ['cube', ''])).toBe(`pod must be a pod name (${list}), got ""`);
    expect(refusal(`${C}/pod`, ['Tail'])).toBe(`pod must be a pod name (${list}), got "Tail"`);
    expect(refusal(`${C}/pod`, [' Head'])).toBe(`pod must be a pod name (${list}), got " Head"`);
    expect(refusal('/mesquite/pod/Tail/zero')).toBe(`the pod of the address must be a pod name (${list}), got "Tail"`);
    expect(refusal('/mesquite/pod/Hips/zero')).toBe(`the pod of the address must be a pod name (${list}), got "Hips"`);
    expect(refusal('/mesquite/pod/5/zero')).toBe(`the pod of the address must be a pod name (${list}), got "5"`);
    expect(refusal('/mesquite/pod//zero')).toBe(`the pod of the address must be a pod name (${list}), got ""`);
    expect(refusal('/mesquite/register', ['box', 'Tail'])).toBe(`the reference must be a pod name (${list}), got "Tail"`);
    expect(refusal('/mesquite/register', ['box', 'Spine', 'Tail'])).toBe(`pod must be a pod name (${list}), got "Tail"`);
    expect(refusal('/mesquite/register', ['box', 'Spine', 'Head', 3])).toBe(`pod must be a pod name (${list}), got 3`);
    // Names that an object would inherit are not pods either.
    for (const inherited of ['constructor', 'toString', '__proto__', 'length', '0']) {
      expect(refusal(`${C}/pod`, [inherited])).toBe(`pod must be a pod name (${list}), got "${inherited}"`);
    }
  });

  it('an unknown kind or word is refused, and the error lists the words; words are case-sensitive', () => {
    expect(refusal(`${C}/filter`, ['median'])).toBe('the filter kind must be none, slerp, oneeuro, kalman, deadband or hold-guard, got "median"');
    expect(refusal(`${C}/filter`, ['None'])).toBe('the filter kind must be none, slerp, oneeuro, kalman, deadband or hold-guard, got "None"');
    expect(refusal(`${C}/filter`, [1])).toBe('the filter kind must be none, slerp, oneeuro, kalman, deadband or hold-guard, got 1');
    expect(refusal(`${C}/filter`, ['constructor'])).toBe('the filter kind must be none, slerp, oneeuro, kalman, deadband or hold-guard, got "constructor"');
    expect(refusal(`${C}/mode`, ['relative'])).toBe('mode must be absolute or delta, got "relative"');
    expect(refusal(`${C}/mode`, ['Delta'])).toBe('mode must be absolute or delta, got "Delta"');
    expect(refusal('/mesquite/channel/create', ['cube', 'Head', 'relative'])).toBe('mode must be absolute or delta, got "relative"');
    expect(refusal(`${C}/zero-source`, ['channel'])).toBe('the zero source must be pod or own, got "channel"');
    expect(refusal(`${C}/value`, ['roll'])).toBe('the value kind must be off, twist, tilt, speed or energy, got "roll"');
    expect(refusal(`${C}/value`, [1])).toBe('the value kind must be off, twist, tilt, speed or energy, got 1');
    expect(refusal(`${C}/timing`, ['fixed-rate'])).toBe('the timing must be on-arrival or fixed, got "fixed-rate"');
    expect(refusal(`${C}/timing`, [60])).toBe('the timing must be on-arrival or fixed, got 60');
    expect(refusal(`${C}/timing`, ['fixed', 60, 'extrapolate'])).toBe('method must be interpolate or predict, got "extrapolate"');
    expect(refusal('/mesquite/register', ['sphere'])).toBe('the registration must be box or clear, got "sphere"');
    expect(refusal('/mesquite/register', ['Box'])).toBe('the registration must be box or clear, got "Box"');
    expect(refusal('/mesquite/register', ['Spine'])).toBe('the registration must be box or clear, got "Spine"');
  });

  it('the words of the contract are the kinds of the shared types', () => {
    expect([...FILTER_KINDS]).toEqual(['none', 'slerp', 'oneeuro', 'kalman']);
    expect([...VALUE_KINDS]).toEqual(['twist', 'tilt', 'speed', 'energy']);
  });
});

describe('control grammar: unknown addresses', () => {
  const UNKNOWN = [
    '',
    '/',
    '/mesquite',
    '/mesquite/',
    'mesquite/zero',
    ' /mesquite/zero',
    '/mesquite/zero ',
    '/mesquite/zero/',
    '/mesquite/Zero',
    '/mesquite//zero',
    '/other/zero',
    '/mesquite/channel',
    '/mesquite/channel/',
    '/mesquite/channel/cube',
    '/mesquite/channel/cube/',
    '/mesquite/channel/cube/quat',
    '/mesquite/channel/cube/state',
    '/mesquite/channel/cube/Gain',
    '/mesquite/channel/cube/gain/',
    '/mesquite/channel/cube/gain/2',
    '/mesquite/channel/cube/value/twist',
    '/mesquite/channel/cube/axis_lock',
    '/mesquite/channel/cube/deadband',
    '/mesquite/channel/cube/hold-guard',
    '/mesquite/channel/cube/create',
    '/mesquite/channel/cube/list',
    '/mesquite/channel/cube/constructor',
    '/mesquite/channel/cube/__proto__',
    '/mesquite/channel/cube/toString',
    '/mesquite/channel/cube/hasOwnProperty',
    '/mesquite/channel/9x/quat',
    '/mesquite/channel/create/',
    '/mesquite/channel/list/',
    '/mesquite/channels/list',
    '/mesquite/pod',
    '/mesquite/pod/zero',
    '/mesquite/pod/LeftHand',
    '/mesquite/pod/LeftHand/quat',
    '/mesquite/pod/LeftHand/raw',
    '/mesquite/pod/LeftHand/zero/',
    '/mesquite/pod/LeftHand/Zero',
    '/mesquite/phone/zero',
    '/mesquite/register/box',
    '/mesquite/register/',
    '/mesquite/control/reply',
    '/mesquite/hub',
    '/mesquite/hub/',
    '/mesquite/hub/status',
    '/mesquite/hub/Ping',
    '/mesquite/hub/ping/',
  ];

  it.each(UNKNOWN)('%j is "unknown command", with or without arguments', (addr) => {
    for (const args of [[], [1], ['cube', 'LeftHand'], [1, 'yes']]) {
      expect(parse(addr, args)).toStrictEqual({ ok: false, error: 'unknown command' });
    }
  });

  it('an address or an argument list of the wrong type is refused without throwing', () => {
    for (const addr of [null, undefined, 5, {}, ['/mesquite/zero']]) {
      expect(parseCommand(addr as unknown as string, [], cfg)).toStrictEqual({ ok: false, error: 'unknown command' });
    }
    for (const args of [null, undefined, 'box', 5, { 0: 'box', length: 1 }]) {
      expect(parseCommand('/mesquite/register', args as unknown as Args, cfg)).toStrictEqual({ ok: false, error: 'the arguments must be a list' });
      expect(parseCommand(`${C}/gain`, args as unknown as Args, cfg)).toStrictEqual({ ok: false, error: 'the arguments must be a list' });
    }
  });

  it('the address decides first: an unknown address is "unknown command" even when its argument list is not a list', () => {
    for (const addr of ['/mesquite/nothing', '/mesquite/channel/cube/quat', '/mesquite/hub/status', '']) {
      for (const args of [null, undefined, 'box', 5, { 0: 'box', length: 1 }]) {
        expect(parseCommand(addr, args as unknown as Args, cfg)).toStrictEqual({ ok: false, error: 'unknown command' });
      }
    }
  });

  it('an unknown verb is "unknown command" even when the name is bad; a known verb with a bad name is a name error', () => {
    expect(refusal('/mesquite/channel/9x/quat')).toBe('unknown command');
    expect(refusal('/mesquite/channel/9x/gain', [1])).toBe(NAME_STARTS);
  });
});

describe('hub commands (rule 0.3): ping is the only one, and reboot is refused', () => {
  it('ping takes no argument and gives hub.ping', () => {
    expect(parse('/mesquite/hub/ping')).toStrictEqual({ ok: true, command: { op: 'hub.ping' } });
    for (const args of [[1], [0], ['all'], [true], [null], [1, 2]]) {
      expect(refusal('/mesquite/hub/ping', args)).toMatch(/^too many arguments/);
    }
  });

  it("reboot is refused with session 1's text, word for word, whatever its arguments", () => {
    for (const args of [[], [1], [0x01], ['yes'], [1, 'yes'], ['confirm', 'confirm'], [true], [null], [[1]], ['x'.repeat(5000)], Array.from({ length: 50 }, () => 1)]) {
      expect(parse('/mesquite/hub/reboot', args)).toStrictEqual({ ok: false, error: REBOOT_TEXT });
    }
    // Also with an argument list that is not a list.
    expect(parseCommand('/mesquite/hub/reboot', null as unknown as Args, cfg)).toStrictEqual({ ok: false, error: REBOOT_TEXT });
    expect(REBOOT_TEXT).toBe('not implemented yet: M5 (human action only, with a confirmation)');
  });

  it('no address near the hub gives a command: every spelling but the exact ping is refused', () => {
    const prefixes = ['/mesquite/hub/', '/mesquite/hub//', '/mesquite/Hub/', '/mesquite/HUB/', '/hub/', '/mesquite/', '/mesquite/pod/hub/', '/mesquite/channel/hub/'];
    const words = [
      'ping',
      'Ping',
      'PING',
      'ping/',
      'ping/1',
      'ping/reboot',
      ' ping',
      'ping ',
      'ping\u0000',
      'reboot',
      'Reboot',
      'REBOOT',
      'reboot/',
      'reboot/confirm',
      'reboot/1',
      'reboot all',
      'reboot-all',
      'reboot_all',
      'rebootAllPods',
      'restart',
      'reset',
      'cmd',
      'cmd/1',
      'command',
      '1',
      '01',
      '0x01',
      '2',
      'flash',
      'ota',
      'dfu',
      'bootloader',
      'write',
      'send',
      'raw',
      'status',
      '',
    ];
    const argSets: ControlArg[][] = [[], [1], [2], ['yes'], ['confirm'], [1, 'yes'], [true], [null], ['reboot'], [1, 2, 3, 4]];
    let commands = 0;
    let tried = 0;
    for (const prefix of prefixes) {
      for (const word of words) {
        for (const args of argSets) {
          tried++;
          const addr = prefix + word;
          const r = parse(addr, args);
          if (addr === '/mesquite/hub/reboot') {
            expect(r).toStrictEqual({ ok: false, error: REBOOT_TEXT });
          } else if (addr === '/mesquite/hub/ping' && args.length === 0) {
            commands++;
            expect(r).toStrictEqual({ ok: true, command: { op: 'hub.ping' } });
          } else {
            expect(r.ok, `${JSON.stringify(addr)} ${JSON.stringify(args)}`).toBe(false);
          }
        }
      }
    }
    expect(commands).toBe(1);
    expect(tried).toBe(prefixes.length * words.length * argSets.length);
  });
});

/** One message as an OSC client sends it: encoded by the osc-min library, decoded by the bridge's own decoder. */
type OscArg = { type: 'integer' | 'float' | 'double'; value: number } | { type: 'bigint'; value: bigint } | { type: 'string'; value: string } | { type: 'true' | 'false' | 'null' };
const oi = (value: number): OscArg => ({ type: 'integer', value });
const of32 = (value: number): OscArg => ({ type: 'float', value });
const od = (value: number): OscArg => ({ type: 'double', value });
const oh = (value: number): OscArg => ({ type: 'bigint', value: BigInt(value) });
const os = (value: string): OscArg => ({ type: 'string', value });
const oT: OscArg = { type: 'true' };
const oF: OscArg = { type: 'false' };
const oN: OscArg = { type: 'null' };

function overOsc(address: string, ...args: OscArg[]): { types: string; result: ParsedCommand } {
  const packet = oscMin.toBuffer({ address, args });
  const [m] = decodeOsc(new Uint8Array(packet.buffer, packet.byteOffset, packet.byteLength));
  expect(m.addr).toBe(address);
  return { types: m.types, result: parseCommand(m.addr, m.args, cfg) };
}

describe('control grammar: OSC typing (bytes from an OSC encoder, through the decoder, into the parser)', () => {
  it('an int where a float is expected is accepted: Max sends `gain 1` as an int', () => {
    const gain = overOsc(`${C}/gain`, oi(1));
    expect(gain.types).toBe('i');
    expect(gain.result).toStrictEqual({ ok: true, command: { op: 'channel.gain', name: 'cube', gain: 1 } });
    expect(overOsc(`${C}/filter`, os('slerp'), oi(1)).result).toStrictEqual({
      ok: true,
      command: { op: 'channel.filter', name: 'cube', kind: 'slerp', params: { tauS: 1 } },
    });
    expect(overOsc(`${C}/clamp`, oi(90)).result).toStrictEqual({ ok: true, command: { op: 'channel.clamp', name: 'cube', clampRad: PI / 2 } });
    expect(overOsc(`${C}/offset`, oi(0), oi(0), oi(0), oi(1)).result).toStrictEqual({
      ok: true,
      command: { op: 'channel.offset', name: 'cube', q: { x: 0, y: 0, z: 0, w: 1 } },
    });
    expect(overOsc(`${C}/axis-lock`, oi(0), oi(1), oi(0)).result).toStrictEqual({
      ok: true,
      command: { op: 'channel.part', name: 'cube', part: { kind: 'twist', axis: [0, 1, 0] } },
    });
    expect(overOsc(`${C}/timing`, os('fixed'), oi(30), os('predict'), oi(0), oi(0)).result).toStrictEqual({
      ok: true,
      command: { op: 'channel.timing', name: 'cube', timing: { kind: 'fixed', rateHz: 30, method: 'predict', delayS: 0, maxPredictS: 0 } },
    });
    expect(overOsc(`${C}/value`, os('twist'), oi(0), oi(1), oi(0), oi(-90), oi(90), oi(127)).result).toStrictEqual({
      ok: true,
      command: { op: 'channel.value', name: 'cube', value: { kind: 'twist', axis: [0, 1, 0], min: -PI / 2, max: PI / 2, scale: 127 } },
    });
  });

  it('a number is accepted as OSC i, f, d or h, and arrives as the number it was', () => {
    for (const [tag, arg] of [
      ['i', oi(2)],
      ['f', of32(2)],
      ['d', od(2)],
      ['h', oh(2)],
    ] as const) {
      const r = overOsc(`${C}/gain`, arg);
      expect(r.types).toBe(tag);
      expect(r.result).toStrictEqual({ ok: true, command: { op: 'channel.gain', name: 'cube', gain: 2 } });
    }
    // A float32 carries the nearest float32; a double carries the number itself. Neither is rounded again.
    expect(overOsc(`${C}/gain`, of32(0.1)).result).toStrictEqual({ ok: true, command: { op: 'channel.gain', name: 'cube', gain: Math.fround(0.1) } });
    expect(overOsc(`${C}/gain`, od(0.1)).result).toStrictEqual({ ok: true, command: { op: 'channel.gain', name: 'cube', gain: 0.1 } });
    expect(overOsc(`${C}/timing`, os('fixed'), oh(60)).result).toMatchObject({ ok: true, command: { timing: { rateHz: 60 } } });
  });

  it('a 0|1 argument takes the ints 0 and 1, the floats 0 and 1, and OSC T and F', () => {
    const expected = (on: boolean) => ({ ok: true, command: { op: 'channel.invert', name: 'cube', on } });
    expect(overOsc(`${C}/invert`, oi(0)).result).toStrictEqual(expected(false));
    expect(overOsc(`${C}/invert`, oi(1)).result).toStrictEqual(expected(true));
    expect(overOsc(`${C}/invert`, of32(0)).result).toStrictEqual(expected(false));
    expect(overOsc(`${C}/invert`, of32(1)).result).toStrictEqual(expected(true));
    expect(overOsc(`${C}/invert`, oT)).toStrictEqual({ types: 'T', result: expected(true) });
    expect(overOsc(`${C}/invert`, oF)).toStrictEqual({ types: 'F', result: expected(false) });
    expect(overOsc(`${C}/filter`, os('hold-guard'), oT).result).toStrictEqual({ ok: true, command: { op: 'channel.hold-guard', name: 'cube', on: true } });
    expect(overOsc(`${C}/filter`, os('hold-guard'), oF).result).toStrictEqual({ ok: true, command: { op: 'channel.hold-guard', name: 'cube', on: false } });
    expect(overOsc(`${C}/invert`, oi(2)).result).toStrictEqual({ ok: false, error: 'invert must be 0 or 1 (or true/false), got 2' });
  });

  it('T and F are not numbers: only a 0|1 argument takes them', () => {
    expect(overOsc(`${C}/gain`, oT).result).toStrictEqual({ ok: false, error: 'g must be a number, got true' });
    expect(overOsc(`${C}/clamp`, oF).result).toStrictEqual({ ok: false, error: 'deg must be a number or off, got false' });
    expect(overOsc(`${C}/value`, os('speed'), oi(0), oi(3), oT).result).toStrictEqual({ ok: false, error: 'the scale must be 1 or 127, got true' });
  });

  it('OSC N (null) where a value is needed is refused', () => {
    const gain = overOsc(`${C}/gain`, oN);
    expect(gain.types).toBe('N');
    expect(gain.result).toStrictEqual({ ok: false, error: 'g must be a number, got null' });
    expect(overOsc(`${C}/invert`, oN).result).toStrictEqual({ ok: false, error: 'invert must be 0 or 1 (or true/false), got null' });
    expect(overOsc('/mesquite/channel/create', oN, os('Head')).result).toStrictEqual({ ok: false, error: NAME_STARTS });
    expect(overOsc('/mesquite/channel/create', os('cube'), oN).result.ok).toBe(false);
    expect(overOsc(`${C}/filter`, os('slerp'), oN).result).toStrictEqual({ ok: false, error: 'tauS must be a number, got null' });
    expect(overOsc(`${C}/timing`, os('fixed'), oN).result).toStrictEqual({ ok: false, error: 'rateHz must be a number, got null' });
    expect(overOsc('/mesquite/zero', oN).result).toStrictEqual({ ok: false, error: 'too many arguments (1): expected none' });
  });

  it('an OSC string is never read as a number, and a number is never read as a name', () => {
    expect(overOsc(`${C}/gain`, os('1')).result).toStrictEqual({ ok: false, error: 'g must be a number, got "1"' });
    expect(overOsc(`${C}/invert`, os('1')).result).toStrictEqual({ ok: false, error: 'invert must be 0 or 1 (or true/false), got "1"' });
    expect(overOsc('/mesquite/channel/create', oi(7), os('Head')).result).toStrictEqual({ ok: false, error: NAME_STARTS });
    expect(overOsc('/mesquite/channel/create', os('cube'), os('LeftHand'), os('delta')).result).toStrictEqual({
      ok: true,
      command: { op: 'channel.create', name: 'cube', pod: 'LeftHand', mode: 'delta' },
    });
  });

  it('a message without arguments, and a float infinity or NaN', () => {
    expect(overOsc('/mesquite/zero')).toStrictEqual({ types: '', result: { ok: true, command: { op: 'zero.all' } } });
    expect(overOsc(`${C}/gain`, of32(Infinity)).result).toStrictEqual({ ok: false, error: 'g must be a finite number, got Infinity' });
    expect(overOsc(`${C}/gain`, of32(NaN)).result).toStrictEqual({ ok: false, error: 'g must be a finite number, got NaN' });
    // −0.0 as a float32 is 0.
    const zero = overOsc(`${C}/gain`, of32(-0));
    expect(zero.result.ok && zero.result.command.op === 'channel.gain' && Object.is(zero.result.command.gain, 0)).toBe(true);
  });
});

describe('control grammar: JSON typing (the WebSocket /control path)', () => {
  const overJson = (text: string): ParsedCommand => {
    const m = JSON.parse(text) as { addr: string; args: ControlArg[] };
    return parseCommand(m.addr, m.args, cfg);
  };

  it('JSON numbers, true and false', () => {
    expect(overJson('{"addr":"/mesquite/channel/cube/gain","args":[1]}')).toStrictEqual({ ok: true, command: { op: 'channel.gain', name: 'cube', gain: 1 } });
    expect(overJson('{"addr":"/mesquite/channel/cube/gain","args":[2.5e-1]}')).toStrictEqual({ ok: true, command: { op: 'channel.gain', name: 'cube', gain: 0.25 } });
    expect(overJson('{"addr":"/mesquite/channel/cube/invert","args":[true]}')).toStrictEqual({ ok: true, command: { op: 'channel.invert', name: 'cube', on: true } });
    expect(overJson('{"addr":"/mesquite/channel/cube/invert","args":[false]}')).toStrictEqual({ ok: true, command: { op: 'channel.invert', name: 'cube', on: false } });
    expect(overJson('{"addr":"/mesquite/channel/cube/invert","args":[1]}')).toStrictEqual({ ok: true, command: { op: 'channel.invert', name: 'cube', on: true } });
    expect(overJson('{"addr":"/mesquite/channel/cube/filter","args":["hold-guard",0]}')).toStrictEqual({
      ok: true,
      command: { op: 'channel.hold-guard', name: 'cube', on: false },
    });
  });

  it('a JSON string, null, list or object where a number is needed is refused; so is a number too large for a double', () => {
    expect(overJson('{"addr":"/mesquite/channel/cube/gain","args":["1"]}')).toStrictEqual({ ok: false, error: 'g must be a number, got "1"' });
    expect(overJson('{"addr":"/mesquite/channel/cube/gain","args":[null]}')).toStrictEqual({ ok: false, error: 'g must be a number, got null' });
    expect(overJson('{"addr":"/mesquite/channel/cube/gain","args":[[1]]}')).toStrictEqual({ ok: false, error: 'g must be a number, got <list>' });
    expect(overJson('{"addr":"/mesquite/channel/cube/gain","args":[{"g":1}]}')).toStrictEqual({ ok: false, error: 'g must be a number, got <object>' });
    expect(overJson('{"addr":"/mesquite/channel/cube/invert","args":["true"]}')).toStrictEqual({
      ok: false,
      error: 'invert must be 0 or 1 (or true/false), got "true"',
    });
    // JSON.parse turns 1e999 into Infinity.
    expect(overJson('{"addr":"/mesquite/channel/cube/gain","args":[1e999]}')).toStrictEqual({ ok: false, error: 'g must be a finite number, got Infinity' });
  });

  it('JSON −0 is 0', () => {
    const r = overJson('{"addr":"/mesquite/channel/cube/gain","args":[-0]}');
    expect(r.ok && r.command.op === 'channel.gain' && Object.is(r.command.gain, 0)).toBe(true);
  });
});

describe('determinism (rule 0.7): control.csv keeps the arguments as JSON, and a replay parses them to the same command', () => {
  /** The arguments as the args_json column of control.csv holds them, read back by a replay. */
  const throughCsv = (args: Args): Args => JSON.parse(JSON.stringify(args)) as Args;

  it('every valid form, also with its numbers as OSC float32, its zeros as −0 and its flags as booleans, parses the same live and replayed', () => {
    const forms: [string, Args][] = [
      [`${C}/invert`, [true]],
      [`${C}/invert`, [false]],
      [`${C}/filter`, ['hold-guard', true]],
      [`${C}/filter`, ['hold-guard', false]],
    ];
    for (const [addr, args] of VALID) {
      forms.push([addr, args]);
      // Max sends a float as float32; a client may send −0, which JSON writes as 0.
      forms.push([addr, args.map((a) => (typeof a === 'number' ? Math.fround(a) : a))]);
      forms.push([addr, args.map((a) => (a === 0 ? -0 : a))]);
    }
    let negativeZeros = 0;
    for (const [addr, args] of forms) {
      if (args.some((a) => Object.is(a, -0))) negativeZeros++;
      const live = parseCommand(addr, args, cfg);
      expect(live.ok, `${addr} ${JSON.stringify(args)}`).toBe(true);
      // toStrictEqual tells −0 from 0: a −0 kept in a command would differ from its replay here.
      expect(parseCommand(addr, throughCsv(args), cfg), `${addr} ${JSON.stringify(args)}`).toStrictEqual(live);
    }
    expect(negativeZeros).toBeGreaterThanOrEqual(10);
  });
});

describe('error texts', () => {
  it('a long string argument is echoed cut at 64 characters, with its length', () => {
    const long = 'm'.repeat(5000);
    expect(refusal(`${C}/mode`, [long])).toBe(`mode must be absolute or delta, got "${'m'.repeat(64)}"... (5000 characters)`);
    expect(refusal(`${C}/gain`, [long])).toBe(`g must be a number, got "${'m'.repeat(64)}"... (5000 characters)`);
    // 64 characters are shown whole, 65 are cut.
    expect(refusal(`${C}/mode`, ['m'.repeat(64)])).toBe(`mode must be absolute or delta, got "${'m'.repeat(64)}"`);
    expect(refusal(`${C}/mode`, ['m'.repeat(65)])).toBe(`mode must be absolute or delta, got "${'m'.repeat(64)}"... (65 characters)`);
  });

  it('control and non-ASCII characters of an argument are escaped: every error is printable ASCII', () => {
    expect(refusal(`${C}/mode`, ['délta\n\u0007"\\\u007f…'])).toBe('mode must be absolute or delta, got "d\\u00e9lta\\n\\u0007\\"\\\\\\u007f\\u2026"');
    expect(refusal(`/mesquite/channel/aé\u0001/info`)).toBe('a channel name has only ASCII letters, digits, _, . and -, got "a\\u00e9\\u0001"');
    // An astral character is two code units, a lone surrogate one.
    expect(refusal(`${C}/mode`, ['\u{1F600}\ud800'])).toBe('mode must be absolute or delta, got "\\ud83d\\ude00\\ud800"');
  });
});

describe('control grammar: fuzz', () => {
  const WORDS = [
    'off',
    'none',
    'slerp',
    'oneeuro',
    'kalman',
    'deadband',
    'hold-guard',
    'absolute',
    'delta',
    'pod',
    'own',
    'box',
    'clear',
    'twist',
    'tilt',
    'speed',
    'energy',
    'on-arrival',
    'fixed',
    'interpolate',
    'predict',
  ];
  const NAMES = ['cube', 'ball', '_', 'a.b-c', 'LeftHand', 'create', 'list', '__proto__', 'constructor', 'x'.repeat(32)];
  const BAD_NAMES = ['', '9x', '-a', 'a b', 'x'.repeat(33), 'café', '*', 'x'.repeat(3000)];
  const BAD_PODS = ['Hips', 'lefthand', 'Tail', '', '5'];
  /** Numbers that some rule of the grammar accepts. */
  const PLAIN = [0, 0, 1, 1, 0.5, 2, 0.001, 0.02, 0.05, 0.1, 0.25, 3, 10, 16, 30, 45, 60, 90, 100, 127, 180, 240, -1, -45, -90, -180];
  const ODD = [1e-7, 1e-6, 1e-323, 5e-324, -5e-324, -1e-323, 1e308, -1e308, Number.MAX_VALUE, 17, 181, 241, 1001, -0, NaN, Infinity, -Infinity, 0.9e-6, 1e300, 2 ** 53];
  const JUNK: unknown[] = ['', '1', '0', 'reboot', 'yes', 'x'.repeat(5000), 'é\n\u0000…', true, false, null, undefined, [1], { op: 'hub.reboot' }, 12n];
  const SEGMENTS = [
    'mesquite',
    'hub',
    'ping',
    'reboot',
    'channel',
    'create',
    'list',
    'pod',
    'zero',
    'register',
    'cube',
    'LeftHand',
    'Hips',
    '9x',
    '',
    'info',
    'delete',
    'mode',
    'zero-source',
    'filter',
    'gain',
    'axis-lock',
    'swing-only',
    'invert',
    'clamp',
    'offset',
    'value',
    'timing',
    'quat',
    'state',
    'constructor',
    '__proto__',
    'confirm',
    'cmd',
    'reset',
    'Ping',
    'control',
    'reply',
    'phone',
    'raw',
    'restart',
  ];

  /** 'N' a number, 'B' a 0|1 flag, 'POD' a pod, 'NAME' a channel name, or the words one of which goes there. */
  type Slot = 'N' | 'B' | 'POD' | 'NAME' | readonly string[];
  const N = 'N';
  const FORMS: [addr: string, slots: Slot[]][] = [
    ['/mesquite/hub/ping', []],
    ['/mesquite/channel/create', ['NAME', 'POD', ['absolute', 'delta']]],
    ['/mesquite/channel/list', []],
    ['/mesquite/channel/<name>/info', []],
    ['/mesquite/channel/<name>/delete', []],
    ['/mesquite/channel/<name>/pod', ['POD']],
    ['/mesquite/channel/<name>/mode', [['absolute', 'delta']]],
    ['/mesquite/channel/<name>/zero', []],
    ['/mesquite/channel/<name>/zero-source', [['pod', 'own']]],
    ['/mesquite/channel/<name>/filter', [['none']]],
    ['/mesquite/channel/<name>/filter', [['slerp'], N]],
    ['/mesquite/channel/<name>/filter', [['oneeuro'], N, N, N]],
    ['/mesquite/channel/<name>/filter', [['kalman'], N, N, N, N, N, N]],
    ['/mesquite/channel/<name>/filter', [['deadband'], N]],
    ['/mesquite/channel/<name>/filter', [['hold-guard'], 'B']],
    ['/mesquite/channel/<name>/gain', [N]],
    ['/mesquite/channel/<name>/axis-lock', [N, N, N]],
    ['/mesquite/channel/<name>/axis-lock', [['off']]],
    ['/mesquite/channel/<name>/swing-only', [N, N, N]],
    ['/mesquite/channel/<name>/swing-only', [['off']]],
    ['/mesquite/channel/<name>/invert', ['B']],
    ['/mesquite/channel/<name>/clamp', [N]],
    ['/mesquite/channel/<name>/clamp', [['off']]],
    ['/mesquite/channel/<name>/offset', [N, N, N, N]],
    ['/mesquite/channel/<name>/value', [['off']]],
    ['/mesquite/channel/<name>/value', [['twist', 'tilt'], N, N, N, N, N, ['1', '127']]],
    ['/mesquite/channel/<name>/value', [['speed', 'energy'], N, N, ['1', '127']]],
    ['/mesquite/channel/<name>/timing', [['on-arrival']]],
    ['/mesquite/channel/<name>/timing', [['fixed'], N, ['interpolate', 'predict'], N, N]],
    ['/mesquite/pod/<pod>/zero', []],
    ['/mesquite/zero', []],
    ['/mesquite/register', [['box'], 'POD', 'POD', 'POD', 'POD']],
    ['/mesquite/register', [['clear']]],
    ['/mesquite/hub/reboot', [N]],
  ];

  const DOCUMENTED = COMMAND_DOCS.map((d) => new RegExp(`^${d.address.replace(/<name>|<pod>/g, '[^/]*')}$`));
  const documented = (addr: string): boolean => DOCUMENTED.some((p) => p.test(addr));

  function numbersOf(v: unknown, out: number[] = []): number[] {
    if (typeof v === 'number') out.push(v);
    else if (typeof v === 'object' && v !== null) for (const x of Object.values(v)) numbersOf(x, out);
    return out;
  }

  /** The rules of §6 that a command breaks, stated here as predicates of their own. */
  function broken(c: Command, addr: string): string[] {
    const L = LIMITS;
    const bad: string[] = [];
    const need = (ok: boolean, rule: string): void => {
      if (!ok) bad.push(rule);
    };
    const isName = (n: unknown): boolean => typeof n === 'string' && /^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/.test(n);
    const isPod = (p: unknown): boolean => TABLE_1_1.includes(p as string);
    const isUnit = (v: readonly number[]): boolean => v.every(Number.isFinite) && Math.abs(Math.hypot(...v) - 1) <= UNIT;
    const within = (v: number, lo: number, hi: number): boolean => v >= lo && v <= hi;
    const segments = addr.split('/');
    if ('name' in c) {
      need(isName(c.name), 'a valid channel name');
      if (c.op !== 'channel.create') need(segments[3] === c.name, 'the name of the address');
    }
    switch (c.op) {
      case 'hub.ping':
        need(addr === '/mesquite/hub/ping', 'hub.ping only from /mesquite/hub/ping');
        break;
      case 'channel.create':
        need(isPod(c.pod), 'a pod');
        need(c.mode === null || c.mode === 'absolute' || c.mode === 'delta', 'a mode or null');
        break;
      case 'channel.pod':
        need(isPod(c.pod), 'a pod');
        break;
      case 'channel.mode':
        need(c.mode === 'absolute' || c.mode === 'delta', 'a mode');
        break;
      case 'channel.zero-source':
        need(c.source === 'pod' || c.source === 'own', 'a zero source');
        break;
      case 'channel.filter': {
        const names: readonly string[] = FILTER_PARAMS[c.kind] ?? [];
        const given = Object.keys(c.params);
        need((FILTER_KINDS as readonly string[]).includes(c.kind), 'a filter kind');
        need(JSON.stringify(given) === JSON.stringify(names.slice(0, given.length)), 'the leading parameters of the kind, in order');
        const p = c.params;
        need(p.tauS === undefined || within(p.tauS, L.tauSMin, L.tauSMax), 'tauS in its limits');
        need(p.minCutoffHz === undefined || within(p.minCutoffHz, L.cutoffHzMin, L.cutoffHzMax), 'minCutoffHz in its limits');
        need(p.dCutoffHz === undefined || within(p.dCutoffHz, L.cutoffHzMin, L.cutoffHzMax), 'dCutoffHz in its limits');
        need(p.beta === undefined || within(p.beta, 0, L.betaMax), 'beta in its limits');
        need(p.maxPredictS === undefined || within(p.maxPredictS, 0, L.maxPredictSMax), 'maxPredictS in its limits');
        break;
      }
      case 'channel.deadband':
        need(within(c.deadbandRad, 0, PI), '0 <= deadband <= π');
        break;
      case 'channel.hold-guard':
      case 'channel.invert':
        need(typeof c.on === 'boolean', 'a boolean');
        break;
      case 'channel.gain':
        need(within(c.gain, 0, L.gainMax), '0 <= gain <= gainMax');
        break;
      case 'channel.part':
        if (c.part.kind === 'full') need(Object.keys(c.part).length === 1, 'the full rotation has no axis');
        else need((c.part.kind === 'twist' || c.part.kind === 'swing') && isUnit(c.part.axis), 'a unit axis');
        need((c.part.kind === 'swing') === (segments[4] === 'swing-only') || c.part.kind === 'full', 'axis-lock is the twist, swing-only the swing');
        break;
      case 'channel.clamp':
        need(c.clampRad === null || (c.clampRad > 0 && c.clampRad <= PI), 'no clamp, or 0 < clamp <= π');
        break;
      case 'channel.offset':
        need(isUnit([c.q.x, c.q.y, c.q.z, c.q.w]), 'a unit quaternion');
        break;
      case 'channel.value':
        if (c.value !== null) {
          need((VALUE_KINDS as readonly string[]).includes(c.value.kind), 'a value kind');
          need(isUnit(c.value.axis), 'a unit axis');
          need(c.value.min < c.value.max, 'min < max');
          need(Number.isFinite(c.value.max - c.value.min), 'a finite width max - min');
          need(c.value.scale === 1 || c.value.scale === 127, 'scale 1 or 127');
        }
        break;
      case 'channel.timing':
        if (c.timing.kind === 'fixed') {
          need(within(c.timing.rateHz, L.rateHzMin, L.rateHzMax), 'rateHz in its limits');
          need(c.timing.method === 'interpolate' || c.timing.method === 'predict', 'a method');
          need(within(c.timing.delayS, 0, L.delaySMax), 'delayS in its limits');
          need(within(c.timing.maxPredictS, 0, L.maxPredictSMax), 'maxPredictS in its limits');
        } else {
          need(c.timing.kind === 'on-arrival' && Object.keys(c.timing).length === 1, 'on-arrival alone');
        }
        break;
      case 'pod.zero':
        need(isPod(c.pod) && segments[3] === c.pod, 'the pod of the address');
        break;
      case 'register.box':
        need(c.reference === null || isPod(c.reference), 'a reference pod or null');
        if (c.pods !== null) {
          need(c.pods.length > 0 && c.pods.every(isPod), 'pods');
          need(new Set(c.pods).size === c.pods.length, 'each pod once');
          need(c.pods[0] === c.reference, 'the reference first');
        }
        break;
      default:
        break;
    }
    need(
      numbersOf(c).every((x) => Number.isFinite(x) && !Object.is(x, -0)),
      'finite numbers, no negative zero',
    );
    return bad;
  }

  it('40000 seeded messages: never a hub op but ping, every command within the rules, every error a short ASCII text', () => {
    const rng = makeRng(20261201);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng.next() * xs.length)];
    const chance = (p: number): boolean => rng.next() < p;
    const anything = (): unknown => pick([PLAIN, ODD, WORDS, JUNK, TABLE_1_1, NAMES][Math.floor(rng.next() * 6)] as readonly unknown[]);
    const fill = (slot: Slot): unknown => {
      if (slot === 'N') return chance(0.9) ? pick(PLAIN) : pick(ODD);
      if (slot === 'B') return pick([0, 1, true, false]);
      if (slot === 'POD') return chance(0.95) ? pick(TABLE_1_1) : pick(BAD_PODS);
      if (slot === 'NAME') return chance(0.9) ? pick(NAMES) : pick(BAD_NAMES);
      const w = pick(slot);
      return w === '1' || w === '127' ? Number(w) : w;
    };
    const randomAddress = (): string => {
      const body = Array.from({ length: 1 + Math.floor(rng.next() * 5) }, () => pick(SEGMENTS)).join('/');
      return (chance(0.9) ? '/' : '') + (chance(0.7) ? 'mesquite/' : '') + body + (chance(0.1) ? '/' : '');
    };
    const message = (): [string, unknown[]] => {
      if (chance(0.15)) return [randomAddress(), Array.from({ length: Math.floor(rng.next() * 6) }, anything)];
      const [template, slots] = pick(FORMS);
      const addr = template
        .replace('<name>', () => (chance(0.92) ? pick(NAMES) : pick(BAD_NAMES)))
        .replace('<pod>', () => (chance(0.9) ? pick(TABLE_1_1) : pick(BAD_PODS)));
      let args = slots.map(fill);
      // Optional tails, a wrong argument, an extra one.
      if (chance(0.4)) args = args.slice(0, Math.floor(rng.next() * (args.length + 1)));
      if (chance(0.15) && args.length > 0) args[Math.floor(rng.next() * args.length)] = anything();
      if (chance(0.08)) args.push(anything());
      return [addr, args];
    };

    const problems: string[] = [];
    const seen = new Map<string, number>();
    let errors = 0;
    let unknown = 0;
    let rebootRefusals = 0;
    for (let i = 0; i < 40000; i++) {
      const [addr, args] = message();
      const label = `${JSON.stringify(addr)} ${JSON.stringify(args, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}n` : v))?.slice(0, 200)}`;
      const r = parseCommand(addr, args as ControlArg[], cfg);
      const again = parseCommand(addr, args as ControlArg[], cfg);
      if (JSON.stringify(again) !== JSON.stringify(r)) problems.push(`${label}: not the same result twice`);
      if (r.ok) {
        const c = r.command;
        seen.set(c.op, (seen.get(c.op) ?? 0) + 1);
        if (!(OPS as readonly string[]).includes(c.op)) problems.push(`${label}: an op outside the union, ${c.op}`);
        if (c.op.startsWith('hub.') && !(c.op === 'hub.ping' && addr === '/mesquite/hub/ping' && args.length === 0)) {
          problems.push(`${label}: a hub command, ${c.op}`);
        }
        if (!documented(addr)) problems.push(`${label}: a command from an address outside COMMAND_DOCS`);
        for (const rule of broken(c, addr)) problems.push(`${label}: ${JSON.stringify(c)} breaks "${rule}"`);
      } else {
        errors++;
        if (r.error === 'unknown command') unknown++;
        if (r.error === REBOOT_TEXT) rebootRefusals++;
        if (!/^[\x20-\x7e]+$/.test(r.error)) problems.push(`${label}: the error is not printable ASCII`);
        // Under 1 KB, the bound §6 gives an info reply's message.
        if (r.error.length >= 1024) problems.push(`${label}: the error has ${r.error.length} characters`);
        if ((r.error === 'unknown command') === documented(addr)) problems.push(`${label}: "${r.error}" for a ${documented(addr) ? 'documented' : 'foreign'} address`);
        if ((r.error === REBOOT_TEXT) !== (addr === '/mesquite/hub/reboot')) problems.push(`${label}: the reboot text and the reboot address do not go together`);
      }
    }
    expect(problems.slice(0, 20)).toEqual([]);
    // The generator reached every op, and each kind of refusal.
    expect([...seen.keys()].sort()).toEqual([...OPS].sort());
    for (const op of OPS) expect(seen.get(op), op).toBeGreaterThanOrEqual(20);
    expect(errors).toBeGreaterThan(5000);
    expect(unknown).toBeGreaterThan(1000);
    expect(rebootRefusals).toBeGreaterThan(100);
  });
});

describe('COMMAND_DOCS', () => {
  /** The address column of the grammar table of docs/STEP2_INTERFACES.md §6, copied here in its order. */
  const TABLE = [
    '/mesquite/hub/ping',
    '/mesquite/channel/create',
    '/mesquite/channel/list',
    '/mesquite/channel/<name>/info',
    '/mesquite/channel/<name>/delete',
    '/mesquite/channel/<name>/pod',
    '/mesquite/channel/<name>/mode',
    '/mesquite/channel/<name>/zero',
    '/mesquite/channel/<name>/zero-source',
    '/mesquite/channel/<name>/filter',
    '/mesquite/channel/<name>/gain',
    '/mesquite/channel/<name>/axis-lock',
    '/mesquite/channel/<name>/swing-only',
    '/mesquite/channel/<name>/invert',
    '/mesquite/channel/<name>/clamp',
    '/mesquite/channel/<name>/offset',
    '/mesquite/channel/<name>/value',
    '/mesquite/channel/<name>/timing',
    '/mesquite/pod/<pod>/zero',
    '/mesquite/zero',
    '/mesquite/register',
    '/mesquite/hub/reboot',
  ];

  it('has one entry per row of the grammar table, in its order', () => {
    expect(COMMAND_DOCS.map((d) => d.address)).toEqual(TABLE);
  });

  it('has the addresses and the argument forms of the table as docs/STEP2_INTERFACES.md §6 prints it', () => {
    const text = readFileSync(join(ROOT, 'docs', 'STEP2_INTERFACES.md'), 'utf8');
    const start = text.indexOf('**Grammar.**');
    const end = text.indexOf('**Units.**', start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    // A cell's grammar is what it prints as code; the notes around it are prose. `\|` is a bar inside a table cell.
    const code = (cell: string): string[] => [...cell.matchAll(/`([^`]*)`/g)].map((m) => m[1].replaceAll('\\|', '|').replaceAll('…', '...'));
    const rows = text
      .slice(start, end)
      .split(/\r?\n/)
      .filter((line) => line.startsWith('| `/mesquite/'))
      .map((line) => line.split(/(?<!\\)\|/))
      .map(([, address, forms]) => [code(address)[0], code(forms).join(' or ')]);
    expect(rows).toHaveLength(22);
    expect(COMMAND_DOCS.map((d) => [d.address, d.args])).toEqual(rows);
  });

  it('every entry has a meaning, every text is printable ASCII, and the list cannot be changed', () => {
    for (const d of COMMAND_DOCS) {
      expect(Object.keys(d).sort()).toEqual(['address', 'args', 'meaning']);
      expect(d.meaning.length).toBeGreaterThan(10);
      for (const text of [d.address, d.args, d.meaning]) expect(text).toMatch(/^[\x20-\x7e]*$/);
      expect(Object.isFrozen(d)).toBe(true);
    }
    expect(Object.isFrozen(COMMAND_DOCS)).toBe(true);
    expect(new Set(COMMAND_DOCS.map((d) => d.address)).size).toBe(COMMAND_DOCS.length);
  });

  it('the filter forms follow FILTER_PARAMS, parameter by parameter', () => {
    const forms = (COMMAND_DOCS.find((d) => d.address === '/mesquite/channel/<name>/filter')?.args ?? '').split(' or ');
    expect(forms).toHaveLength(FILTER_KINDS.length + 2);
    for (const kind of FILTER_KINDS) {
      const form = forms.find((f) => f === kind || f.startsWith(`${kind} `)) ?? '';
      expect(form.replace(/[[\]]/g, '').split(' ')).toEqual([kind, ...FILTER_PARAMS[kind]]);
    }
  });

  it('every documented address is understood, with the arguments its documentation shows', () => {
    // No argument is always a form or a count error of the address itself; the reboot has its own text.
    for (const d of COMMAND_DOCS) {
      const addr = d.address.replace('<name>', 'cube').replace('<pod>', 'LeftHand');
      const r = parse(addr);
      if (d.address === '/mesquite/hub/reboot') expect(r).toStrictEqual({ ok: false, error: REBOOT_TEXT });
      else if (d.args === '') expect(r.ok, addr).toBe(true);
      else if (!r.ok) expect(r.error, addr).toMatch(/^missing arguments/);
    }
    // And every form of the valid table is at a documented address.
    const patterns = COMMAND_DOCS.map((d) => new RegExp(`^${d.address.replace(/<name>|<pod>/g, '[^/]+')}$`));
    for (const [addr] of VALID) expect(patterns.some((p) => p.test(addr)), addr).toBe(true);
    const used = new Set(VALID.map(([addr]) => patterns.findIndex((p) => p.test(addr))));
    expect(used.size).toBe(COMMAND_DOCS.length - 1);
  });
});

describe('isChannelName', () => {
  it('accepts ^[A-Za-z_][A-Za-z0-9_.-]*$ with 1..nameMaxLength characters', () => {
    for (const name of ['a', 'Z', '_', '__', 'a1', 'cube', 'Cube.2', 'left-hand', 'a_b', 'x.y-z_0', 'LeftHand', 'create', 'list', 'x'.repeat(32)]) {
      expect(isChannelName(name, cfg.control.limits), name).toBe(true);
    }
  });

  it('refuses the empty name, a leading digit, dot or dash, other characters and a name that is too long', () => {
    for (const name of ['', '9', '9a', '-a', '.a', ' a', 'a ', 'a b', 'a/b', 'a\n', 'a\u0000', 'café', 'é', 'a*', 'a?', 'a#', 'a,b', 'x'.repeat(33)]) {
      expect(isChannelName(name, cfg.control.limits), JSON.stringify(name)).toBe(false);
    }
    for (const notText of [5, null, undefined, true, ['a'], { name: 'a' }]) {
      expect(isChannelName(notText as unknown as string, cfg.control.limits)).toBe(false);
    }
  });

  it('reads the longest length from the limits it is given', () => {
    expect(isChannelName('x'.repeat(8), other.control.limits)).toBe(true);
    expect(isChannelName('x'.repeat(9), other.control.limits)).toBe(false);
    expect(isChannelName('x'.repeat(9), cfg.control.limits)).toBe(true);
    expect(isChannelName('x', { ...LIMITS, nameMaxLength: 1 })).toBe(true);
    expect(isChannelName('xy', { ...LIMITS, nameMaxLength: 1 })).toBe(false);
  });

  it('agrees with the parser: a name is accepted in create and in an address exactly when it is a channel name', () => {
    const rng = makeRng(7);
    const alphabet = ['a', 'Z', '_', '9', '0', '.', '-', ' ', '*', 'é', 'q', 'x'];
    const names = ['', 'cube', '9x', 'x'.repeat(32), 'x'.repeat(33), '_', '-', '.', 'a.', 'a-', '_.-'];
    for (let i = 0; i < 2000; i++) {
      const n = Math.floor(rng.next() * 6);
      names.push(Array.from({ length: n }, () => alphabet[Math.floor(rng.next() * alphabet.length)]).join(''));
    }
    let valid = 0;
    for (const name of names) {
      const is = isChannelName(name, cfg.control.limits);
      if (is) valid++;
      expect(parse('/mesquite/channel/create', [name, 'Head']).ok, JSON.stringify(name)).toBe(is);
      expect(parse(`/mesquite/channel/${name}/info`).ok, JSON.stringify(name)).toBe(is);
    }
    expect(valid).toBeGreaterThan(100);
    expect(valid).toBeLessThan(names.length - 100);
  });
});

describe('parseCommand is pure', () => {
  it('the same message gives an equal command in a new object each time; changing one result changes nothing else', () => {
    for (const [addr, args, expected] of VALID) {
      const a = parseCommand(addr, args, cfg);
      const b = parseCommand(addr, args, cfg);
      expect(a).toStrictEqual(b);
      expect(a).not.toBe(b);
      if (a.ok && b.ok) expect(a.command).not.toBe(b.command);
      expect(b).toStrictEqual({ ok: true, command: expected });
    }
    const first = commandOf('channel.value', `${C}/value`, ['speed']);
    if (!first.value) throw new Error('expected a value');
    first.value.axis[1] = 5;
    first.value.max = -1;
    expect(commandOf('channel.value', `${C}/value`, ['speed']).value).toStrictEqual({ kind: 'speed', axis: [0, 1, 0], min: 0, max: SPEED_MAX, scale: 1 });
    const filter = commandOf('channel.filter', `${C}/filter`, ['none']);
    filter.params.tauS = 1;
    expect(commandOf('channel.filter', `${C}/filter`, ['none']).params).toStrictEqual({});
    const full = commandOf('channel.part', `${C}/axis-lock`, ['off']);
    (full.part as { kind: string }).kind = 'twist';
    expect(commandOf('channel.part', `${C}/axis-lock`, ['off']).part).toStrictEqual({ kind: 'full' });
  });

  it('neither the arguments nor the configuration are written to (both are frozen here)', () => {
    expect(Object.isFrozen(cfg) && Object.isFrozen(cfg.control.limits) && Object.isFrozen(cfg.output.fixed)).toBe(true);
    const args = Object.freeze(['box', 'Spine', 'LeftHand', 'Spine']);
    const c = commandOf('register.box', '/mesquite/register', args);
    expect(c.pods).toEqual(['Spine', 'LeftHand']);
    expect(args).toEqual(['box', 'Spine', 'LeftHand', 'Spine']);
    for (const [addr, a] of VALID) expect(parseCommand(addr, Object.freeze([...a]), cfg).ok).toBe(true);
  });

  it('the module reads no clock and does no I/O: it imports only the shared types, the configuration type, quat and the pod names', () => {
    const source = readFileSync(join(ROOT, 'src', 'control', 'parse.ts'), 'utf8');
    expect([...source.matchAll(/from '([^']+)'/g)].map((m) => m[1]).sort()).toEqual([
      '../core/config.js',
      '../core/quat.js',
      '../core/types.js',
      '../protocol/constants.js',
    ]);
    // The configuration module reads files; only its types are used here.
    expect(source).toMatch(/import type \{[^}]*\} from '\.\.\/core\/config\.js'/);
    expect(source).not.toMatch(/Date\.now|new Date|performance\.|process\.|hrtime|require\(|import\(|console\.|setTimeout|setInterval/);
  });
});

describe('the shipped configuration (config/default.yaml)', () => {
  const shipped = deepFreeze(loadConfig().config);

  it('its defaults pass its own limits: every form that leaves numbers out is accepted', () => {
    const F = shipped.output.fixed;
    expect(command(`${C}/timing`, ['fixed'], shipped)).toStrictEqual({
      op: 'channel.timing',
      name: 'cube',
      timing: { kind: 'fixed', rateHz: F.rateHz, method: F.method, delayS: F.delayS, maxPredictS: F.maxPredictS },
    });
    expectNear(commandOf('channel.deadband', `${C}/filter`, ['deadband'], shipped).deadbandRad, (shipped.filters.deadband.angleDeg / 180) * PI);
    expect(commandOf('channel.value', `${C}/value`, ['speed'], shipped).value).toMatchObject({ min: 0, max: shipped.channels.value.speedMaxRadS });
    expect(commandOf('channel.value', `${C}/value`, ['energy'], shipped).value).toMatchObject({ min: 0, max: shipped.channels.value.energyMaxRad2S2 });
    for (const [addr, args] of VALID) expect(parseCommand(addr, args, shipped).ok, `${addr} ${JSON.stringify(args)}`).toBe(true);
  });

  it('each of its limits is accepted when a client sends it as an OSC float32 (Max sends floats as float32)', () => {
    const L = shipped.control.limits;
    const sent: [addr: string, before: ControlArg[], limit: number][] = [
      [`${C}/gain`, [], L.gainMax],
      [`${C}/filter`, ['slerp'], L.tauSMin],
      [`${C}/filter`, ['slerp'], L.tauSMax],
      [`${C}/filter`, ['oneeuro'], L.cutoffHzMin],
      [`${C}/filter`, ['oneeuro'], L.cutoffHzMax],
      [`${C}/filter`, ['oneeuro', 1], L.betaMax],
      [`${C}/timing`, ['fixed'], L.rateHzMin],
      [`${C}/timing`, ['fixed'], L.rateHzMax],
      [`${C}/timing`, ['fixed', 60, 'interpolate'], L.delaySMax],
      [`${C}/timing`, ['fixed', 60, 'predict', 0], L.maxPredictSMax],
      [`${C}/clamp`, [], 180],
      [`${C}/filter`, ['deadband'], 180],
    ];
    for (const [addr, before, limit] of sent) {
      expect(parse(addr, [...before, Math.fround(limit)], shipped).ok, `${addr} ${limit} as float32 ${Math.fround(limit)}`).toBe(true);
    }
  });
});
