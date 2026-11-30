/**
 * S4b: the sample clock (step 2 brief §3 "Sample timing and filter lifecycle").
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §2). The exported names and signatures below are fixed; the body arrives in M4.
 *
 * A pod frame carries two 16-bit numbers with separate wraps and epochs: `count`, which follows transmissions, and
 * `ms`, which is the pod's own clock when the sensor sample was decoded. Filters need the time between sensor
 * samples, so this stage unwraps `ms` per pod, within a boot epoch, and checks it against the arrival clock.
 * The rows of docs/STEP2_INTERFACES.md §2, first match wins ("the reference" is the packet Δms and Δt are measured from):
 *
 *   1. first sight, or sample.restart (even when held): fresh, dtS null, 'none', tSampleS 0, epoch+1 on a restart;
 *      this packet becomes the reference
 *   2. sample.held or sample.suspect: not fresh, dtS 0, 'none', tSampleS unchanged; the reference is kept
 *   3. a legacy JSON pod: fresh, dtS = the arrival interval since the reference (it may be 0), 'arrival'
 *   4. binary, −(tol + maxDelayMs) ≤ Δms − Δt_arrival ≤ tol and Δms > 0: fresh, dtS = Δms/1000, 'pod-ms'
 *      (tol = msTolMs + msTolFraction·Δt_arrival; the number of wraps puts Δms − Δt_arrival in that window)
 *   5. any other binary packet (a duplicate, out of order, or contradicted): not fresh, dtS 0, 'none'; reference kept
 *
 * It reads no clock. The arrival timeline stays the one used for replay, scheduling and output age.
 */
import type { Config } from '../core/config.js';
import { NotImplementedError, type PodSample, type SampleTiming } from '../core/types.js';

export class SampleClock {
  /** `ms` wraps every 65.536 s. The check against the arrival clock uses state.restart.msTolMs and msTolFraction. */
  constructor(protected readonly cfg: Config['state']) {}

  /** One pod packet, in stream order. Keeps one timeline per pod id. */
  step(_sample: PodSample): SampleTiming {
    throw new NotImplementedError('the sample clock', 'M4, step 2 brief §3');
  }

  /** How many fresh samples took their interval from the arrival clock, per pod name, since the start. */
  fallbacks(): Record<string, number> {
    throw new NotImplementedError('the sample clock', 'M4, step 2 brief §3');
  }
}
