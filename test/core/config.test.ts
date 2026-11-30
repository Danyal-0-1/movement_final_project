import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applySet, deepMerge, hashConfig, loadConfig, stableStringify } from '../../src/core/config.js';
import { ManualClock, msToNs, nsToMs, systemClock } from '../../src/core/time.js';
import { makeRng, subSeed } from '../../src/core/rng.js';
import { BRIDGE_VERSION } from '../../src/core/version.js';

describe('configuration', () => {
  it('loads the defaults of the brief', () => {
    const { config, hash } = loadConfig();
    expect(config.serial.baudRate).toBe(115200);
    expect(config.parser).toEqual({ maxLineBytes: 512, lineStallMs: 2000, maxBufferBytes: 4096 });
    expect(config.state.freshMs).toBe(100);
    expect(config.state.staleMs).toBe(250);
    expect(config.state.lostMs).toBe(2000);
    expect(config.osc.targets).toEqual([{ host: '127.0.0.1', port: 9000 }]);
    expect(config.osc.controlPort).toBe(9001);
    expect(config.ws.port).toBe(8765);
    expect(config.orient.podToApp).toEqual([
      [0, 1, 0],
      [0, 0, 1],
      [1, 0, 0],
    ]);
    expect(config.simulator.sensorHz).toBe(55);
    expect(config.simulator.txHz).toBe(32);
    expect(config.simulator.restartTauS).toBe(4.7);
    expect(config.filters.slerp.tauS).toBe(0.05);
    expect(config.filters.oneeuro).toEqual({ minCutoffHz: 1.0, beta: 0.02, dCutoffHz: 1.0 });
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('merges a file and --set overrides, and the hash follows the content', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mb-cfg-'));
    const file = join(dir, 'c.yaml');
    writeFileSync(file, 'ws:\n  port: 9999\norient:\n  pods:\n    LeftHand: { conjugate: true }\n');
    const a = loadConfig({ file, sets: ['osc.targets.0.port=9100', 'simulator.seed=5'] });
    expect(a.config.ws.port).toBe(9999);
    expect(a.config.ws.host).toBe('127.0.0.1');
    expect(a.config.osc.targets[0].port).toBe(9100);
    expect(a.config.simulator.seed).toBe(5);
    expect(a.config.orient.pods.LeftHand.conjugate).toBe(true);
    const b = loadConfig({ file, sets: ['osc.targets.0.port=9100', 'simulator.seed=5'] });
    expect(b.hash).toBe(a.hash);
    expect(loadConfig().hash).not.toBe(a.hash);
  });

  it('rejects unknown keys and bad values', () => {
    expect(() => loadConfig({ overrides: { osc: { controlPrt: 1 } } })).toThrow(/unknown configuration key: osc.controlPrt/);
    expect(() => loadConfig({ sets: ['nope.x=1'] })).toThrow(/unknown/);
    expect(() => loadConfig({ sets: ['ws.port=70000'] })).toThrow(/port/);
    expect(() => loadConfig({ sets: ['state.staleMs=5000'] })).toThrow(/freshMs/);
    expect(() => loadConfig({ sets: ['channels.defaultFilter=wobble'] })).toThrow(/unknown filter "wobble"/);
    expect(() => loadConfig({ sets: ['output.timing=fixed'] })).toThrow(/set per channel/);
    expect(() => loadConfig({ sets: ['filters.dt.minS=1'] })).toThrow(/dt.minS < dt.maxS/);
    expect(() => loadConfig({ sets: ['output.fixed.method=guess'] })).toThrow(/interpolate or predict/);
    expect(() => loadConfig({ overrides: { control: { script: [{ atS: -1, msg: ['/mesquite/zero'] }] } } })).toThrow(/control.script/);
    expect(() => loadConfig({ sets: ['serial.maxChunkBytes=4096'] })).toThrow(/maxBufferBytes/);
  });

  it('deepMerge replaces lists and merges objects', () => {
    expect(deepMerge({ a: { b: 1, c: [1, 2] } }, { a: { c: [3] } })).toEqual({ a: { b: 1, c: [3] } });
  });

  it('applySet parses YAML scalars', () => {
    const c = { a: { b: 1, s: 'x', flag: false }, list: [{ p: 1 }] };
    applySet(c, 'a.b=2.5');
    applySet(c, 'a.s=hello');
    applySet(c, 'a.flag=true');
    applySet(c, 'list.0.p=7');
    expect(c).toEqual({ a: { b: 2.5, s: 'hello', flag: true }, list: [{ p: 7 }] });
  });

  it('stableStringify does not depend on key order', () => {
    expect(stableStringify({ b: 1, a: [{ d: 1, c: 2 }] })).toBe(stableStringify({ a: [{ c: 2, d: 1 }], b: 1 }));
    const { config } = loadConfig();
    expect(hashConfig(JSON.parse(JSON.stringify(config)))).toBe(hashConfig(config));
  });
});

describe('time, random numbers, version', () => {
  it('converts units', () => {
    expect(msToNs(1.5)).toBe(1_500_000n);
    expect(nsToMs(2_500_000n)).toBe(2.5);
  });

  it('the system clock is monotonic', () => {
    const a = systemClock.nowNs();
    const b = systemClock.nowNs();
    expect(b >= a).toBe(true);
    expect(systemClock.wallMs()).toBeGreaterThan(1_600_000_000_000);
  });

  it('the manual clock moves only when told', () => {
    const c = new ManualClock(0n, 1000);
    c.advanceMs(250);
    expect(c.nowNs()).toBe(250_000_000n);
    expect(c.wallMs()).toBe(1250);
  });

  it('the generator is repeatable, and sub-streams differ', () => {
    const a = makeRng(42);
    const b = makeRng(42);
    const xs = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(xs);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(subSeed(1, 0)).not.toBe(subSeed(1, 1));
    const g = makeRng(9);
    let sum = 0;
    let sq = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) {
      const x = g.gauss();
      sum += x;
      sq += x * x;
    }
    expect(Math.abs(sum / n)).toBeLessThan(0.03);
    expect(Math.abs(sq / n - 1)).toBeLessThan(0.05);
  });

  it('has a version', () => {
    expect(BRIDGE_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });
});
