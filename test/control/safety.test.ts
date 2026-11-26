import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Control } from '../../src/control/commands.js';
import { HubCommands } from '../../src/control/hub_commands.js';
import type { Chunk, Source } from '../../src/core/types.js';
import { ROOT } from '../../src/core/version.js';
import { bytesToHex } from '../../src/protocol/encode.js';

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

describe('hub commands (rule 0.3)', () => {
  it('ping writes exactly AA 55 FC 02 00 02', async () => {
    const hub = new FakeHub();
    const control = new Control(new HubCommands(hub));
    expect(await control.handle('/mesquite/hub/ping', [])).toEqual({ command: '/mesquite/hub/ping', ok: true, message: 'ping sent' });
    expect(hub.written.map(bytesToHex)).toEqual(['AA 55 FC 02 00 02']);
  });

  it('ping on a source without a hub sends nothing and says so', async () => {
    const r = await new Control(new HubCommands(new NoHub())).handle('/mesquite/hub/ping', []);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/nothing was sent/);
  });

  it('reboot is not implemented in session 1: nothing reaches the wire, by any route', async () => {
    const hub = new FakeHub();
    const commands = new HubCommands(hub);
    await expect(commands.rebootAllPods()).rejects.toThrow(/human action only/);
    const control = new Control(commands);
    for (const addr of ['/mesquite/hub/reboot', '/mesquite/hub/reboot/confirm', '/mesquite/reboot', '/mesquite/hub/cmd']) {
      const r = await control.handle(addr, [1, 'yes']);
      expect(r.ok).toBe(false);
    }
    expect(hub.written).toEqual([]);
  });

  it('commands of later milestones are recognised and refused clearly; unknown ones are unknown', async () => {
    const hub = new FakeHub();
    const control = new Control(new HubCommands(hub));
    for (const addr of [
      '/mesquite/channel/create',
      '/mesquite/channel/cube/filter',
      '/mesquite/channel/cube/gain',
      '/mesquite/pod/LeftHand/zero',
      '/mesquite/register',
    ]) {
      const r = await control.handle(addr, []);
      expect(r).toMatchObject({ ok: false });
      expect(r.message).toMatch(/not implemented yet: M3/);
    }
    expect((await control.handle('/something/else', [])).message).toBe('unknown command');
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
