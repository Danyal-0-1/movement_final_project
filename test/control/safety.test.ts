import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HubCommands } from '../../src/control/hub_commands.js';
import { loadConfig } from '../../src/core/config.js';
import type { Chunk, Source } from '../../src/core/types.js';
import { ROOT } from '../../src/core/version.js';
import { Pipeline } from '../../src/pipeline.js';
import { bytesToHex } from '../../src/protocol/encode.js';
import { ascii, chunk, golden } from '../helpers.js';

class FakeHub implements Source {
  written: Uint8Array[] = [];
  done = Promise.resolve();
  async start(_onChunk: (c: Chunk) => void): Promise<void> {}
  async stop(): Promise<void> {}
  async write(bytes: Uint8Array): Promise<void> {
    this.written.push(bytes);
  }
  describe(): string {
    return 'fake hub';
  }
}

class NoHub implements Source {
  done = Promise.resolve();
  async start(_onChunk: (c: Chunk) => void): Promise<void> {}
  async stop(): Promise<void> {}
  describe(): string {
    return 'simulator';
  }
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}

const config = loadConfig().config;

/** A pipeline on a fake hub that has just sent one binary pod frame: a hub confirmed to take framed commands. */
function confirmed(): { hub: FakeHub; pipeline: Pipeline } {
  const hub = new FakeHub();
  const pipeline = new Pipeline({ config, source: hub });
  pipeline.handleChunk(chunk(golden().pod_lefthand, 10));
  return { hub, pipeline };
}

describe('hub commands (rule 0.3)', () => {
  it('ping writes exactly AA 55 FC 02 00 02 to a hub confirmed to take framed commands', async () => {
    const { hub, pipeline } = confirmed();
    expect(pipeline.hubFramed()).toBe(true);
    expect(await pipeline.submit('/mesquite/hub/ping', [], 'ws')).toEqual({ command: '/mesquite/hub/ping', ok: true, message: 'ping sent' });
    expect(hub.written.map(bytesToHex)).toEqual(['AA 55 FC 02 00 02']);
  });

  it('ping on a source without a hub sends nothing and says so', async () => {
    const r = await new Pipeline({ config, source: new NoHub() }).submit('/mesquite/hub/ping', [], 'osc');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/nothing was sent/);
  });

  it('a hub that has sent nothing yet, or legacy JSON pod lines, is read-only', async () => {
    const silent = new FakeHub();
    const p1 = new Pipeline({ config, source: silent });
    expect(p1.hubFramed()).toBe(false);
    expect((await p1.submit('/mesquite/hub/ping', [], 'ws')).message).toMatch(/not confirmed/);
    expect(silent.written).toEqual([]);

    const legacy = new FakeHub();
    const p2 = new Pipeline({ config, source: legacy });
    p2.handleChunk(chunk(ascii('{"bone":"LeftHand","x":0,"y":0,"z":0,"w":1}\n'), 10));
    expect(p2.hubFramed()).toBe(false);
    expect((await p2.submit('/mesquite/hub/ping', [], 'ws')).ok).toBe(false);
    expect(legacy.written).toEqual([]);

    const direct = new FakeHub();
    expect((await new HubCommands(direct, () => false).ping()).sent).toBe(false);
    expect(direct.written).toEqual([]);
  });

  it('a script or a replay can never ping', async () => {
    const { hub, pipeline } = confirmed();
    for (const origin of ['script', 'replay'] as const) {
      const r = await pipeline.control.ping(origin);
      expect(r.ok).toBe(false);
      expect(r.message).toMatch(/human actions/);
    }
    expect(hub.written).toEqual([]);
    expect(() => loadConfig({ overrides: { control: { script: [{ atS: 0, msg: ['/mesquite/hub/ping'] }] } } })).toThrow(/human actions/);
  });

  it('reboot is not implemented: nothing reaches the wire, by any route', async () => {
    const { hub, pipeline } = confirmed();
    await expect(pipeline.hub.rebootAllPods()).rejects.toThrow(/human action only/);
    for (const addr of ['/mesquite/hub/reboot', '/mesquite/hub/reboot/confirm', '/mesquite/reboot', '/mesquite/hub/cmd']) {
      const r = await pipeline.submit(addr, [1, 'yes'], 'ws');
      expect(r.ok).toBe(false);
    }
    expect((await pipeline.submit('/mesquite/hub/reboot', [], 'osc')).message).toBe('not implemented yet: M5 (human action only, with a confirmation)');
    expect(hub.written).toEqual([]);
  });

  it('no module but the protocol definition and the hub-command stub mentions the reboot command', () => {
    const allowed = ['src/protocol/constants.ts', 'src/protocol/encode.ts', 'src/control/hub_commands.ts'].map((p) => join(ROOT, p));
    const offenders = sourceFiles(join(ROOT, 'src')).filter(
      (p) => !allowed.includes(p) && /CMD_REBOOT_ALL|rebootAllPods/.test(readFileSync(p, 'utf8')),
    );
    expect(offenders).toEqual([]);
    // and the stub itself never encodes it
    expect(readFileSync(join(ROOT, 'src/control/hub_commands.ts'), 'utf8')).not.toMatch(/CMD_REBOOT_ALL/);
  });

  it('only the hub-command module ever writes to the source', () => {
    const writers = sourceFiles(join(ROOT, 'src')).filter((p) => /source\.write\(|\.write\?\.\(/.test(readFileSync(p, 'utf8')));
    expect(writers).toEqual([join(ROOT, 'src/control/hub_commands.ts')]);
  });
});
