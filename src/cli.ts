#!/usr/bin/env node
/**
 * The command line of the bridge: serve | list-ports | record | replay | simulate | check | bench | report.
 * Run `mesquite-bridge help` for the options.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';


import { type Config, loadConfig } from './core/config.js';
import type { Sink, Source } from './core/types.js';
import { BRIDGE_VERSION } from './core/version.js';
import { Recorder } from './log/recorder.js';
import { type SessionMeta, readMeta, readSummary, sessionName } from './log/session.js';
import { OscControlListener, OscSender } from './outputs/osc.js';
import { WsServer } from './outputs/ws.js';
import { Pipeline } from './pipeline.js';
import { ReplaySource } from './sources/replay.js';
import { SerialSource, choosePort, isLikelyHub, nodeSerialBackend } from './sources/serial.js';
import { SimulatorSource } from './sources/simulator.js';
import { CheckClient } from './tools/check_client.js';

const HELP = `mesquite-bridge ${BRIDGE_VERSION}

  serve       run the bridge: read a source, record it, publish over OSC and WebSocket
                --source serial|simulate|replay   (default: serial)
                --port <path>       the serial port (default: the remembered one, else the only likely hub)
                --session <dir>     the session to replay (with --source replay)
                --speed <n|max>     replay speed (default 1)
                --duration <s>      stop after this many seconds (simulate)
                --no-record         do not write a session folder
  list-ports  list the serial ports
  record      like serve, but without the network outputs
  replay      replay a session through the pipeline:  replay <dir> [--speed n|max] [--verify] [--publish]
                --verify            check that the replay publishes exactly what the live run published
                --publish           also send the replay to OSC and WebSocket
  simulate    write a simulated session to disk, as fast as possible:  simulate --duration <s> [--out <dir>]
  check       a test client: listen to a running bridge and check every message
                --seconds <s>       how long to listen (default 5)
                --pods <n>          how many pods must be complete (default 1)
  bench       the sensor test bench (arrives in M6)
  report      the test-bench reports (arrives in M6)

  Every command takes:
                --config <file>     a YAML or JSON file merged over config/default.yaml
                --set path=value    one override, e.g. --set osc.targets.0.port=9100 (repeatable)
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: 'string' },
    set: { type: 'string', multiple: true },
    source: { type: 'string' },
    port: { type: 'string' },
    session: { type: 'string' },
    speed: { type: 'string' },
    duration: { type: 'string' },
    out: { type: 'string' },
    seconds: { type: 'string' },
    pods: { type: 'string' },
    'no-record': { type: 'boolean' },
    verify: { type: 'boolean' },
    publish: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});

const log = (s: string): void => void process.stderr.write(s + '\n');

function number(name: string, v: string | undefined, fallback?: number): number {
  if (v === undefined) {
    if (fallback === undefined) throw new Error(`--${name} is needed`);
    return fallback;
  }
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name} must be a number`);
  return n;
}

function speed(v: string | undefined): number | 'max' {
  if (v === undefined) return 1;
  return v === 'max' ? 'max' : number('speed', v);
}

/** Where the chosen serial port is remembered between runs (brief §2.4). */
const STATE_FILE = join(homedir(), '.config', 'mesquite-bridge', 'state.json');

function remembered(): string | null {
  try {
    return (JSON.parse(readFileSync(STATE_FILE, 'utf8')) as { serialPath?: string }).serialPath ?? null;
  } catch {
    return null;
  }
}

function remember(path: string): void {
  try {
    mkdirSync(dirname(STATE_FILE), { recursive: true });
    writeFileSync(STATE_FILE, JSON.stringify({ serialPath: path }, null, 2) + '\n');
  } catch {
    // remembering the port is a convenience; failing to is not an error
  }
}

async function makeSource(kind: string, config: Config): Promise<{ source: Source; label: string }> {
  if (kind === 'simulate') {
    const durationS = values.duration === undefined ? undefined : number('duration', values.duration);
    return {
      source: new SimulatorSource(config.simulator, { heartbeatMs: config.sources.heartbeatMs, realtime: true, durationS }),
      label: 'simulate',
    };
  }
  if (kind === 'replay') {
    const dir = values.session ?? positionals[1];
    if (!dir) throw new Error('replay needs a session folder');
    return { source: new ReplaySource(dir, { speed: speed(values.speed) }), label: 'replay' };
  }
  if (kind === 'serial') {
    const backend = await nodeSerialBackend();
    const info = await choosePort(backend, values.port ?? config.serial.path, remembered());
    remember(info.path);
    return {
      source: new SerialSource({
        backend,
        path: info.path,
        info,
        baudRate: config.serial.baudRate,
        reconnectMs: config.serial.reconnectMs,
        heartbeatMs: config.sources.heartbeatMs,
        maxChunkBytes: config.serial.maxChunkBytes,
        onEvent: (e) => {
          if (e.type === 'open') log(`serial: ${e.path} open`);
          else if (e.type === 'close') log(`serial: ${e.path} closed; reconnecting (nothing is sent on reconnect)`);
          else if (e.type === 'error') log(`serial: ${e.message}`);
        },
      }),
      label: 'serial',
    };
  }
  throw new Error(`unknown source "${kind}": use serial, simulate or replay`);
}

function meta(config: Config, hash: string, source: Source): SessionMeta {
  return {
    bridgeVersion: BRIDGE_VERSION,
    configHash: hash,
    config,
    source: source.describe(),
    startedAt: new Date().toISOString(),
    platform: `${process.platform} ${process.arch}`,
    node: process.version,
  };
}

function summary(p: Pipeline): Record<string, unknown> {
  return {
    chunks: p.chunks,
    bytes: p.bytes,
    published: p.published,
    publishedSha256: p.digest(),
    parser: p.parser.counters,
    degenerateQuaternions: p.mapper.degenerate,
    health: p.health(),
  };
}

function statusLine(p: Pipeline, ws?: WsServer): string {
  const h = p.health();
  if (!h) return 'waiting for the first bytes…';
  const n = { fresh: 0, held: 0, stale: 0, lost: 0 };
  let pps = 0;
  for (const pod of h.pods) {
    n[pod.status]++;
    pps += pod.packetsPerS;
  }
  const c = p.parser.counters;
  const dropped = c.falseSyncs + c.junkBytes + c.shedBytes + c.jsonParseErrors + c.jsonOverflows + c.jsonStalls;
  const clients = ws ? ` | ws clients ${ws.clients.frames + ws.clients.raw + ws.clients.control}` : '';
  return (
    `pods ${h.pods.length}: ${n.fresh} fresh, ${n.held} held, ${n.stale} stale, ${n.lost} lost | ` +
    `${pps.toFixed(0)} packets/s | ${c.bytesIn} bytes | dropped ${dropped}${clients}`
  );
}

/** serve and record: a source, a recorder, and (for serve) the network outputs. */
async function serve(withOutputs: boolean): Promise<number> {
  const { config, hash } = loadConfig({ file: values.config, sets: values.set });
  const { source, label } = await makeSource(values.source ?? 'serial', config);

  let recorder: Recorder | undefined;
  if (!values['no-record']) {
    const dir = resolve(values.out ?? join(config.log.dir, sessionName(Date.now(), label)));
    recorder = new Recorder(dir, meta(config, hash, source), { fsyncMs: config.log.fsyncMs });
    log(`recording to ${dir}`);
  }

  const sinks: Sink[] = [];
  let ws: WsServer | undefined;
  let control: OscControlListener | undefined;
  // The pipeline is created after the sinks; control messages and their replies go through it.
  const holder: { pipeline?: Pipeline } = {};
  const notReady = { command: '', ok: false, message: 'the bridge is starting' };
  if (withOutputs) {
    sinks.push(new OscSender(config.osc.targets));
    ws = new WsServer(config.ws, async (req) => {
      const r = holder.pipeline ? await holder.pipeline.submit(req.addr, req.args, 'ws') : { ...notReady, command: req.addr };
      return { reply: r.command, ok: r.ok, message: r.message };
    });
    const wsPort = await ws.start();
    sinks.push(ws);
    control = new OscControlListener((m) => {
      const p = holder.pipeline;
      if (!p) return;
      void p.submit(m.addr, m.args, 'osc').then((r) => {
        log(`control: ${r.command} → ${r.ok ? 'ok' : 'error'}: ${r.message}`);
        p.reply(r.command, r.ok, r.message);
      });
    });
    const controlPort = await control.listen(config.osc.controlPort, config.osc.controlHost);
    log(`OSC out → ${config.osc.targets.map((t) => `${t.host}:${t.port}`).join(', ')}`);
    log(`OSC control ← ${config.osc.controlHost}:${controlPort}`);
    log(`WebSocket ws://${config.ws.host}:${wsPort}/frames  /raw  /control`);
  }

  const pipeline = new Pipeline({ config, source, recorder, sinks });
  holder.pipeline = pipeline;
  log(`source: ${source.describe()}`);
  await pipeline.start();

  const ticker = setInterval(() => log(statusLine(pipeline, ws)), 2000);
  let stopping = false;
  const stop = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    clearInterval(ticker);
    await source.stop();
    await control?.close();
    for (const s of sinks) await s.close?.();
    recorder?.close(summary(pipeline));
    log(statusLine(pipeline));
    log(`published ${pipeline.published} messages; sha256 ${pipeline.digest()}`);
  };
  process.once('SIGINT', () => void stop().then(() => process.exit(0)));
  process.once('SIGTERM', () => void stop().then(() => process.exit(0)));
  await source.done;
  await stop();
  return 0;
}

/** Replays a session through the pipeline. With --verify, compares what it publishes with the live run. */
async function replay(): Promise<number> {
  const dir = positionals[1] ?? values.session;
  if (!dir) throw new Error('replay needs a session folder: replay <dir>');
  const recorded = readMeta(dir);
  // A replay uses the configuration the session was recorded with, unless told otherwise.
  const { config, hash } =
    values.config || values.set?.length ? loadConfig({ file: values.config, sets: values.set }) : { config: recorded.config, hash: recorded.configHash };
  const source = new ReplaySource(dir, { speed: values.speed === undefined ? 'max' : speed(values.speed) });
  const sinks: Sink[] = [];
  let ws: WsServer | undefined;
  if (values.publish) {
    sinks.push(new OscSender(config.osc.targets));
    ws = new WsServer(config.ws);
    await ws.start();
    sinks.push(ws);
  }
  const pipeline = new Pipeline({ config, source, sinks });
  await pipeline.start();
  await source.done;
  for (const s of sinks) await s.close?.();
  log(statusLine(pipeline));
  const digest = pipeline.digest();
  process.stdout.write(`chunks ${pipeline.chunks}, bytes ${pipeline.bytes}, published ${pipeline.published}\nsha256 ${digest}\n`);
  if (!values.verify) return 0;
  if (hash !== recorded.configHash) {
    process.stdout.write('VERIFY: the configuration differs from the recorded one, so the output is expected to differ\n');
    return 2;
  }
  const live = readSummary(dir);
  if (!live || typeof live.publishedSha256 !== 'string') {
    process.stdout.write('VERIFY: this session has no summary.json (it did not end cleanly), so there is nothing to compare with\n');
    return 2;
  }
  const same = live.publishedSha256 === digest && live.published === pipeline.published;
  process.stdout.write(
    same
      ? `VERIFY OK: the replay published exactly what the live run published (${pipeline.published} messages)\n`
      : `VERIFY FAILED: live ${String(live.published)} messages sha256 ${live.publishedSha256}\n`,
  );
  return same ? 0 : 1;
}

/** Writes a simulated session to disk as fast as the machine allows. */
async function simulate(): Promise<number> {
  const { config, hash } = loadConfig({ file: values.config, sets: values.set });
  const durationS = number('duration', values.duration, 10);
  const source = new SimulatorSource(config.simulator, { heartbeatMs: config.sources.heartbeatMs, realtime: false, durationS });
  const dir = resolve(values.out ?? join(config.log.dir, sessionName(Date.now(), 'simulate')));
  const recorder = new Recorder(dir, meta(config, hash, source), { fsyncMs: config.log.fsyncMs });
  const pipeline = new Pipeline({ config, source, recorder });
  await pipeline.start();
  await source.done;
  recorder.close(summary(pipeline));
  log(statusLine(pipeline));
  process.stdout.write(`${dir}\nchunks ${pipeline.chunks}, bytes ${pipeline.bytes}, published ${pipeline.published}\nsha256 ${pipeline.digest()}\n`);
  return 0;
}

async function listPorts(): Promise<number> {
  const backend = await nodeSerialBackend();
  const ports = await backend.list();
  if (ports.length === 0) {
    process.stdout.write('no serial ports found\n');
    return 0;
  }
  const last = remembered();
  for (const p of ports) {
    const notes = [isLikelyHub(p) ? 'looks like a hub' : '', p.path === last ? 'remembered' : ''].filter(Boolean).join(', ');
    const usb = p.vendorId ? ` usb ${p.vendorId}:${p.productId ?? '?'}` : '';
    process.stdout.write(`${p.path}${p.manufacturer ? `  ${p.manufacturer}` : ''}${usb}${notes ? `  (${notes})` : ''}\n`);
  }
  return 0;
}

async function check(): Promise<number> {
  const { config } = loadConfig({ file: values.config, sets: values.set });
  const seconds = number('seconds', values.seconds, 5);
  const wantPods = number('pods', values.pods, 1);
  const client = new CheckClient();
  const target = config.osc.targets[0];
  await client.listenOsc(target.port, target.host);
  await client.connectWs(`ws://${config.ws.host}:${config.ws.port}/frames`);
  log(`listening for ${seconds} s on OSC ${target.host}:${target.port} and ws://${config.ws.host}:${config.ws.port}/frames …`);
  await new Promise((r) => setTimeout(r, seconds * 1000));
  await client.close();
  process.stdout.write(client.report() + '\n');
  const problems = client.osc.problems.length + client.ws.problems.length;
  const ok = problems === 0 && client.osc.complete().length >= wantPods && client.ws.complete().length >= wantPods;
  process.stdout.write(
    ok
      ? `CHECK OK: quat, raw and state arrived for ${client.osc.complete().length} pods over OSC and ${client.ws.complete().length} over WebSocket\n`
      : `CHECK FAILED: ${problems} problems; complete pods: OSC ${client.osc.complete().length}, WebSocket ${client.ws.complete().length}, wanted ${wantPods}\n`,
  );
  return ok ? 0 : 1;
}

async function main(): Promise<number> {
  const cmd = positionals[0];
  if (values.help || !cmd || cmd === 'help') {
    process.stdout.write(HELP);
    return 0;
  }
  switch (cmd) {
    case 'serve':
      return serve(true);
    case 'record':
      return serve(false);
    case 'replay':
      return replay();
    case 'simulate':
      return simulate();
    case 'list-ports':
      return listPorts();
    case 'check':
      return check();
    case 'bench':
    case 'report':
      process.stdout.write(`"${cmd}" arrives in M6 (brief §3.8). See docs/NEXT_SESSION.md.\n`);
      return 2;
    default:
      process.stdout.write(`unknown command "${cmd}"\n\n${HELP}`);
      return 2;
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    log(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  },
);
