/**
 * Performance check (brief §6): the median added processing per frame must be under 1 ms, measured, with
 * 17 pods at 32 Hz plus the phone at 60 Hz.
 *
 * Runs the whole pipeline (recorder, parser, pod state, map, channel, OSC over UDP, WebSocket with one client)
 * on a simulated suit and prints the per-record processing time.
 *
 *   npm run perf
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { loadConfig } from '../src/core/config.js';
import { BRIDGE_VERSION } from '../src/core/version.js';
import { Recorder } from '../src/log/recorder.js';
import { OscSender } from '../src/outputs/osc.js';
import { WsServer } from '../src/outputs/ws.js';
import { Pipeline } from '../src/pipeline.js';
import { SimulatorSource } from '../src/sources/simulator.js';

const seconds = Number(process.argv[2] ?? 60);
const { config, hash } = loadConfig({
  overrides: {
    simulator: {
      startWallMs: 1_700_000_000_000,
      pods: Array.from({ length: 17 }, (_, id) => ({ id, motion: { kind: 'swing', axis: [1, 1, 0], amplitudeDeg: 40, periodS: 2 + id / 10 } })),
    },
  },
});

const ws = new WsServer({ host: '127.0.0.1', port: 0 });
const port = await ws.start();
const client = new WebSocket(`ws://127.0.0.1:${port}/frames`);
let received = 0;
client.on('message', () => received++);
await new Promise((r) => client.once('open', r));
while (ws.clients.frames === 0) await new Promise((r) => setTimeout(r, 5));

// OSC goes to a UDP port nobody listens on: the cost of sending is what counts here.
const osc = new OscSender([{ host: '127.0.0.1', port: 9 }]);
const source = new SimulatorSource(config.simulator, { heartbeatMs: config.sources.heartbeatMs, realtime: false, durationS: seconds, yieldEvery: 1 });
const recorder = new Recorder(
  join(mkdtempSync(join(tmpdir(), 'mb-perf-')), 'session'),
  { bridgeVersion: BRIDGE_VERSION, configHash: hash, config, source: source.describe(), startedAt: new Date().toISOString(), platform: process.platform, node: process.version },
  { fsyncMs: config.log.fsyncMs },
);
const pipeline = new Pipeline({ config, source, recorder, sinks: [osc, ws], measure: true });

const t0 = performance.now();
await pipeline.start();
await source.done;
const wall = performance.now() - t0;
recorder.close();

const t = pipeline.timesNs.slice().sort((a, b) => a - b);
const q = (p: number): number => t[Math.min(t.length - 1, Math.floor(p * t.length))] / 1000;
const c = pipeline.parser.counters;
console.log(`simulated ${seconds} s: 17 pods at 32 Hz, the phone at 60 Hz, hub status lines`);
console.log(`records: ${t.length} (${c.podFrames} pod frames, ${c.phoneLines} phone lines, ${c.statusRecords} status)`);
console.log(`published: ${pipeline.published} messages; one WebSocket client received ${received}`);
console.log(`processing per record: median ${q(0.5).toFixed(1)} µs, p90 ${q(0.9).toFixed(1)} µs, p99 ${q(0.99).toFixed(1)} µs, max ${(t[t.length - 1] / 1000).toFixed(1)} µs`);
console.log(`whole run: ${wall.toFixed(0)} ms of processing for ${seconds} s of data (${((seconds * 1000) / wall).toFixed(0)}× real time)`);
console.log(q(0.5) < 1000 ? 'PASS: median under 1 ms per frame' : 'FAIL: median is 1 ms or more per frame');
client.close();
await osc.close();
await ws.close();
process.exit(q(0.5) < 1000 ? 0 : 1);
