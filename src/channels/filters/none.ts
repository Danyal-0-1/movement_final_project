/** S6: the `none` filter: pass-through (brief §3.5). */
import type { Filter, Quat } from '../../core/types.js';

export class NoneFilter implements Filter {
  reset(): void {}
  step(q: Quat, _dtS: number): Quat {
    return q;
  }
}
