/** S6: the `none` filter: validated pass-through (brief §3.5). The processing reference of every comparison. */
import type { Filter, FilterInput, FilterPrediction, FilterResult, Quat } from '../../core/types.js';

export class NoneFilter implements Filter {
  readonly kind = 'none' as const;
  private last: Quat | null = null;

  reset(): void {
    this.last = null;
  }

  step(input: FilterInput): FilterResult {
    const action = this.last === null ? 'init' : input.fresh ? 'update' : 'hold';
    this.last = input.q;
    return { q: input.q, action };
  }

  predict(_aheadS: number): FilterPrediction | null {
    return this.last === null ? null : { q: this.last, clamped: false };
  }
}
