import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { type Config, loadConfig } from '../../src/core/config.js';
import { Pipeline } from '../../src/pipeline.js';
import { type TruthRecord, SimulatorSource } from '../../src/sources/simulator.js';

/**
 * The anchor of compatibility (docs/STEP2_INTERFACES.md): `simulate --duration 20` with the default configuration
 * publishes these bytes. Measured on session 1 (base commit 38c4571); with no named channel, no registration and no
 * control message, step 2 must publish exactly the same.
 */
const ANCHOR = { durationS: 20, published: 22827, sha256: 'ddb1dfa3858bcacc35e4072582af0b887f419376c2f680511ef064ac764c1616' };

const SCENARIOS = fileURLToPath(new URL('../../config/scenarios/', import.meta.url));
const scenarioFiles = (): string[] => readdirSync(SCENARIOS).filter((f) => f.endsWith('.yaml')).sort();

/** As `simulate` builds it (src/cli.ts): fast mode, the default heartbeat. */
function anchorSource(config: Config): SimulatorSource {
  return new SimulatorSource(config.simulator, {
    heartbeatMs: config.sources.heartbeatMs,
    realtime: false,
    durationS: ANCHOR.durationS,
  });
}

describe('the anchor of compatibility', () => {
  it('the default configuration, simulated for 20 s, publishes 22827 messages with the anchor digest', async () => {
    const { config } = loadConfig();
    const source = anchorSource(config);
    const pipeline = new Pipeline({ config, source });
    await pipeline.start();
    await source.done;
    expect(pipeline.published).toBe(ANCHOR.published);
    expect(pipeline.digest()).toBe(ANCHOR.sha256);
  }, 60_000);

  it('with the truth hook set (scoring), the same run publishes the same anchor: the hook changes no byte', async () => {
    const { config } = loadConfig();
    const source = anchorSource(config);
    let records = 0;
    source.core.onTruth = (_r: TruthRecord) => {
      records++;
    };
    const pipeline = new Pipeline({ config, source });
    await pipeline.start();
    await source.done;
    expect(records).toBeGreaterThan(20_000);
    expect(pipeline.published).toBe(ANCHOR.published);
    expect(pipeline.digest()).toBe(ANCHOR.sha256);
  }, 60_000);
});

describe('the scenario files (config/scenarios/)', () => {
  it('are the six of the contract (docs/STEP2_INTERFACES.md §11)', () => {
    expect(scenarioFiles()).toEqual([
      'compare_moving.yaml',
      'compare_stationary.yaml',
      'compare_step.yaml',
      'fixture_spin_hold_wrap_restart.yaml',
      'm3_gate.yaml',
      'max_demo.yaml',
    ]);
  });

  it.each(scenarioFiles())('%s loads over the defaults, with a fixed wall clock', (file) => {
    const { config, hash } = loadConfig({ file: join(SCENARIOS, file) });
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    // A fixed start makes the whole session, wall times included, reproducible.
    expect(typeof config.simulator.startWallMs).toBe('number');
    expect(Number.isInteger(config.simulator.startWallMs)).toBe(true);
  });

  it.each(scenarioFiles())('%s starts with a comment that says what it plants, in app axes', (file) => {
    const text = readFileSync(join(SCENARIOS, file), 'utf8');
    const head = text.slice(0, text.search(/^[^#\r\n]/m));
    expect(head.startsWith('# Mesquite Bridge scenario:')).toBe(true);
    expect(head).toContain('What it plants, in APP axes');
    expect(head).toContain('app X = pod axis [0,1,0], app Y = pod axis [0,0,1], app Z = pod axis [1,0,0]');
  });
});
