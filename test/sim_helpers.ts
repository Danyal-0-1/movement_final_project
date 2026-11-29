import { loadConfig, type Config } from '../src/core/config.js';
import type { Chunk, Rec } from '../src/core/types.js';
import { Parser } from '../src/protocol/parser.js';
import { type PodTruth, SimulatorCore } from '../src/sources/simulator.js';

export const FIXED_WALL_MS = 1_700_000_000_000;

/** A configuration with simulator overrides, for tests. Quiet by default: no hub lines, no phone, no splits. */
export function simConfig(sim: Record<string, unknown> = {}, rest: Record<string, unknown> = {}): Config {
  return loadConfig({
    overrides: {
      ...rest,
      simulator: { startWallMs: FIXED_WALL_MS, hubStatus: { enabled: false }, phone: { enabled: false }, ...sim },
    },
  }).config;
}

/** Runs the simulator for `durationS` simulated seconds, as fast as possible. */
export function simulate(config: Config, durationS: number): { chunks: Chunk[]; truth: PodTruth[]; core: SimulatorCore } {
  const core = new SimulatorCore(config.simulator, config.sources.heartbeatMs, FIXED_WALL_MS);
  const chunks: Chunk[] = [];
  while (core.timeMs < durationS * 1000) {
    const c = core.step();
    if (c) chunks.push(c);
  }
  return { chunks, truth: core.truth(), core };
}

export function parseChunks(config: Config, chunks: Chunk[]): { recs: Rec[]; parser: Parser } {
  const parser = new Parser(config.parser);
  const recs: Rec[] = [];
  for (const c of chunks) recs.push(...parser.feed(c));
  return { recs, parser };
}
