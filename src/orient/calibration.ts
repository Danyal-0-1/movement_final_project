/**
 * S5, second half: calibration. It turns a mapped sample into an oriented one: registered, and as a delta when the
 * pod has a zero. It owns the still window, the heading registration and each pod's default zero.
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §3). The exported names and signatures below are fixed.
 *
 * It reads no clock: "now" is passed in, and is the arrival time of the chunk in hand (rule 0.7).
 * It never writes to the hub. A restart of a pod makes that pod's zero and registration invalid (`recal`); from then
 * until the pod is registered again its K is identity (qReg = qApp). A restart is applied when `restart` is true OR
 * when timing.epoch differs from the epoch held for the pod, so a restart flagged on a packet the mapper dropped
 * takes effect at the next mapped one.
 *
 * Per pod, by name, it keeps:
 * - the still window: the newest fresh samples of the current epoch, { tArrivalNs, qApp } in stream order, at most
 *   STILL_WINDOW_CAPACITY of them. A capture at `now` reads those with now − windowS ≤ tArrivalNs ≤ now.
 * - the default zero, stored in the mapped frame (q_zero,app) and used as q_zero = K ⊗ q_zero,app, so a zero survives
 *   a registration: D = K·D_app·K⁻¹, the same physical rotation in the new world frame. An `ok` zero always belongs
 *   to the pod's current epoch, because a restart makes it `recal` at once.
 * - the registration K, a turn about +Y; identity while the pod is not registered.
 * - frameGen (registration applied, cleared, or lost to a restart) and zeroGen (zero captured or invalidated).
 *
 * A refused capture of a pod never seen says `unknown pod <name>`. Every other refusal that concerns a pod starts
 * `<pod>: <cause> (`, with the cause one of `missing` (a registration names a pod never seen), `stale` (no fresh
 * sample within maxAgeS), `moving` (the window is not still), `ambiguous` (not in the reference's orientation, or
 * upside down against it), `recal` (a restarted reference that would leave registered pods behind) or `unregistered`
 * (the same for a reference that was not registered). The text is ASCII, for the OSC reply.
 */
import type { CalibrationConfig } from '../core/config.js';
import { DEG, IDENTITY, angleBetween, mul, norm, normalize, shortestArc, tryNormalize } from '../core/quat.js';
import type { CalInfo, Mapped, Oriented, Quat, RefState, SampleTiming } from '../core/types.js';
import { podIdByName } from '../protocol/constants.js';
import { headingCorrection, headingDefined, twistAboutUp } from './register.js';
import { deltaFrom } from './zero.js';

/**
 * The most fresh samples a pod's still window keeps (assumption): 16 s at a pod's nominal 32 Hz (brief §2.5), far
 * more than calibration.windowS (0.5 s) needs. It bounds the memory whatever windowS is set to, and so it also bounds
 * calibration.minSamples (the constructor refuses more).
 */
export const STILL_WINDOW_CAPACITY = 512;

/** The representative rotation of a still window. M3: a sign-aligned mean. M4: the eigenvector average of svd_tools. */
export type Representative = (qs: Quat[]) => { q: Quat; concentration: number };

/** A reference captured from a pod's still window. `qApp` is in the mapped frame (before registration). */
export type Capture =
  | {
      ok: true;
      qApp: Quat;
      /** Fresh samples used. 1 when the pod was moving and the newest sample was taken. */
      samples: number;
      /** The largest angle between a sample of the window and the representative, radians. */
      spreadRad: number;
      /** The window passed the stillness check. */
      still: boolean;
      /** The pod's boot epoch at the capture. */
      epoch: number;
    }
  | { ok: false; reason: string };

export type RegisterResult =
  | { ok: true; reference: string; pods: { name: string; headingRad: number; tiltRad: number; samples: number }[] }
  | { ok: false; reason: string };

export interface PodCalState {
  epoch: number;
  frameGen: number;
  zeroGen: number;
  registration: RefState;
  zero: RefState;
  /** The heading correction in use, radians about +Y; 0 when not registered. */
  headingRad: number;
}

/**
 * The M3 representative: every sample takes the sign nearest the newest one (q and −q are the same rotation), and
 * the sum is normalised. concentration = |Σq|/n, in 0..1: 1 when every sample is the same rotation, and cos(ε/2) for
 * samples spread symmetrically ε radians about a centre. `qs`: at least one unit quaternion, oldest first.
 */
export function signAlignedMean(qs: Quat[]): { q: Quat; concentration: number } {
  const newest = qs[qs.length - 1];
  const sum = { x: 0, y: 0, z: 0, w: 0 };
  for (const q of qs) {
    const a = shortestArc(q, newest);
    sum.x += a.x;
    sum.y += a.y;
    sum.z += a.z;
    sum.w += a.w;
  }
  // Every aligned sample has a dot product ≥ 0 with the newest one, which adds 1: |Σq| ≥ 1, never 0.
  return { q: normalize(sum), concentration: norm(sum) / qs.length };
}

interface Sample {
  tNs: bigint;
  qApp: Quat;
}

/**
 * A pod's default zero, in the mapped frame. No epoch is kept with it: while it is `ok` it belongs to the pod's
 * current epoch, because a restart makes it `recal` at once.
 */
type ZeroRef = { state: 'none' | 'recal' } | { state: 'ok'; qApp: Quat };
/** A pod's heading registration: K, a turn about +Y in the canonical form of twistAboutUp, and its angle in radians. */
type Registered = { state: 'ok'; k: Quat; headingRad: number };
type Registration = { state: 'none' | 'recal' } | Registered;

interface Pod {
  epoch: number;
  /** The newest fresh samples of the current epoch, in stream order, at most STILL_WINDOW_CAPACITY. */
  window: Sample[];
  zero: ZeroRef;
  reg: Registration;
  frameGen: number;
  zeroGen: number;
}

/** What a pod's still window shows at one moment: a refusal, or the window and what a still capture would take. */
type Look =
  | { ok: false; cause: 'missing' | 'stale'; detail: string }
  | {
      ok: true;
      pod: Pod;
      /** The newest fresh sample at or before now. */
      newest: Quat;
      /** The samples in the window. */
      samples: number;
      /** Their representative, a unit quaternion with the sign of `newest`; `newest` itself when there is none. */
      q: Quat;
      /** The largest angle between a sample of the window and `q`, radians. */
      spreadRad: number;
      /** Why the window is not still; empty when it is. */
      notStill: string[];
    };

/** Pod names in id order (brief §2.1). A name outside the table (none reaches S5 from the parser) sorts first, by name. */
function byId(a: string, b: string): number {
  return podIdByName(a) - podIdByName(b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** A refusal that names the pod and the cause. ASCII only: an OSC reply replaces anything else. */
function refusal(pod: string, cause: string, detail: string): { ok: false; reason: string } {
  return { ok: false, reason: `${pod}: ${cause} (${detail})` };
}

/**
 * K ⊗ q for the pod. q itself, the same object, while the pod is not registered or its K is the identity (what a
 * reference that was not registered, or had restarted, keeps): K ⊗ q would equal q but could turn a −0 into +0, and
 * such a pod's stream keeps session 1's bytes. A registered K is canonical (twistAboutUp: x = z = 0, w ≥ 0, unit), so
 * it is the identity exactly when y = 0.
 */
function applyK(p: Pod, q: Quat): Quat {
  if (p.reg.state !== 'ok' || p.reg.k.y === 0) return q;
  return mul(p.reg.k, q);
}

function calInfo(p: Pod): CalInfo {
  return { epoch: p.epoch, frameGen: p.frameGen, zeroGen: p.zeroGen, registration: p.reg.state, zero: p.zero.state };
}

/** A restart of one pod: its zero and registration become recal (K identity), its window empties, both generations increase. */
function restartPod(p: Pod, epoch: number): void {
  if (p.zero.state === 'ok') p.zero = { state: 'recal' };
  if (p.reg.state === 'ok') p.reg = { state: 'recal' };
  p.window = [];
  p.frameGen++;
  p.zeroGen++;
  p.epoch = epoch;
}

export class Calibration {
  private readonly byName = new Map<string, Pod>();
  private readonly windowNs: bigint;
  private readonly maxAgeNs: bigint;

  constructor(
    protected readonly cfg: CalibrationConfig,
    protected readonly representative?: Representative,
  ) {
    // A window never holds more than its capacity, so a larger minSamples could never be still: no zero would be
    // still and no registration could pass. Refused here, at start, rather than at every capture.
    if (!(cfg.minSamples <= STILL_WINDOW_CAPACITY)) {
      throw new Error(
        `configuration: calibration.minSamples is ${cfg.minSamples}; a still window holds at most ${STILL_WINDOW_CAPACITY} samples`,
      );
    }
    this.windowNs = BigInt(Math.round(cfg.windowS * 1e9));
    this.maxAgeNs = BigInt(Math.round(cfg.maxAgeS * 1e9));
  }

  /**
   * One mapped sample, in stream order, for every packet the mapper accepts (fresh or not). Feeds the still window
   * with fresh samples (timing.fresh), applies a restart (the pod's zero and registration become `recal`, K becomes
   * identity, frameGen and zeroGen increase, the window is emptied), and returns the oriented sample:
   * qReg = K ⊗ qApp, and delta = D = qReg ⊗ (K ⊗ q_zero,app)⁻¹ while the pod's zero is ok.
   */
  orient(m: Mapped, timing: SampleTiming, restart: boolean): Oriented {
    let p = this.byName.get(m.name);
    if (!p) {
      // First sight: nothing to invalidate, even when flagged; the epoch is recorded.
      p = { epoch: timing.epoch, window: [], zero: { state: 'none' }, reg: { state: 'none' }, frameGen: 0, zeroGen: 0 };
      this.byName.set(m.name, p);
    } else if (restart || timing.epoch !== p.epoch) {
      restartPod(p, timing.epoch);
    }
    if (timing.fresh) {
      p.window.push({ tNs: m.tArrivalNs, qApp: m.qApp });
      if (p.window.length > STILL_WINDOW_CAPACITY) p.window.shift();
    }
    const qReg = applyK(p, m.qApp);
    const out: Oriented = { name: m.name, qApp: m.qApp, tArrivalNs: m.tArrivalNs, qReg, cal: calInfo(p) };
    if (p.zero.state === 'ok') out.delta = deltaFrom(qReg, applyK(p, p.zero.qApp));
    return out;
  }

  /** K ⊗ qApp for the named pod; qApp unchanged while it is not registered. */
  registered(name: string, qApp: Quat): Quat {
    const p = this.byName.get(name);
    return p ? applyK(p, qApp) : qApp;
  }

  /**
   * The representative of the pod's still window at time `nowNs`. Refused, with a reason, when the pod is unknown,
   * has no fresh sample within maxAgeS, or (with zeroRequireStill) is moving. Changes nothing.
   * Still: at least minSamples samples, every one within stillDeg of the representative, and a concentration of at
   * least minConcentration. A pod that is not still gives its newest fresh sample, with samples 1 and still false.
   * The reference takes the sign of the newest sample (q and −q are the same rotation): a delta measured from it is
   * then +identity at the zero pose whatever sign rule the representative has (M4's average keeps w ≥ 0).
   */
  capture(name: string, nowNs: bigint): Capture {
    const l = this.look(name, nowNs);
    if (!l.ok) return l.cause === 'missing' ? { ok: false, reason: `unknown pod ${name}` } : refusal(name, l.cause, l.detail);
    const epoch = l.pod.epoch;
    if (l.notStill.length === 0) return { ok: true, qApp: l.q, samples: l.samples, spreadRad: l.spreadRad, still: true, epoch };
    if (this.cfg.zeroRequireStill) return refusal(name, 'moving', l.notStill.join(', '));
    return { ok: true, qApp: l.newest, samples: 1, spreadRad: l.spreadRad, still: false, epoch };
  }

  /** Captures the pod's default zero. On success zeroGen increases. On failure nothing changes. */
  zeroPod(name: string, nowNs: bigint): Capture {
    const c = this.capture(name, nowNs);
    const p = this.byName.get(name);
    if (c.ok && p) {
      p.zero = { state: 'ok', qApp: c.qApp };
      p.zeroGen++;
    }
    return c;
  }

  /**
   * Box registration, atomic: either every requested pod is registered, or nothing changes and the reason names the
   * first pod that failed (missing, stale, moving, or ambiguous: tilt against the reference above maxTiltDeg, or no
   * heading defined at all because the two ups are opposite, whatever maxTiltDeg says).
   * `pods`: the pods to register (the reference counts as one of them), or null for every pod with a fresh sample
   * (its newest fresh sample at most maxAgeS old, as a capture needs; a moving one is not skipped: it fails the request).
   * `reference`: null takes the first requested pod in id order. K_i = K_ref ⊗ twist_+Y(q_box,ref ⊗ q_box,i⁻¹), where
   * K_ref is the reference's current K (identity when unregistered); the reference keeps its K. A reference whose
   * registration is not `ok` (`recal`, as the contract says, and `none` too: either way its K is identity) is accepted
   * only when every registered pod is in the requested set, so the registered pods always share one frame. On success
   * each registered pod's frameGen increases.
   * The checks run on the reference first, then on the other pods in id order. The reply lists the pods in id order
   * with the heading correction now in use, the tilt against the reference and the samples of each window.
   */
  registerBox(reference: string | null, pods: string[] | null, nowNs: bigint): RegisterResult {
    const names = new Set(pods ?? [...this.byName].filter(([, p]) => this.freshest(p, nowNs).ok).map(([n]) => n));
    if (reference !== null) names.add(reference);
    const set = [...names].sort(byId);
    if (set.length === 0) return { ok: false, reason: pods === null ? 'no pod has a fresh sample' : 'no pods given' };
    const ref = reference ?? set[0];

    // A reference that is not registered, never (none) or no longer since a restart (recal), has K = identity:
    // registering to it starts a new frame, its own mapped frame. That is consistent only when no registered pod stays
    // behind in the old one; otherwise two frames would both say `ok` and the pods would not share one heading.
    const refState = this.byName.get(ref)?.reg.state;
    if (refState === 'none' || refState === 'recal') {
      const left = this.pods().filter((n) => !names.has(n) && this.byName.get(n)?.reg.state === 'ok');
      if (left.length > 0) {
        const why = refState === 'recal' ? 'it restarted since it was registered' : 'it is not registered';
        const them = left.length === 1 ? 'it' : 'them';
        const detail =
          `${why}, so registering to it would leave ${left.join(', ')} in the old frame; ` +
          `name ${them} too or choose a registered reference`;
        return refusal(ref, refState === 'recal' ? 'recal' : 'unregistered', detail);
      }
    }

    // Every check first; the plan is applied only when all of them pass.
    const r = this.boxLook(ref, nowNs);
    if (!r.ok) return r;
    const refReg: Registered = r.pod.reg.state === 'ok' ? r.pod.reg : { state: 'ok', k: IDENTITY, headingRad: 0 };
    const plan = [{ name: ref, pod: r.pod, reg: refReg, tiltRad: 0, samples: r.samples }];
    for (const name of set) {
      if (name === ref) continue;
      const l = this.boxLook(name, nowNs);
      if (!l.ok) return l;
      const hc = headingCorrection(r.q, l.q);
      const tilt = (hc.tiltRad / DEG).toFixed(1);
      if (!(hc.tiltRad <= this.cfg.maxTiltDeg * DEG)) {
        return refusal(name, 'ambiguous', `its up differs from ${ref}'s by ${tilt} deg, more than ${this.cfg.maxTiltDeg} deg`);
      }
      // Opposite ups pass the test above only when maxTiltDeg is within about 1e−10° of 180 or more (validateConfig
      // allows it). Their K would be identity, a correction that nothing measured.
      if (!headingDefined(r.q, l.q)) {
        return refusal(name, 'ambiguous', `its up is opposite to ${ref}'s (${tilt} deg), so no heading relates them`);
      }
      const reg: Registered = { state: 'ok', ...twistAboutUp(mul(refReg.k, hc.k)) };
      plan.push({ name, pod: l.pod, reg, tiltRad: hc.tiltRad, samples: l.samples });
    }

    for (const e of plan) {
      e.pod.reg = e.reg;
      e.pod.frameGen++;
    }
    const out = plan.map((e) => ({ name: e.name, headingRad: e.reg.headingRad, tiltRad: e.tiltRad, samples: e.samples }));
    return { ok: true, reference: ref, pods: out.sort((a, b) => byId(a.name, b.name)) };
  }

  /** Removes every registration. frameGen increases for each pod that was registered. */
  clearRegistration(): void {
    for (const p of this.byName.values()) {
      if (p.reg.state === 'ok') p.frameGen++;
      // A recal registration is dropped too; its K is already identity, so its frame does not change.
      p.reg = { state: 'none' };
    }
  }

  /** The calibration state of a pod; null for a pod never seen. */
  podState(name: string): PodCalState | null {
    const p = this.byName.get(name);
    if (!p) return null;
    const headingRad = p.reg.state === 'ok' ? p.reg.headingRad : 0;
    return { ...calInfo(p), headingRad };
  }

  /** The names of the pods seen so far, in id order. */
  pods(): string[] {
    return [...this.byName.keys()].sort(byId);
  }

  /** The pod's newest fresh sample at or before `nowNs`, or why there is none a capture may use (stale). */
  private freshest(pod: Pod, nowNs: bigint): { ok: true; sample: Sample } | { ok: false; detail: string } {
    // The window is in stream order and arrival times never decrease: the last sample at or before now is the newest.
    let newest: Sample | undefined;
    for (let i = pod.window.length - 1; i >= 0; i--) {
      if (pod.window[i].tNs <= nowNs) {
        newest = pod.window[i];
        break;
      }
    }
    if (!newest) return { ok: false, detail: `no fresh sample in epoch ${pod.epoch}` };
    const ageNs = nowNs - newest.tNs;
    if (ageNs > this.maxAgeNs) {
      return { ok: false, detail: `newest fresh sample ${(Number(ageNs) / 1e9).toFixed(3)} s old, more than ${this.cfg.maxAgeS} s` };
    }
    return { ok: true, sample: newest };
  }

  /** The still window of a pod at `nowNs` and what a still capture would take from it. Changes nothing. */
  private look(name: string, nowNs: bigint): Look {
    const pod = this.byName.get(name);
    if (!pod) return { ok: false, cause: 'missing', detail: 'never seen' };
    const f = this.freshest(pod, nowNs);
    if (!f.ok) return { ok: false, cause: 'stale', detail: f.detail };
    const newest = f.sample.qApp;
    const from = nowNs - this.windowNs;
    const qs = pod.window.filter((s) => s.tNs >= from && s.tNs <= nowNs).map((s) => s.qApp);

    const c = this.cfg;
    const notStill: string[] = [];
    if (qs.length < c.minSamples) {
      notStill.push(`${qs.length} fresh samples in the last ${c.windowS} s, at least ${c.minSamples} needed`);
    }
    if (qs.length === 0) return { ok: true, pod, newest, samples: 0, q: newest, spreadRad: 0, notStill };
    const rep = (this.representative ?? signAlignedMean)(qs);
    // An injected representative is not trusted to return a rotation: a zero or non-finite reference would spoil
    // every delta taken from it. Without one the spread is measured from the newest sample.
    const unit = tryNormalize(rep.q);
    if (!unit) notStill.push('its representative is not a rotation');
    const q = unit ? shortestArc(unit, newest) : newest;
    let spreadRad = 0;
    for (const s of qs) spreadRad = Math.max(spreadRad, angleBetween(s, q));
    // Each test is written so that a NaN fails it.
    if (!(spreadRad <= c.stillDeg * DEG)) notStill.push(`spread ${(spreadRad / DEG).toFixed(2)} deg, more than ${c.stillDeg} deg`);
    if (!(rep.concentration >= c.minConcentration)) {
      notStill.push(`concentration ${rep.concentration.toFixed(4)}, less than ${c.minConcentration}`);
    }
    return { ok: true, pod, newest, samples: qs.length, q, spreadRad, notStill };
  }

  /** The still window of one pod of a registration, or the refusal that names it (missing, stale or moving). */
  private boxLook(name: string, nowNs: bigint): Extract<Look, { ok: true }> | { ok: false; reason: string } {
    const l = this.look(name, nowNs);
    if (!l.ok) return refusal(name, l.cause, l.detail);
    return l.notStill.length > 0 ? refusal(name, 'moving', l.notStill.join(', ')) : l;
  }
}
