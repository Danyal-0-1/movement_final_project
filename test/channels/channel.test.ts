import { describe, expect, it } from 'vitest';
import { ChannelBank } from '../../src/channels/channel.js';
import { createFilter } from '../../src/channels/filters/index.js';
import { createKalmanFilter } from '../../src/channels/filters/kalman.js';
import { NoneFilter } from '../../src/channels/filters/none.js';
import { createOneEuroFilter } from '../../src/channels/filters/oneeuro.js';
import { createSlerpFilter } from '../../src/channels/filters/slerp.js';
import { applyMapping } from '../../src/channels/mapping.js';
import { alignPods, averageQuaternions, principalAxis } from '../../src/channels/svd_tools.js';
import { fromAxisAngle } from '../../src/core/quat.js';
import type { Oriented, PodRec, PodSample, Quat } from '../../src/core/types.js';

function sample(name: string, restart = false): PodSample {
  const rec: PodRec = { kind: 'pod', id: 0, name, batt: 1, q: { x: 0, y: 0, z: 0, w: 1 }, count: 0, ms: 0, tArrivalNs: 0n };
  return { rec, held: false, gap: 0, restart, status: 'fresh' };
}
const oriented = (name: string, q: Quat, t: bigint): Oriented => ({ name, qApp: q, tArrivalNs: t });

describe('channels (session 1: pass-through)', () => {
  it('the none filter returns its input', () => {
    const f = new NoneFilter();
    const q = fromAxisAngle([1, 2, 3], 1.1);
    expect(f.step(q, 0.03)).toBe(q);
    f.reset();
    expect(f.step({ x: 0, y: 0, z: 0, w: 1 }, 0)).toEqual({ x: 0, y: 0, z: 0, w: 1 });
  });

  it('each pod has one channel, named after the pod, that passes the orientation through', () => {
    const bank = new ChannelBank({ defaultFilter: 'none' });
    const q = fromAxisAngle([0, 1, 0], 0.5);
    const out = bank.process(oriented('Head', q, 10n), sample('Head'));
    expect(out).toEqual([{ channel: 'Head', q, tArrivalNs: 10n }]);
    const out2 = bank.process(oriented('Spine', q, 11n), sample('Spine', true));
    expect(out2).toEqual([{ channel: 'Spine', q, tArrivalNs: 11n }]);
  });

  it('later filters, mappings and SVD tools are interfaces only, with a pointer to the brief', () => {
    expect(() => createFilter('slerp')).toThrow(/M4, brief §3\.5/);
    expect(() => createFilter('kalman')).toThrow(/M4/);
    expect(() => createFilter('wobble')).toThrow(/unknown filter/);
    expect(() => createSlerpFilter({ tauS: 0.05 })).toThrow(/M4/);
    expect(() => createOneEuroFilter({ fMinHz: 1, beta: 0.02, dCutoffHz: 1 })).toThrow(/M4/);
    expect(() => createKalmanFilter({ processNoise: 1, measurementNoise: 1, predictS: 0 })).toThrow(/M4/);
    expect(() => applyMapping({ kind: 'invert' }, { x: 0, y: 0, z: 0, w: 1 })).toThrow(/M3/);
    expect(() => averageQuaternions([])).toThrow(/M4/);
    expect(() => alignPods([], [])).toThrow(/M4/);
    expect(() => principalAxis([])).toThrow(/M4/);
  });
});
