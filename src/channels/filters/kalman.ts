/**
 * S6: the Kalman filter on rotations. Interface only in session 1.
 *
 * TODO(M4, brief §3.5 and §4): a constant-angular-velocity, error-state (multiplicative) Kalman filter on the
 * rotation-vector error (Markley 2003; Solà 2017). State: the attitude error and the angular velocity.
 * Measurement: the quaternion. Outputs q̂ and ω̂, with an optional prediction ahead by a set time.
 * Parameters: process noise (rad/s²)², measurement noise (rad²), predict (s); tune them in brief §6.
 */
import { type Filter, NotImplementedError, type Vec3 } from '../../core/types.js';

export interface KalmanFilter extends Filter {
  /** The estimated angular velocity, rad/s. */
  omega(): Vec3;
}

export function createKalmanFilter(_params: { processNoise: number; measurementNoise: number; predictS: number }): KalmanFilter {
  throw new NotImplementedError('the Kalman filter', 'M4, brief §3.5');
}
