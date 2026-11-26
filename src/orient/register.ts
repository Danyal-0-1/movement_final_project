/**
 * S5: heading registration (brief §3.4, item 3). Interface only in session 1.
 *
 * TODO(M3, brief §3.4): at a "box" moment, when all pods lie with the same heading, compute each pod's turn about
 * up relative to a reference pod, K_i = twist_up(q_ref,box ⊗ q_i,box⁻¹), then use K_i ⊗ q_i so that all pods share
 * one heading. `twist` is in src/core/quat.ts; "up" is +Y in the app frame.
 */
import { NotImplementedError, type Quat } from '../core/types.js';

export interface HeadingRegistration {
  /** Captures the box moment: every pod's orientation (app frame, unit), and the name of the reference pod. */
  capture(pods: Map<string, Quat>, reference: string): void;
  /** K_i ⊗ q for the named pod, or q unchanged when the pod was not in the box. */
  apply(name: string, q: Quat): Quat;
  clear(): void;
}

export function createRegistration(): HeadingRegistration {
  throw new NotImplementedError('heading registration', 'M3, brief §3.4');
}
