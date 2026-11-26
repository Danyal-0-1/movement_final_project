/** S6: the filters by name (brief §3.5). Session 1 has `none`; the others arrive in M4. */
import { type Filter, NotImplementedError } from '../../core/types.js';
import { NoneFilter } from './none.js';

export const FILTER_NAMES = ['none', 'slerp', 'oneeuro', 'kalman', 'deadband', 'hold-guard'] as const;
export type FilterName = (typeof FILTER_NAMES)[number];

export function createFilter(name: string): Filter {
  if (name === 'none') return new NoneFilter();
  if ((FILTER_NAMES as readonly string[]).includes(name)) {
    throw new NotImplementedError(`the ${name} filter`, 'M4, brief §3.5');
  }
  throw new Error(`unknown filter "${name}"`);
}
