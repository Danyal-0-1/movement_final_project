/**
 * S7: control commands (brief §3.3). The same commands arrive over OSC (port 9001) and over the WebSocket
 * /control path. The complete list is in docs/PROTOCOL.md.
 *
 * Session 1 implements ping only. Every other command of the brief is recognised and answered with
 * "not implemented yet", so that a client written now gets a clear reply.
 * TODO(M3, brief §3.3–3.6): channel/create, channel/<name>/filter, pod/<name>/zero, register.
 */
import { HubCommands } from './hub_commands.js';

export interface ControlResult {
  command: string;
  ok: boolean;
  message: string;
}

const LATER: { pattern: RegExp; milestone: string }[] = [
  { pattern: /^\/mesquite\/channel\/create$/, milestone: 'M3' },
  { pattern: /^\/mesquite\/channel\/[^/]+\/(filter|gain|axis-lock|swing-only|invert|clamp|offset|value|zero|delete)$/, milestone: 'M3' },
  { pattern: /^\/mesquite\/pod\/[^/]+\/zero$/, milestone: 'M3' },
  { pattern: /^\/mesquite\/zero$/, milestone: 'M3' },
  { pattern: /^\/mesquite\/register$/, milestone: 'M3' },
  { pattern: /^\/mesquite\/hub\/reboot$/, milestone: 'M5 (human action only, with a confirmation)' },
];

export class Control {
  constructor(private readonly hub: HubCommands) {}

  async handle(addr: string, _args: (number | string | boolean | null)[]): Promise<ControlResult> {
    try {
      if (addr === '/mesquite/hub/ping') {
        const r = await this.hub.ping();
        return { command: addr, ok: r.sent, message: r.message };
      }
      for (const l of LATER) {
        if (l.pattern.test(addr)) return { command: addr, ok: false, message: `not implemented yet: ${l.milestone}` };
      }
      return { command: addr, ok: false, message: 'unknown command' };
    } catch (e) {
      return { command: addr, ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  }
}
