/**
 * S6: the filters by kind (brief §3.5; step 2 brief §3). One stateful instance per channel.
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §4). The exported names and signatures below are fixed; the bodies arrive in M4.
 *
 *   createFilter(spec, cfg)        the filter of a channel: the kind, wrapped in the deadband when spec.deadbandRad > 0
 *   resolveFilterParams(...)       the complete parameter set of a kind, defaults filled in from the configuration
 *
 * Hold guard is applied by the channel, which decides what `fresh` and `dtS` an input carries (D-35).
 * The timing rule shared by slerp, oneeuro and kalman is decideStep() in ./common.ts. `none` is exempt from it and
 * from the sign rule: it returns its input unchanged on every packet, so each pod's own stream stays session 1's.
 * The deadband stage (spec.deadbandRad > 0) emits its reference while the filter's estimate stays within the angle;
 * its predict() returns the reference while the prediction is within the angle, and never moves the reference.
 */
import type { Config } from '../../core/config.js';
import { FILTER_KINDS, type Filter, type FilterKind, type FilterSpec, NotImplementedError } from '../../core/types.js';
import { NoneFilter } from './none.js';

export { FILTER_KINDS };
export type { FilterKind };

/**
 * The parameters of `kind` with every name of FILTER_PARAMS[kind] present: those given, else the defaults of
 * `cfg.<kind>.<name>` (parameter names equal configuration keys).
 * Throws a RangeError for an unknown name, or a value that is not finite or is outside the filter's domain.
 */
export function resolveFilterParams(kind: FilterKind, params: Record<string, number>, _cfg: Config['filters']): Record<string, number> {
  if (kind === 'none') {
    if (Object.keys(params).length > 0) throw new RangeError('the none filter takes no parameters');
    return {};
  }
  throw new NotImplementedError(`the ${kind} filter`, 'M4, brief §3.5');
}

/** The filter a channel runs. Throws a RangeError for parameters outside their domain. */
export function createFilter(spec: FilterSpec, cfg: Config['filters']): Filter {
  if (!(FILTER_KINDS as readonly string[]).includes(spec.kind)) throw new Error(`unknown filter "${String(spec.kind)}"`);
  if (spec.kind === 'none' && spec.deadbandRad === 0) {
    resolveFilterParams('none', spec.params, cfg);
    return new NoneFilter();
  }
  throw new NotImplementedError(`the ${spec.kind} filter`, 'M4, brief §3.5');
}
