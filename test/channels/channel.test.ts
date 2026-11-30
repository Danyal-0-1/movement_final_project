import { describe, expect, it } from 'vitest';
import { ChannelBank } from '../../src/channels/channel.js';
import { NoneFilter } from '../../src/channels/filters/none.js';
import { loadConfig } from '../../src/core/config.js';
import { fromAxisAngle } from '../../src/core/quat.js';
import type { Oriented, PodRec, PodSample, Quat, SampleTiming } from '../../src/core/types.js';
import { Calibration } from '../../src/orient/calibration.js';

const config = loadConfig().config;

function sample(name: string, restart = false): PodSample {
  const rec: PodRec = { kind: 'pod', id: 0, name, batt: 1, q: { x: 0, y: 0, z: 0, w: 1 }, count: 0, ms: 0, tArrivalNs: 0n };
  return { rec, held: false, gap: 0, restart, status: 'fresh' };
}
const oriented = (name: string, q: Quat, t: bigint): Oriented => ({
  name,
  qApp: q,
  qReg: q,
  tArrivalNs: t,
  cal: { epoch: 0, frameGen: 0, zeroGen: 0, registration: 'none', zero: 'none' },
});
const timing: SampleTiming = { epoch: 0, fresh: true, tSampleS: 0, dtS: null, dtSource: 'none' };

describe('channels: the default channel of a pod', () => {
  it('the none filter returns its input, and says what it did with it', () => {
    const f = new NoneFilter();
    const q = fromAxisAngle([1, 2, 3], 1.1);
    expect(f.predict(0.01)).toBeNull();
    expect(f.step({ q, dtS: null, fresh: true })).toEqual({ q, action: 'init' });
    expect(f.step({ q, dtS: 0.03, fresh: true }).q).toBe(q);
    expect(f.step({ q, dtS: 0, fresh: false }).action).toBe('hold');
    expect(f.predict(0.01)).toEqual({ q, clamped: false });
    f.reset();
    expect(f.step({ q: { x: 0, y: 0, z: 0, w: 1 }, dtS: null, fresh: true })).toEqual({ q: { x: 0, y: 0, z: 0, w: 1 }, action: 'init' });
  });

  it('each pod has one channel, named after the pod, that passes the orientation through', () => {
    const bank = new ChannelBank(config, new Calibration(config.calibration));
    const q = fromAxisAngle([0, 1, 0], 0.5);
    const out = bank.process(oriented('Head', q, 10n), timing, sample('Head'));
    expect(out).toEqual([{ kind: 'pod', channel: 'Head', q, tArrivalNs: 10n, action: 'init' }]);
    const out2 = bank.process(oriented('Spine', q, 11n), timing, sample('Spine', true));
    expect(out2).toEqual([{ kind: 'pod', channel: 'Spine', q, tArrivalNs: 11n, action: 'init' }]);
  });
});
