/**
 * S7: commands to the hub (brief §2.3, rule 0.3).
 *
 * Exactly two commands exist: ping, and reboot all pods. Step 2 still sends ping only.
 *
 * Ping is sent only to a hub CONFIRMED to take framed commands (step 2 brief §1 "Working rules"; D-30): an older
 * hub can take incoming bytes as a reset, so a legacy or unknown hub is read-only. `framed()` answers that question;
 * the pipeline builds it from what the hub has sent (docs/STEP2_INTERFACES.md §6).
 *
 * REBOOT IS NOT IMPLEMENTED HERE ON PURPOSE. A reboot erases every pod's learned sensor calibration and its
 * heading. It may be sent only on an explicit human action, with a confirmation step; never automatically, never
 * on connect, never in a test against real hardware.
 * TODO(M5, brief §3.10): the guarded "reboot pods" button of [mesquite.connect]. Until then nothing in the bridge
 * can produce a reboot frame on the wire: `rebootAllPods` throws, and test/control/safety.test.ts checks that no
 * other module refers to the reboot command.
 */
import { NotImplementedError, type Source } from '../core/types.js';
import { CMD_PING } from '../protocol/constants.js';
import { encodeCommand } from '../protocol/encode.js';

export class HubCommands {
  pings = 0;

  /** `framed`: true only while the attached hub is confirmed to take framed commands. */
  constructor(
    private readonly source: Source,
    private readonly framed: () => boolean,
  ) {}

  /** Sends a ping frame, when the hub is confirmed to take it. Only a serial source can carry it. */
  async ping(): Promise<{ sent: boolean; message: string }> {
    if (!this.source.write) {
      return { sent: false, message: `no hub on this source (${this.source.describe()}); nothing was sent` };
    }
    if (!this.framed()) {
      return { sent: false, message: 'hub not confirmed to take framed commands (legacy or unknown); nothing was sent' };
    }
    await this.source.write(encodeCommand(CMD_PING));
    this.pings++;
    return { sent: true, message: 'ping sent' };
  }

  /** Not implemented before M5. See the note at the top of this file. */
  async rebootAllPods(): Promise<never> {
    throw new NotImplementedError('reboot all pods (human action only, with a confirmation)', 'M5, brief §0.3 and §3.10');
  }
}
