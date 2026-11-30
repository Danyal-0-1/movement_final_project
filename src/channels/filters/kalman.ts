/**
 * S6: the Kalman filter on rotations. Signature fixed by docs/STEP2_INTERFACES.md §4; the body arrives in M4.
 *
 * TODO(M4, step 2 brief §3): a multiplicative error-state Kalman filter (Markley 2003; Solà 2017).
 * Nominal state: a unit quaternion q̂ and a world-frame angular velocity ω̂ (rad/s). Error state: (δθ, δω), six
 * numbers, with the attitude error on the left: q_true = Exp(δθ) ⊗ q̂. Measurement: the incoming quaternion.
 */
import { type Filter, NotImplementedError, type Vec3 } from '../../core/types.js';

export interface KalmanParams {
  /** σ of the attitude measurement, radians per axis. R = σ²·I (rad²). */
  measNoiseRad: number;
  /** √ of the power spectral density of the angular-acceleration noise, (rad/s²)/√Hz. */
  accelNoiseRadS2RtHz: number;
  /** σ of the attitude error at initialisation, radians per axis. */
  initAngleSigmaRad: number;
  /** σ of the angular velocity at initialisation, rad/s per axis. */
  initRateSigmaRadS: number;
  /**
   * The longest propagation without a measurement, seconds. The Δt range of this filter is
   * [dt.minS, min(dt.maxS, maxPredictS)]: a longer interval is a reinit (q̂ = input, ω̂ = 0, P = P₀).
   * predict() clamps its horizon at this value.
   */
  maxPredictS: number;
  /** An attitude residual |r| above this angle, radians, is a reinit instead of an update (an undetected restart or a glitch). */
  innovationGateRad: number;
}

export interface KalmanFilter extends Filter {
  /** The estimated angular velocity, rad/s, world frame. null while the filter has no state. */
  omega(): Vec3 | null;
  /** A copy of the 6×6 covariance of (δθ, δω): rad², rad²/s, rad²/s². null while the filter has no state. */
  covariance(): number[][] | null;
}

/** `dt`: the allowed range of Δt (config filters.dt). Below minS the input is held; above maxS the filter starts again. */
export function createKalmanFilter(_params: KalmanParams, _dt: { minS: number; maxS: number }): KalmanFilter {
  throw new NotImplementedError('the Kalman filter', 'M4, brief §3.5');
}
