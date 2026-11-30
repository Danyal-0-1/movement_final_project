/**
 * S7: the control handler (brief §3.3; step 2 brief §2 "S7 OSC and WebSocket controls").
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §6). The constructor and the signatures of `apply` and `ping` are fixed; the
 * bodies arrive in M3.
 *
 * OSC (port 9001) and the WebSocket /control path both reach Pipeline.submit, which parses the message
 * (src/control/parse.ts). hub.ping is answered at once through `ping`. Every other command waits in the pipeline's
 * queue and is applied here, synchronously, at the start of the next chunk: `apply` is the only path that changes
 * channel or calibration state, and a command that fails changes nothing.
 */
import type { ChannelBank } from '../channels/channel.js';
import type { Config } from '../core/config.js';
import type { ControlOrigin, ControlReply, Health, QueuedCommand } from '../core/types.js';
import type { Calibration } from '../orient/calibration.js';
import type { HubCommands } from './hub_commands.js';

/** The address a command answers to, for replies (e.g. "/mesquite/channel/cube/gain"). */
export function commandAddress(cmd: QueuedCommand | { op: 'hub.ping' }): string {
  switch (cmd.op) {
    case 'hub.ping':
      return '/mesquite/hub/ping';
    case 'channel.create':
      return '/mesquite/channel/create';
    case 'channel.list':
      return '/mesquite/channel/list';
    case 'pod.zero':
      return `/mesquite/pod/${cmd.pod}/zero`;
    case 'zero.all':
      return '/mesquite/zero';
    case 'register.box':
    case 'register.clear':
      return '/mesquite/register';
    default:
      return `/mesquite/channel/${cmd.name}/${cmd.op.slice('channel.'.length)}`;
  }
}

export class Control {
  constructor(
    protected readonly hub: HubCommands | null,
    protected readonly calibration: Calibration,
    protected readonly channels: ChannelBank,
    protected readonly cfg: Config,
  ) {}

  /**
   * Applies one queued command at a chunk boundary: `nowNs` is that chunk's arrival time and `health` the pod state
   * at that time (for info and list). Synchronous and atomic. The pipeline replaces `command` in the reply with the
   * address as it was received.
   */
  apply(cmd: QueuedCommand, _origin: ControlOrigin, _nowNs: bigint, _health: Health): ControlReply {
    return { command: commandAddress(cmd), ok: false, message: 'not implemented yet: M3' };
  }

  /** hub.ping, answered at once. Only a person acting now ('osc' or 'ws') may ping; a script or a replay never does. */
  async ping(origin: ControlOrigin): Promise<ControlReply> {
    const command = '/mesquite/hub/ping';
    if (origin !== 'osc' && origin !== 'ws') {
      return { command, ok: false, message: 'hub commands are human actions; a script or a replay cannot send them' };
    }
    if (!this.hub) return { command, ok: false, message: 'no hub on this source; nothing was sent' };
    try {
      const r = await this.hub.ping();
      return { command, ok: r.sent, message: r.message };
    } catch (e) {
      return { command, ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  }
}
