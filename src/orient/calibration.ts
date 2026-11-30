/**
 * S5, second half: calibration. It turns a mapped sample into an oriented one: registered, and as a delta when the
 * pod has a zero. It owns the still window, the heading registration and each pod's default zero.
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §3). The exported names and signatures below are fixed; the bodies arrive in M3.
 *
 * It reads no clock: "now" is passed in, and is the arrival time of the chunk in hand (rule 0.7).
 * It never writes to the hub. A restart of a pod makes that pod's zero and registration invalid (`recal`); from then
 * until the pod is registered again its K is identity (qReg = qApp). A restart is applied when `restart` is true OR
 * when timing.epoch differs from the epoch held for the pod, so a restart flagged on a packet the mapper dropped
 * takes effect at the next mapped one.
 */
import type { CalibrationConfig } from '../core/config.js';
import { type Mapped, NotImplementedError, type Oriented, type Quat, type RefState, type SampleTiming } from '../core/types.js';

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

export class Calibration {
  constructor(
    protected readonly cfg: CalibrationConfig,
    protected readonly representative?: Representative,
  ) {}

  /**
   * One mapped sample, in stream order, for every packet the mapper accepts (fresh or not). Feeds the still window
   * with fresh samples (timing.fresh), applies a restart (the pod's zero and registration become `recal`, K becomes
   * identity, frameGen and zeroGen increase, the window is emptied), and returns the oriented sample.
   */
  orient(_m: Mapped, _timing: SampleTiming, _restart: boolean): Oriented {
    throw new NotImplementedError('calibration', 'M3, brief §3.4');
  }

  /** K ⊗ qApp for the named pod; qApp unchanged while it is not registered. */
  registered(_name: string, _qApp: Quat): Quat {
    throw new NotImplementedError('calibration', 'M3, brief §3.4');
  }

  /**
   * The representative of the pod's still window at time `nowNs`. Refused, with a reason, when the pod is unknown,
   * has no fresh sample within maxAgeS, or (with zeroRequireStill) is moving. Changes nothing.
   */
  capture(_name: string, _nowNs: bigint): Capture {
    throw new NotImplementedError('calibration', 'M3, brief §3.4');
  }

  /** Captures the pod's default zero. On success zeroGen increases. On failure nothing changes. */
  zeroPod(_name: string, _nowNs: bigint): Capture {
    throw new NotImplementedError('calibration', 'M3, brief §3.4');
  }

  /**
   * Box registration, atomic: either every requested pod is registered, or nothing changes and the reason names the
   * first pod that failed (missing, stale, moving, or ambiguous: tilt against the reference above maxTiltDeg).
   * `pods`: the pods to register (the reference counts as one of them), or null for every pod with a fresh sample.
   * `reference`: null takes the first requested pod in id order. K_i = K_ref ⊗ twist_+Y(q_box,ref ⊗ q_box,i⁻¹), where
   * K_ref is the reference's current K (identity when unregistered); the reference keeps its K. A reference whose
   * registration is `recal` is accepted only when every registered pod is in the requested set. On success each
   * registered pod's frameGen increases.
   */
  registerBox(_reference: string | null, _pods: string[] | null, _nowNs: bigint): RegisterResult {
    throw new NotImplementedError('calibration', 'M3, brief §3.4');
  }

  /** Removes every registration. frameGen increases for each pod that was registered. */
  clearRegistration(): void {
    throw new NotImplementedError('calibration', 'M3, brief §3.4');
  }

  /** The calibration state of a pod; null for a pod never seen. */
  podState(_name: string): PodCalState | null {
    throw new NotImplementedError('calibration', 'M3, brief §3.4');
  }

  /** The names of the pods seen so far, in id order. */
  pods(): string[] {
    throw new NotImplementedError('calibration', 'M3, brief §3.4');
  }
}
