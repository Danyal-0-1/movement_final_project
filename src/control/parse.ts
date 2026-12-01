/**
 * S7: from a control message to a typed command (brief §3.3; step 2 brief §2 "S7 OSC and WebSocket controls").
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §6). The exported names and signatures of the contract commit are fixed.
 *
 * OSC (port 9001) and the WebSocket /control path both deliver an address and a list of arguments. This module turns
 * that into a `Command`, or into an error. The address decides first: an unknown one is `unknown command`, whatever
 * its arguments; a known one with bad arguments gets an error that names the argument and the rule it breaks. It
 * checks the shape only: names, pod names, enum values, finite numbers, non-zero axes, and the ranges of the grammar
 * and of `control.limits`. Whether the channel exists or the pod is fresh is for the handler; a filter's own
 * parameter domain is checked by createFilter when the command is applied. It is pure: no state, no clock, no I/O. It
 * never produces a hub command other than ping, and `/mesquite/hub/reboot` is refused with session 1's text.
 *
 * - Units: the wire uses degrees only for clamp, deadband and the twist/tilt bounds of value; the command holds
 *   radians. Every other number keeps the unit of its name (FILTER_PARAMS, rad/s, (rad/s)², seconds, hertz).
 * - Types: a number is a JS number (OSC i, f, d or h; a JSON number), and a string is never read as one. A 0|1
 *   argument takes 0, 1, true or false (OSC T/F). null (OSC N) is never a value. −0 is read as 0: control.csv
 *   records the arguments as JSON, which writes −0 as 0, so a replay must parse to the same command (rule 0.7).
 * - Defaults: an argument left out takes the configuration's value, and that value must pass the argument's rule too.
 *   A filter parameter left out stays out of the command (createFilter fills it in), but its default is checked here.
 * - Error texts are printable ASCII, because an OSC reply replaces every other character, and they echo at most
 *   ECHO_MAX characters of a string argument.
 */
import type { Config, ControlLimits, ValueConfig } from '../core/config.js';
import { DEG, norm, quat, tryNormalize } from '../core/quat.js';
import {
  type ChannelMode,
  type Command,
  type ControlArg,
  FILTER_KINDS,
  FILTER_PARAMS,
  type FilterKind,
  type ParsedCommand,
  type Quat,
  type RotationPart,
  type TimingSpec,
  VALUE_KINDS,
  type ValueSpec,
  type Vec3,
  type ZeroSource,
} from '../core/types.js';
import { POD_NAMES } from '../protocol/constants.js';

export type { ControlArg };

/** Every address this bridge understands, with its arguments, for docs/PROTOCOL.md and for `help` replies. */
export interface CommandDoc {
  /** e.g. "/mesquite/channel/<name>/gain" */
  address: string;
  /** e.g. "g". Empty: no arguments. Alternative forms are separated by " or ", the words of one argument by "|". */
  args: string;
  meaning: string;
}

/** A kind with its optional parameters in FILTER_PARAMS order: `oneeuro [minCutoffHz [beta [dCutoffHz]]]`. */
function filterForm(kind: FilterKind): string {
  const nested = (FILTER_PARAMS[kind] as readonly string[]).reduceRight((inner, p) => `[${p}${inner && ` ${inner}`}]`, '');
  return nested ? `${kind} ${nested}` : kind;
}

const FILTER_ARGS = [...FILTER_KINDS.map(filterForm), 'deadband [deg]', 'hold-guard 0|1'].join(' or ');
const VALUE_ARGS =
  'off or twist|tilt [x y z [minDeg maxDeg [1|127]]] or speed [minRadS maxRadS [1|127]] or energy [minRad2S2 maxRad2S2 [1|127]]';
const TIMING_ARGS = 'on-arrival or fixed [rateHz [interpolate|predict [delayS [maxPredictS]]]]';
const REGISTER_ARGS = 'box [reference [pod ...]] or clear';

/** Session 1's answer to a reboot request, word for word (§6). No reboot command exists before M5. */
const REBOOT_REFUSED = 'not implemented yet: M5 (human action only, with a confirmation)';
const UNKNOWN = 'unknown command';

/** One entry per row of the grammar table of docs/STEP2_INTERFACES.md §6, in its order. */
export const COMMAND_DOCS: readonly CommandDoc[] = Object.freeze(
  [
    {
      address: '/mesquite/hub/ping',
      args: '',
      meaning: 'send a ping frame to the hub, only to one confirmed to take framed commands; answered at once',
    },
    {
      address: '/mesquite/channel/create',
      args: 'name pod [absolute|delta]',
      meaning:
        "create a named channel that reads a pod; without a mode it is delta, from the pod's zero; the same name, pod " +
        'and mode again is ok (exists, unchanged), another pod or mode is an error',
    },
    { address: '/mesquite/channel/list', args: '', meaning: 'list the named channels as name:pod:mode' },
    { address: '/mesquite/channel/<name>/info', args: '', meaning: "the channel's settings and state" },
    { address: '/mesquite/channel/<name>/delete', args: '', meaning: 'remove the channel' },
    { address: '/mesquite/channel/<name>/pod', args: 'pod', meaning: 'read another pod' },
    {
      address: '/mesquite/channel/<name>/mode',
      args: 'absolute|delta',
      meaning: 'absolute: the registered orientation; delta: the rotation since the zero',
    },
    {
      address: '/mesquite/channel/<name>/zero',
      args: '',
      meaning: "capture a zero of the channel's own; the channel becomes delta with zero source own",
    },
    { address: '/mesquite/channel/<name>/zero-source', args: 'pod|own', meaning: "use the pod's zero or the channel's own zero" },
    {
      address: '/mesquite/channel/<name>/filter',
      args: FILTER_ARGS,
      meaning:
        'a fresh filter: each parameter in the unit of its name (beta in Hz per rad/s), a missing one from filters.<kind>; ' +
        'deadband: the output deadband in degrees, 0 is off, no number takes filters.deadband.angleDeg; ' +
        'hold-guard: keep held frames out of the filter',
    },
    {
      address: '/mesquite/channel/<name>/gain',
      args: 'g',
      meaning: 'multiply the rotation angle by g, 0 <= g <= control.limits.gainMax: Exp(g Log(R))',
    },
    {
      address: '/mesquite/channel/<name>/axis-lock',
      args: 'x y z or off',
      meaning: 'keep only the twist about the axis (world frame, +Y up); off returns to the full rotation',
    },
    {
      address: '/mesquite/channel/<name>/swing-only',
      args: 'x y z or off',
      meaning: 'remove the twist about the axis (world frame, +Y up); off returns to the full rotation',
    },
    { address: '/mesquite/channel/<name>/invert', args: '0|1', meaning: 'use the inverse rotation' },
    {
      address: '/mesquite/channel/<name>/clamp',
      args: 'deg or off',
      meaning: 'limit the rotation angle after the gain to deg degrees, 0 < deg <= 180; off removes the limit',
    },
    {
      address: '/mesquite/channel/<name>/offset',
      args: 'x y z w',
      meaning: "a fixed rotation, normalised, composed last on the right: the object's rest orientation",
    },
    {
      address: '/mesquite/channel/<name>/value',
      args: VALUE_ARGS,
      meaning:
        'also publish a number in 0..1 or 0..127: the twist or tilt angle about an axis (default +Y; bounds in degrees, ' +
        'default -180..180 and 0..180), the angular speed in rad/s (default 0..channels.value.speedMaxRadS) or the energy ' +
        'in (rad/s)^2 (default 0..channels.value.energyMaxRad2S2); off stops it',
    },
    {
      address: '/mesquite/channel/<name>/timing',
      args: TIMING_ARGS,
      meaning:
        'publish on every packet, or at a fixed rate in Hz: interpolated delayS seconds back, or predicted at most ' +
        'maxPredictS seconds ahead (a missing value from output.fixed)',
    },
    { address: '/mesquite/pod/<pod>/zero', args: '', meaning: "capture the pod's default zero from its still window" },
    {
      address: '/mesquite/zero',
      args: '',
      meaning: 'zero every pod with a usable window; ok naming those skipped; an error only if none',
    },
    {
      address: '/mesquite/register',
      args: REGISTER_ARGS,
      meaning:
        'heading registration from a box moment; the reference counts as one of the pods; a reference alone registers every ' +
        'fresh pod to it; no names: every fresh pod, the reference the first in id order; clear removes the registration',
    },
    { address: '/mesquite/hub/reboot', args: '', meaning: `refused, with any arguments: ${REBOOT_REFUSED}` },
  ].map((d) => Object.freeze(d)),
);

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

/** A valid channel name: ^[A-Za-z_][A-Za-z0-9_.-]*$, 1..limits.nameMaxLength characters, case-sensitive (§6). */
export function isChannelName(name: string, limits: Config['control']['limits']): boolean {
  return typeof name === 'string' && name.length <= limits.nameMaxLength && NAME_RE.test(name);
}

/** `cfg`: the limits of config `control.limits`, and the defaults a command may leave out (filters, output.fixed, channels.value). */
export function parseCommand(addr: string, args: readonly ControlArg[], cfg: Config): ParsedCommand {
  if (addr === '/mesquite/hub/reboot') return { ok: false, error: REBOOT_REFUSED };
  // The OSC and JSON decoders hand over a string and a list; anything else is a malformed message.
  const form = typeof addr === 'string' ? formOf(addr) : null;
  if (!form) return { ok: false, error: UNKNOWN };
  if (!Array.isArray(args)) return { ok: false, error: 'the arguments must be a list' };
  try {
    return { ok: true, command: form(args, cfg) };
  } catch (e) {
    if (e instanceof ArgError) return { ok: false, error: e.message };
    throw e;
  }
}

/** A refusal of a known address's arguments; parseCommand turns it into `{ ok: false, error }`. */
class ArgError extends Error {}

function fail(message: string): never {
  throw new ArgError(message);
}

/** What a known address makes of its arguments: the command, or an ArgError naming the argument and the rule. */
type Form = (args: readonly unknown[], cfg: Config) => Command;

const CHANNEL_ADDR = /^\/mesquite\/channel\/([^/]*)\/([^/]*)$/;
const POD_ZERO_ADDR = /^\/mesquite\/pod\/([^/]*)\/zero$/;

/**
 * The form of a known address, or null for an unknown one. A name inside a known address (the channel's, the pod's)
 * is read by the form, so a bad one is an argument error of that address, not an unknown command.
 */
function formOf(addr: string): Form | null {
  // hasOwn, so that an address or a segment such as "constructor" is not taken for a form.
  if (Object.hasOwn(ADDRESS_FORMS, addr)) return ADDRESS_FORMS[addr];
  const pod = POD_ZERO_ADDR.exec(addr);
  if (pod) {
    return (args) => {
      const name = podName(pod[1], 'the pod of the address');
      arity(args, 0, 0, '');
      return { op: 'pod.zero', pod: name };
    };
  }
  const channel = CHANNEL_ADDR.exec(addr);
  if (channel && Object.hasOwn(CHANNEL_VERBS, channel[2])) {
    const verb = CHANNEL_VERBS[channel[2]];
    return (args, cfg) => verb(channelName(channel[1], cfg.control.limits), args, cfg);
  }
  return null;
}

/** The addresses without a name in them. */
const ADDRESS_FORMS: Readonly<Record<string, Form>> = {
  '/mesquite/hub/ping': (args) => {
    arity(args, 0, 0, '');
    return { op: 'hub.ping' };
  },
  '/mesquite/channel/create': (args, cfg) => {
    arity(args, 2, 3, 'name pod [absolute|delta]');
    return {
      op: 'channel.create',
      name: channelName(args[0], cfg.control.limits),
      pod: podName(args[1], 'pod'),
      mode: args.length > 2 ? word(args[2], 'mode', MODES) : null,
    };
  },
  '/mesquite/channel/list': (args) => {
    arity(args, 0, 0, '');
    return { op: 'channel.list' };
  },
  '/mesquite/zero': (args) => {
    arity(args, 0, 0, '');
    return { op: 'zero.all' };
  },
  '/mesquite/register': register,
};

const MODES = ['absolute', 'delta'] as const satisfies readonly ChannelMode[];
const ZERO_SOURCES = ['pod', 'own'] as const satisfies readonly ZeroSource[];
type FixedTiming = Extract<TimingSpec, { kind: 'fixed' }>;
const METHODS = ['interpolate', 'predict'] as const satisfies readonly FixedTiming['method'][];

type ChannelVerb = (name: string, args: readonly unknown[], cfg: Config) => Command;

/** The verbs of /mesquite/channel/<name>/<verb>, with the channel name already checked. */
const CHANNEL_VERBS: Readonly<Record<string, ChannelVerb>> = {
  info: (name, args) => {
    arity(args, 0, 0, '');
    return { op: 'channel.info', name };
  },
  delete: (name, args) => {
    arity(args, 0, 0, '');
    return { op: 'channel.delete', name };
  },
  pod: (name, args) => {
    arity(args, 1, 1, 'pod');
    return { op: 'channel.pod', name, pod: podName(args[0], 'pod') };
  },
  mode: (name, args) => {
    arity(args, 1, 1, 'absolute|delta');
    return { op: 'channel.mode', name, mode: word(args[0], 'mode', MODES) };
  },
  zero: (name, args) => {
    arity(args, 0, 0, '');
    return { op: 'channel.zero', name };
  },
  'zero-source': (name, args) => {
    arity(args, 1, 1, 'pod|own');
    return { op: 'channel.zero-source', name, source: word(args[0], 'the zero source', ZERO_SOURCES) };
  },
  filter: filterCommand,
  gain: (name, args, cfg) => {
    arity(args, 1, 1, 'g');
    return { op: 'channel.gain', name, gain: bounded(args[0], 'g', 0, cfg.control.limits.gainMax) };
  },
  'axis-lock': (name, args) => ({ op: 'channel.part', name, part: part('twist', args) }),
  'swing-only': (name, args) => ({ op: 'channel.part', name, part: part('swing', args) }),
  invert: (name, args) => {
    arity(args, 1, 1, '0|1');
    return { op: 'channel.invert', name, on: flag(args[0], 'invert') };
  },
  clamp: (name, args) => {
    arity(args, 1, 1, 'deg or off');
    const a = args[0];
    if (a === 'off') return { op: 'channel.clamp', name, clampRad: null };
    if (typeof a !== 'number') fail(`deg must be a number or off, got ${show(a)}`);
    const clampRad = bounded(a, 'deg', 0, 180, true) * DEG;
    // Below about 1.4e-322 degrees the product rounds to 0 rad, which the rule 0 < deg excludes.
    if (!(clampRad > 0)) fail(`deg is too small to be an angle: ${show(a)} degrees is 0 rad`);
    return { op: 'channel.clamp', name, clampRad };
  },
  offset: (name, args) => {
    arity(args, 4, 4, 'x y z w');
    const [x, y, z, w] = ['x', 'y', 'z', 'w'].map((c, i) => num(args[i], c));
    const q = direction(quat(x, y, z, w), `the offset x y z w must have a norm of at least ${MIN_NORM}, got ${x} ${y} ${z} ${w}`);
    return { op: 'channel.offset', name, q: { x: plusZero(q.x), y: plusZero(q.y), z: plusZero(q.z), w: plusZero(q.w) } };
  },
  value: valueCommand,
  timing: timingCommand,
};

/** `filter <kind> [params...]`, `filter deadband [deg]` and `filter hold-guard 0|1`. */
function filterCommand(name: string, args: readonly unknown[], cfg: Config): Command {
  arity(args, 1, Infinity, FILTER_ARGS);
  const kind = word(args[0], 'the filter kind', [...FILTER_KINDS, 'deadband', 'hold-guard']);
  if (kind === 'deadband') {
    arity(args, 1, 2, 'deadband [deg]');
    // A geodesic angle between two rotations is at most 180 degrees: a larger deadband would act as 180.
    const deg = bounded(...orDefault(args, 1, 'deg', 'filters.deadband.angleDeg', cfg.filters.deadband.angleDeg), 0, 180);
    return { op: 'channel.deadband', name, deadbandRad: deg * DEG };
  }
  if (kind === 'hold-guard') {
    arity(args, 2, 2, 'hold-guard 0|1');
    return { op: 'channel.hold-guard', name, on: flag(args[1], 'hold-guard') };
  }
  const names: readonly FilterParam[] = FILTER_PARAMS[kind];
  arity(args, 1, 1 + names.length, filterForm(kind));
  // The command holds only the parameters given, by name: createFilter fills in the others from filters.<kind> and
  // checks the filter's own domain at apply time. A parameter left out is still held to control.limits here, under
  // its configuration key, like every other default, so a filter set up by a control message stays inside them.
  const params: Record<string, number> = {};
  names.forEach((p, i) => {
    const v = filterParam(p, ...orDefault(args, 1 + i, p, `filters.${kind}.${p}`, filterDefault(cfg, kind, p)), cfg.control.limits);
    if (1 + i < args.length) params[p] = v;
  });
  return { op: 'channel.filter', name, kind, params };
}

/** Every parameter name of every filter kind. */
type FilterParam = (typeof FILTER_PARAMS)[FilterKind][number];

/** filters.<kind>.<param>: the value createFilter gives a parameter left out (a parameter name is its key, §4). */
function filterDefault(cfg: Config, kind: FilterKind, param: FilterParam): unknown {
  const section: object | undefined = kind === 'none' ? undefined : cfg.filters[kind];
  return (section as Readonly<Record<string, unknown>> | undefined)?.[param];
}

/**
 * A filter parameter, given (`what` is its grammar name) or a default (`what` is its configuration key): finite, and
 * within control.limits where a limit exists (time constants, cutoffs, beta, horizons).
 */
function filterParam(param: FilterParam, a: unknown, what: string, L: ControlLimits): number {
  switch (param) {
    case 'tauS':
      return bounded(a, what, L.tauSMin, L.tauSMax);
    case 'minCutoffHz':
    case 'dCutoffHz':
      return bounded(a, what, L.cutoffHzMin, L.cutoffHzMax);
    case 'beta':
      return bounded(a, what, 0, L.betaMax);
    case 'maxPredictS':
      return bounded(a, what, 0, L.maxPredictSMax);
    default:
      // The Kalman noise levels, initial sigmas and innovation gate have no control limit.
      return num(a, what);
  }
}

/** axis-lock keeps the twist about the axis, swing-only the swing; `off` returns to the full rotation. */
function part(kind: 'twist' | 'swing', args: readonly unknown[]): RotationPart {
  if (args[0] === 'off') {
    arity(args, 1, 1, 'off');
    return { kind: 'full' };
  }
  if (args.length === 1 && typeof args[0] === 'string') fail(`the axis must be x y z or off, got ${show(args[0])}`);
  arity(args, 3, 3, 'x y z or off');
  return { kind, axis: unitAxis(args, 0) };
}

/** `value off`, or a ValueSpec with the defaults of the argument-count rule of §6. */
function valueCommand(name: string, args: readonly unknown[], cfg: Config): Command {
  arity(args, 1, Infinity, VALUE_ARGS);
  const kind = word(args[0], 'the value kind', ['off', ...VALUE_KINDS]);
  if (kind === 'off') {
    arity(args, 1, 1, 'off');
    return { op: 'channel.value', name, value: null };
  }
  const value = kind === 'twist' || kind === 'tilt' ? angleValue(kind, args) : rateValue(kind, args, cfg.channels.value);
  return { op: 'channel.value', name, value };
}

/**
 * `twist|tilt [x y z [minDeg maxDeg [1|127]]]`: 0, 3, 5 or 6 arguments after the kind. Bounds are degrees on the
 * wire. Defaults: the axis +Y; twist -π..π (its principal value, D-29), tilt 0..π (its range); scale 1.
 */
function angleValue(kind: 'twist' | 'tilt', args: readonly unknown[]): ValueSpec {
  const n = args.length;
  if (n !== 1 && n !== 4 && n !== 6 && n !== 7) {
    fail(`${kind} takes 0, 3, 5 or 6 arguments after its kind (x y z [minDeg maxDeg [1|127]]), got ${n - 1}`);
  }
  const axis = n > 1 ? unitAxis(args, 1) : up();
  const [min, max] = n > 4 ? ordered(args[4], args[5], 'minDeg', 'maxDeg', DEG) : kind === 'twist' ? [-Math.PI, Math.PI] : [0, Math.PI];
  return { kind, axis, min, max, scale: n > 6 ? scale(args[6]) : 1 };
}

/**
 * `speed [minRadS maxRadS [1|127]]` and `energy [minRad2S2 maxRad2S2 [1|127]]`: 0, 2 or 3 arguments after the kind, in
 * rad/s and (rad/s)². Defaults: 0 to channels.value.speedMaxRadS or energyMaxRad2S2, under the rule of given bounds
 * (min < max); scale 1. The axis is unused: +Y.
 */
function rateValue(kind: 'speed' | 'energy', args: readonly unknown[], V: ValueConfig): ValueSpec {
  const n = args.length;
  const [loName, hiName, key] =
    kind === 'speed' ? (['minRadS', 'maxRadS', 'speedMaxRadS'] as const) : (['minRad2S2', 'maxRad2S2', 'energyMaxRad2S2'] as const);
  if (n !== 1 && n !== 3 && n !== 4) fail(`${kind} takes 0, 2 or 3 arguments after its kind (${loName} ${hiName} [1|127]), got ${n - 1}`);
  const [min, max] = n > 1 ? ordered(args[1], args[2], loName, hiName) : ordered(0, V[key], loName, `channels.value.${key}`);
  return { kind, axis: up(), min, max, scale: n > 3 ? scale(args[3]) : 1 };
}

/** `on-arrival`, or `fixed [rateHz [interpolate|predict [delayS [maxPredictS]]]]` with output.fixed for the rest. */
function timingCommand(name: string, args: readonly unknown[], cfg: Config): Command {
  arity(args, 1, Infinity, TIMING_ARGS);
  const kind = word(args[0], 'the timing', ['on-arrival', 'fixed']);
  if (kind === 'on-arrival') {
    arity(args, 1, 1, 'on-arrival');
    return { op: 'channel.timing', name, timing: { kind } };
  }
  arity(args, 1, 5, 'fixed [rateHz [interpolate|predict [delayS [maxPredictS]]]]');
  const F = cfg.output.fixed;
  const L = cfg.control.limits;
  const timing: FixedTiming = {
    kind,
    rateHz: bounded(...orDefault(args, 1, 'rateHz', 'output.fixed.rateHz', F.rateHz), L.rateHzMin, L.rateHzMax),
    method: word(...orDefault(args, 2, 'method', 'output.fixed.method', F.method), METHODS),
    delayS: bounded(...orDefault(args, 3, 'delayS', 'output.fixed.delayS', F.delayS), 0, L.delaySMax),
    maxPredictS: bounded(...orDefault(args, 4, 'maxPredictS', 'output.fixed.maxPredictS', F.maxPredictS), 0, L.maxPredictSMax),
  };
  return { op: 'channel.timing', name, timing };
}

/** `box [reference [pod ...]]` or `clear`. Pod names are checked here; whether they are fresh is the handler's. */
function register(args: readonly unknown[]): Command {
  arity(args, 1, Infinity, REGISTER_ARGS);
  if (word(args[0], 'the registration', ['box', 'clear']) === 'clear') {
    arity(args, 1, 1, 'clear');
    return { op: 'register.clear' };
  }
  // Each slot is read by its index, so a hole in a sparse list is undefined and refused like any other non-pod.
  const names = Array.from({ length: args.length - 1 }, (_, i) => podName(args[1 + i], i === 0 ? 'the reference' : 'pod'));
  return {
    op: 'register.box',
    reference: names.length > 0 ? names[0] : null,
    // null: every fresh pod. Otherwise the reference counts as one of the pods: it comes first, each pod once.
    pods: names.length > 1 ? [...new Set(names)] : null,
  };
}

/** Below this norm an axis or an offset is refused (§6). */
const MIN_NORM = 1e-6;

/**
 * The most an error echoes of a string argument, in UTF-16 code units; a longer one is cut and followed by
 * "... (N characters)". An assumption, handed to the lead for D-30 (rule 0.5). It is the longest channel name a
 * configuration may allow (validateConfig: nameMaxLength <= 64), so every word the grammar accepts is shown whole, and
 * it is the length §6 allows an echoed request id. With it every error stays under 1 KB, the bound §6 gives an info
 * reply's message.
 */
const ECHO_MAX = 64;

/** Refuses an argument count outside min..max; `usage` is the grammar of the form. */
function arity(args: readonly unknown[], min: number, max: number, usage: string): void {
  if (args.length > max) fail(`too many arguments (${args.length}): expected ${usage || 'none'}`);
  if (args.length < min) fail(`missing arguments (${args.length} of ${min}): expected ${usage}`);
}

/**
 * The argument at `i` under its grammar name or, when the message stops before it, the configuration's default under
 * its key. The caller applies one rule to either, so a default outside control.limits is refused like a given value.
 */
function orDefault(args: readonly unknown[], i: number, name: string, key: string, fallback: unknown): [value: unknown, what: string] {
  return i < args.length ? [args[i], name] : [fallback, key];
}

/**
 * x, with −0 turned into 0 (−0 + 0 = +0). control.csv writes the arguments as JSON, where −0 becomes 0, so a command
 * that kept a −0 would differ from its replay and could carry a −0 into the published bytes (rule 0.7).
 */
function plusZero(x: number): number {
  return x + 0;
}

/** A finite number. */
function num(a: unknown, what: string): number {
  if (typeof a !== 'number') fail(`${what} must be a number, got ${show(a)}`);
  if (!Number.isFinite(a)) fail(`${what} must be a finite number, got ${show(a)}`);
  return plusZero(a);
}

/** A finite number with lo <= v <= hi, or lo < v <= hi when `openLow`. */
function bounded(a: unknown, what: string, lo: number, hi: number, openLow = false): number {
  const v = num(a, what);
  if (!(openLow ? v > lo : v >= lo) || !(v <= hi)) fail(`${what} must satisfy ${lo} ${openLow ? '<' : '<='} ${what} <= ${hi}, got ${v}`);
  return v;
}

/**
 * Two finite numbers with lo < hi, each multiplied by `unit` (DEG for bounds given in degrees). The order is checked
 * after the conversion, because two nearly equal angles in degrees can round to the same radians. The width hi − lo
 * must be finite as well: §5 divides by it, and a width that overflows to ∞ would turn every value into 0. Only
 * speed and energy can reach it; angle bounds are at most MAX_VALUE · π/180 in size.
 */
function ordered(a: unknown, b: unknown, loName: string, hiName: string, unit = 1): [number, number] {
  const lo = plusZero(num(a, loName) * unit);
  const hi = plusZero(num(b, hiName) * unit);
  if (!(lo < hi)) fail(`${loName} must be less than ${hiName}, got ${show(a)} and ${show(b)}`);
  if (!Number.isFinite(hi - lo)) fail(`${hiName} - ${loName} must be a finite number, got ${show(a)} and ${show(b)}`);
  return [lo, hi];
}

/** A 0|1 argument: 0 or 1, or a boolean (OSC T/F, JSON true/false). */
function flag(a: unknown, what: string): boolean {
  if (a !== 0 && a !== 1 && typeof a !== 'boolean') fail(`${what} must be 0 or 1 (or true/false), got ${show(a)}`);
  return a === 1 || a === true;
}

/** The top of a value's output range: 1 or 127. */
function scale(a: unknown): 1 | 127 {
  if (a !== 1 && a !== 127) fail(`the scale must be 1 or 127, got ${show(a)}`);
  return a;
}

/** One of the grammar's words, case-sensitive. */
function word<const W extends readonly string[]>(a: unknown, what: string, words: W): W[number] {
  if (typeof a !== 'string' || !words.includes(a)) fail(`${what} must be ${oneOf(words)}, got ${show(a)}`);
  return a as W[number];
}

const POD_LIST = POD_NAMES.join(', ');

/** A pod name of table 1.1 of docs/PROTOCOL.md, case-sensitive. The phone ("Hips") is not a pod. */
function podName(a: unknown, what: string): string {
  if (typeof a !== 'string' || !(POD_NAMES as readonly string[]).includes(a)) fail(`${what} must be a pod name (${POD_LIST}), got ${show(a)}`);
  return a;
}

/** A channel name (§6). A number where a name is expected gets the contract's own text. */
function channelName(a: unknown, limits: ControlLimits): string {
  const max = limits.nameMaxLength;
  if (typeof a !== 'string' || /^[^A-Za-z_]/.test(a)) fail('a channel name starts with a letter or _');
  if (a.length < 1 || a.length > max) fail(`a channel name has 1..${max} characters, got ${a.length}`);
  if (!NAME_RE.test(a)) fail(`a channel name has only ASCII letters, digits, _, . and -, got ${show(a)}`);
  return a;
}

/** The axis x y z at args[start..start+2], normalised; refused when its norm is below 1e-6 (§6). */
function unitAxis(args: readonly unknown[], start: number): Vec3 {
  const [x, y, z] = ['x', 'y', 'z'].map((c, k) => num(args[start + k], c));
  // The pure quaternion (x, y, z, 0) has the vector's norm, so its direction is the unit axis.
  const u = direction(quat(x, y, z, 0), `the axis x y z must have a norm of at least ${MIN_NORM}, got ${x} ${y} ${z}`);
  return [plusZero(u.x), plusZero(u.y), plusZero(u.z)];
}

/**
 * q / |q| for finite components, or the refusal when |q| is below MIN_NORM (§6). A norm that overflows a double
 * belongs to a long vector, not a short one: a quarter of it has a finite norm (each of the four components is at
 * most MAX_VALUE / 4, so the norm is at most MAX_VALUE / 2) and the same direction. Dividing by a power of two is
 * exact; only a component below 2^-1020 can lose bits, and against a component near MAX_VALUE it normalises to 0.
 */
function direction(q: Quat, refusal: string): Quat {
  const long = !Number.isFinite(norm(q));
  const u = tryNormalize(long ? quat(q.x / 4, q.y / 4, q.z / 4, q.w / 4) : q, MIN_NORM);
  if (!u) fail(refusal);
  return u;
}

/** +Y, the registered world's up (§5): the default value axis. A fresh array for every command. */
function up(): Vec3 {
  return [0, 1, 0];
}

/** "a", "a or b", "a, b or c". */
function oneOf(words: readonly string[]): string {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`;
}

/**
 * An argument as an error shows it, in printable ASCII: a string quoted, its other characters as \uXXXX and cut at
 * ECHO_MAX; a number or a boolean as is.
 */
function show(a: unknown): string {
  if (typeof a === 'string') {
    const head = JSON.stringify(a.slice(0, ECHO_MAX)).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
    return a.length > ECHO_MAX ? `${head}... (${a.length} characters)` : head;
  }
  if (typeof a === 'number' || typeof a === 'boolean' || a === null) return String(a);
  // Not a ControlArg: a list, an object or another type from a malformed JSON message.
  return `<${Array.isArray(a) ? 'list' : typeof a}>`;
}
