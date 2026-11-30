/**
 * S7: from a control message to a typed command (brief §3.3; step 2 brief §2 "S7 OSC and WebSocket controls").
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §6). The exported names and signatures below are fixed; the body arrives in M3.
 *
 * OSC (port 9001) and the WebSocket /control path both deliver an address and a list of arguments. This module turns
 * that into a `Command`, or into an error that says what is wrong. It checks the shape only: names, pod names, enum
 * values, finite numbers, non-zero axes and allowed ranges. Whether the channel exists or the pod is fresh is for the
 * handler. It is pure: no state, no clock, no I/O. It never produces a hub command other than ping.
 */
import type { Config } from '../core/config.js';
import { type ControlArg, NotImplementedError, type ParsedCommand } from '../core/types.js';

export type { ControlArg };

/** Every address this bridge understands, with its arguments, for docs/PROTOCOL.md and for `help` replies. */
export interface CommandDoc {
  /** e.g. "/mesquite/channel/<name>/gain" */
  address: string;
  /** e.g. "g" */
  args: string;
  meaning: string;
}

export const COMMAND_DOCS: readonly CommandDoc[] = [];

/** A valid channel name: ^[A-Za-z_][A-Za-z0-9_.-]*$, 1..limits.nameMaxLength characters, case-sensitive (§6). */
export function isChannelName(_name: string, _limits: Config['control']['limits']): boolean {
  throw new NotImplementedError('control parsing', 'M3, brief §3.3');
}

/** `cfg`: the limits of config `control.limits`, and the defaults a command may leave out (filters, output.fixed, channels.value). */
export function parseCommand(_addr: string, _args: readonly ControlArg[], _cfg: Config): ParsedCommand {
  throw new NotImplementedError('control parsing', 'M3, brief §3.3');
}
