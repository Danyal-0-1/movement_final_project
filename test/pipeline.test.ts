import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { Control } from '../src/control/commands.js';
import { HubCommands } from '../src/control/hub_commands.js';
import { type Config, hashConfig } from '../src/core/config.js';
import { normalize } from '../src/core/quat.js';
import type { OutMsg, PodRec, Sink } from '../src/core/types.js';
import { BRIDGE_VERSION } from '../src/core/version.js';
import { Recorder } from '../src/log/recorder.js';
import { OscSender, decodeOsc } from '../src/outputs/osc.js';
import { WsServer } from '../src/outputs/ws.js';
import { Pipeline } from '../src/pipeline.js';
import { POD_NAMES } from '../src/protocol/constants.js';
import { ReplaySource } from '../src/sources/replay.js';
import { SimulatorSource } from '../src/sources/simulator.js';
import { CheckClient } from '../src/tools/check_client.js';
import { parseChunks, simConfig, simulate } from './sim_helpers.js';

/** Keeps everything published, exactly as encoded. */
class Capture implements Sink {
  msgs: OutMsg[] = [];
  packets: Uint8Array[] = [];
  publish(msg: OutMsg, osc: Uint8Array): void {
    this.msgs.push(msg);
    this.packets.push(osc);
  }
}

const full = (extra: Record<string, unknown> = {}): Config =>
  simConfig({
    seed: 11,
    hubStatus: { enabled: true },
    phone: { enabled: true, hz: 60, position: true },
    lossPercent: 3,
    restarts: [{ id: 5, atS: 2 }],
    ...extra,
  });

function simSource(config: Config, durationS: number, yieldEvery = 64): SimulatorSource {
  return new SimulatorSource(config.simulator, { heartbeatMs: config.sources.heartbeatMs, realtime: false, durationS, yieldEvery });
}

function recorderFor(config: Config): Recorder {
  const dir = join(mkdtempSync(join(tmpdir(), 'mb-pipe-')), 'session');
  return new Recorder(
    dir,
    {
      bridgeVersion: BRIDGE_VERSION,
      configHash: hashConfig(config),
      config,
      source: 'test',
      startedAt: new Date(0).toISOString(),
      platform: process.platform,
      node: process.version,
    },
    { fsyncMs: 1000 },
  );
}

async function run(config: Config, durationS: number, recorder?: Recorder): Promise<{ pipeline: Pipeline; capture: Capture }> {
  const capture = new Capture();
  const source = simSource(config, durationS);
  const pipeline = new Pipeline({ config, source, recorder, sinks: [capture] });
  await pipeline.start();
  await source.done;
  return { pipeline, capture };
}

describe('the pipeline, simulator to published messages', () => {
  it('publishes raw and quat for every pod frame, and the app-frame map is applied', async () => {
    const config = full();
    const { capture, pipeline } = await run(config, 5);
    const { recs } = parseChunks(config, simulate(config, 5).chunks);
    const podRecs = recs.filter((r): r is PodRec => r.kind === 'pod');
    const raw = capture.msgs.filter((m) => m.addr.endsWith('/raw'));
    const quat = capture.msgs.filter((m) => m.addr.endsWith('/quat') && m.addr.startsWith('/mesquite/pod/'));
    expect(raw).toHaveLength(podRecs.length);
    expect(quat).toHaveLength(podRecs.length);
    podRecs.forEach((r, i) => {
      expect(raw[i].addr).toBe(`/mesquite/pod/${r.name}/raw`);
      expect(raw[i].args).toEqual([r.q.x, r.q.y, r.q.z, r.q.w]);
      expect(raw[i].tArrivalNs).toBe(r.tArrivalNs);
      const n = normalize(r.q);
      expect(quat[i].addr).toBe(`/mesquite/pod/${r.name}/quat`);
      // (x, y, z, w)_pod → (y, z, x, w)_app
      expect(quat[i].args).toEqual([n.y, n.z, n.x, n.w]);
    });
    expect(pipeline.published).toBe(capture.msgs.length);
  });

  it('publishes state for every pod four times a second, restart once, the hub status and the phone', async () => {
    const config = full();
    const { capture } = await run(config, 5);
    const by = (suffix: string): OutMsg[] => capture.msgs.filter((m) => m.addr.endsWith(suffix));
    const states = by('/state');
    const names = new Set(states.map((m) => m.addr.split('/')[3]));
    expect([...names].sort()).toEqual([...POD_NAMES.slice(0, 15)].sort());
    // 5 s at one publication every 250 ms: about 20 per pod
    for (const n of names) {
      const mine = states.filter((m) => m.addr === `/mesquite/pod/${n}/state`);
      expect(mine.length).toBeGreaterThanOrEqual(18);
      expect(mine.length).toBeLessThanOrEqual(20);
      const last = mine[mine.length - 1];
      expect(last.types).toBe('sfff');
      expect(['fresh', 'held']).toContain(last.args[0]);
      expect(last.args[1]).toBeCloseTo(0.9, 2);
      expect(last.args[2] as number).toBeGreaterThan(25);
      expect(last.args[3] as number).toBeGreaterThanOrEqual(0);
    }
    // LeftHand (id 5) restarts at 2 s: silent for 1 s, so its state passes through stale
    const hand = states.filter((m) => m.addr === '/mesquite/pod/LeftHand/state').map((m) => m.args[0]);
    expect(hand).toContain('stale');
    expect(by('/restart').map((m) => m.addr)).toEqual(['/mesquite/pod/LeftHand/restart']);
    expect(by('/hub/status').length).toBeGreaterThanOrEqual(9);
    expect(by('/phone/quat').length).toBeGreaterThan(290);
    expect(by('/phone/pos').length).toBe(by('/phone/quat').length);
  });

  it('a pod that stays silent is published as lost', async () => {
    const config = full({ restarts: [{ id: 5, atS: 1, offlineS: 60 }] });
    const { capture } = await run(config, 4);
    const hand = capture.msgs.filter((m) => m.addr === '/mesquite/pod/LeftHand/state').map((m) => m.args[0]);
    expect(hand[hand.length - 1]).toBe('lost');
    expect(hand).toContain('stale');
  });

  it('is deterministic: a replay of the recorded session publishes the same bytes (rule 0.7)', async () => {
    const config = full();
    const recorder = recorderFor(config);
    const live = await run(config, 8, recorder);
    recorder.close({ publishedSha256: live.pipeline.digest() });

    const capture = new Capture();
    const source = new ReplaySource(recorder.dir, { speed: 'max' });
    const pipeline = new Pipeline({ config, source, sinks: [capture] });
    await pipeline.start();
    await source.done;

    expect(capture.packets.length).toBe(live.capture.packets.length);
    expect(capture.packets.length).toBeGreaterThan(7000);
    expect(Buffer.concat(capture.packets).equals(Buffer.concat(live.capture.packets))).toBe(true);
    expect(capture.msgs.map((m) => m.tArrivalNs)).toEqual(live.capture.msgs.map((m) => m.tArrivalNs));
    expect(pipeline.digest()).toBe(live.pipeline.digest());
    expect(JSON.parse(readFileSync(join(recorder.dir, 'summary.json'), 'utf8')).publishedSha256).toBe(pipeline.digest());
    expect(pipeline.parser.counters).toEqual(live.pipeline.parser.counters);
  });

  it('the digest follows the configuration: another frame map publishes other bytes', async () => {
    const a = await run(full(), 2);
    const b = await run(full(), 2);
    const c = await run(simConfig({ seed: 11, hubStatus: { enabled: true }, phone: { enabled: true, hz: 60, position: true }, lossPercent: 3, restarts: [{ id: 5, atS: 2 }] }, { orient: { pods: { Head: { conjugate: true } } } }), 2);
    expect(b.pipeline.digest()).toBe(a.pipeline.digest());
    expect(c.pipeline.digest()).not.toBe(a.pipeline.digest());
  });

  it('writes frames.csv with the S4 columns', async () => {
    const config = full();
    const recorder = recorderFor(config);
    await run(config, 4, recorder);
    recorder.close();
    const lines = readFileSync(join(recorder.dir, 'frames.csv'), 'utf8').trimEnd().split('\n');
    const restart = lines.filter((l) => l.split(',')[15] === '1');
    expect(restart).toHaveLength(1);
    expect(restart[0].split(',')[4]).toBe('LeftHand');
    expect(lines.some((l) => l.split(',')[13] === '1')).toBe(true);
    expect(lines.some((l) => Number(l.split(',')[14]) > 0)).toBe(true);
  });

  it('measures its own processing time when asked', async () => {
    const config = full();
    const source = simSource(config, 2);
    const pipeline = new Pipeline({ config, source, measure: true });
    await pipeline.start();
    await source.done;
    expect(pipeline.timesNs.length).toBeGreaterThan(1000);
    expect(pipeline.health()!.pods).toHaveLength(15);
  });
});

describe('the walking skeleton: simulator → pipeline → OSC and WebSocket → a test client', () => {
  it('a client receives every message, over both transports, and every one checks out', async () => {
    const config = full();
    const client = new CheckClient(true);
    const oscPort = await client.listenOsc(0);
    const ws = new WsServer({ host: '127.0.0.1', port: 0 });
    const wsPort = await ws.start();
    await client.connectWs(`ws://127.0.0.1:${wsPort}/frames`);
    // wait until the server has registered the client
    while (ws.clients.frames === 0) await new Promise((r) => setTimeout(r, 5));

    const capture = new Capture();
    const osc = new OscSender([{ host: '127.0.0.1', port: oscPort }]);
    // yield after every chunk, so that the client (in this same process) keeps up with the sender
    const source = simSource(config, 4, 1);
    const pipeline = new Pipeline({ config, source, sinks: [capture, osc, ws] });
    await pipeline.start();
    await source.done;
    const deadline = Date.now() + 5000;
    while ((client.osc.messages < capture.msgs.length || client.ws.messages < capture.msgs.length) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10));
    }

    // every message arrived, on both transports, and none had a problem
    expect(client.osc.messages).toBe(capture.msgs.length);
    expect(client.ws.messages).toBe(capture.msgs.length);
    expect(client.osc.problems).toEqual([]);
    expect(client.ws.problems).toEqual([]);

    // the OSC client decoded exactly what was published (float32 on the wire)
    capture.msgs.forEach((m, i) => {
      const got = client.oscLog[i];
      expect(got.addr).toBe(m.addr);
      expect(got.args).toEqual(m.args.map((a) => (typeof a === 'number' ? Math.fround(a) : a)));
    });
    // the WebSocket client received the same content, in full precision, plus the arrival time
    capture.msgs.forEach((m, i) => {
      expect(client.wsLog[i]).toEqual({ addr: m.addr, args: m.args, tNs: m.tArrivalNs });
    });

    // every pod's quat, raw and state arrived
    const fifteen = [...POD_NAMES.slice(0, 15)].sort();
    expect(client.osc.complete().sort()).toEqual(fifteen);
    expect(client.ws.complete().sort()).toEqual(fifteen);
    expect(client.report()).toMatch(/LeftHand/);

    await client.close();
    await osc.close();
    await ws.close();
  }, 30_000);

  it('the /raw path carries the byte stream unmodified, and /control answers ping', async () => {
    const config = full();
    const source = simSource(config, 2, 1);
    const control = new Control(new HubCommands(source));
    const ws = new WsServer({ host: '127.0.0.1', port: 0 }, async (req) => {
      const r = await control.handle(req.addr, req.args);
      return { reply: r.command, ok: r.ok, message: r.message };
    });
    const port = await ws.start();

    const rawBytes: Buffer[] = [];
    const raw = new WebSocket(`ws://127.0.0.1:${port}/raw`);
    raw.on('message', (d) => rawBytes.push(d as Buffer));
    const ctl = new WebSocket(`ws://127.0.0.1:${port}/control`);
    const bad = new WebSocket(`ws://127.0.0.1:${port}/nope`);
    const badClosed = new Promise<number>((r) => bad.on('close', (code) => r(code)));
    await Promise.all([new Promise((r) => raw.once('open', r)), new Promise((r) => ctl.once('open', r))]);
    while (ws.clients.raw === 0 || ws.clients.control === 0) await new Promise((r) => setTimeout(r, 5));
    expect(await badClosed).toBe(1008);

    const replies: unknown[] = [];
    ctl.on('message', (d) => replies.push(JSON.parse(d.toString())));
    ctl.send(JSON.stringify({ addr: '/mesquite/hub/ping', args: [] }));
    ctl.send(JSON.stringify({ addr: '/mesquite/pod/Head/zero' }));
    ctl.send('not json');

    const pipeline = new Pipeline({ config, source, sinks: [ws] });
    await pipeline.start();
    await source.done;
    const want = Buffer.concat(simulate(config, 2).chunks.map((c) => c.bytes));
    const deadline = Date.now() + 5000;
    while ((Buffer.concat(rawBytes).length < want.length || replies.length < 3) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(Buffer.concat(rawBytes).equals(want)).toBe(true);
    // replies carry the command they answer; their order is not promised
    const reply = (addr: string): { ok: boolean; message: string } =>
      (replies as { reply: string; ok: boolean; message: string }[]).find((r) => r.reply === addr)!;
    expect(reply('/mesquite/hub/ping').ok).toBe(false);
    expect(reply('/mesquite/hub/ping').message).toMatch(/nothing was sent/);
    expect(reply('/mesquite/pod/Head/zero')).toMatchObject({ ok: false, message: 'not implemented yet: M3' });
    expect(reply('')).toMatchObject({ ok: false });

    raw.close();
    ctl.close();
    await ws.close();
  }, 30_000);

  it('control replies reach the outputs but are not part of the reproducible stream', async () => {
    const config = full();
    const capture = new Capture();
    const source = simSource(config, 1);
    const pipeline = new Pipeline({ config, source, sinks: [capture] });
    await pipeline.start();
    await source.done;
    const before = pipeline.digest();
    const n = pipeline.published;
    pipeline.reply('/mesquite/hub/ping', true, 'ping sent');
    const last = capture.packets[capture.packets.length - 1];
    expect(decodeOsc(last)).toEqual([{ addr: '/mesquite/control/reply', types: 'sss', args: ['/mesquite/hub/ping', 'ok', 'ping sent'] }]);
    expect(pipeline.digest()).toBe(before);
    expect(pipeline.published).toBe(n);
  });
});
