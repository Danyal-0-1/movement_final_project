/**
 * S6: tools that use the SVD (brief §3.7). Interface only in session 1.
 *
 * TODO(M4, brief §3.7 and §4):
 *   averageQuaternions   the principal eigenvector of Σ qᵢqᵢᵀ over a still window (Markley et al. 2007)
 *   alignPods            Wahba/Kabsch: the SVD of the cross-covariance of paired directions, with the reflection
 *                        fixed through det(U)·det(V) (Markley 1988)
 *   principalAxis        the SVD of a window of rotation vectors; the first singular vector is the dominant axis
 * Checks of brief §6: Wahba recovers a known rotation from noiseless pairs within 1e−9 rad; the average of a
 * symmetric cloud is its centre; the principal axis of a pure hinge motion is the hinge.
 */
import { NotImplementedError, type Quat, type Vec3 } from '../core/types.js';

export function averageQuaternions(_qs: Quat[]): Quat {
  throw new NotImplementedError('quaternion averaging', 'M4, brief §3.7');
}

export function alignPods(_a: Vec3[], _b: Vec3[]): Quat {
  throw new NotImplementedError('pod-to-pod alignment', 'M4, brief §3.7');
}

export function principalAxis(_rotationVectors: Vec3[]): { axis: Vec3; share: number } {
  throw new NotImplementedError('the principal motion axis', 'M4, brief §3.7');
}
