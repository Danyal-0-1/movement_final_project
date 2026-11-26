/**
 * S4: evidence that a pod restarted (brief §3.1).
 *
 * A pod has two counters of its own. `count` goes up by one per transmitted packet, about 32 times a second.
 * `ms` is the pod's millisecond clock at the moment a sensor sample was decoded. Both wrap at 65536, and a restart
 * starts both again from zero.
 *
 * The computer's arrival clock tells how far each counter should have moved. A counter that is somewhere else,
 * beyond what its wrap explains, has jumped: the pod restarted (or the packet is corrupt).
 *
 * - `count` is compared with the previous packet. Moving less than expected is not a jump (the pod just sent
 *   less). Moving more than 32 Hz allows is one, and that is what "backwards" looks like modulo 65536.
 * - `ms` is compared between first appearances of sensor samples, because a held frame repeats an old `ms` while
 *   the arrival clock moves on.
 */
import type { RestartConfig } from '../core/config.js';
import { DEG, angleOf } from '../core/quat.js';
import type { Quat } from '../core/types.js';

/** A packet's counters and its arrival time. */
export interface Stamp {
  count: number;
  ms: number;
  tNs: bigint;
}

/** The first packet that carried the current sensor sample. */
export interface Anchor {
  ms: number;
  tNs: bigint;
}

export interface Evidence {
  /** `count` is further on than the packet rate allows. */
  countJump: boolean;
  /** `ms` disagrees with the arrival clock. */
  msMismatch: boolean;
  /** Same `ms` as the previous packet: the same sensor sample. */
  held: boolean;
  /** Packets missing between the previous packet and this one. Meaningful when there is no jump. */
  gap: number;
}

export function evidence(prev: Stamp, anchor: Anchor, cur: Stamp, cfg: RestartConfig): Evidence {
  const dtMs = Number(cur.tNs - prev.tNs) / 1e6;
  const d = (cur.count - prev.count) & 0xffff;
  const limit = (dtMs / 1000) * cfg.nominalTxHz * (1 + cfg.countTolFraction) + cfg.countTolPackets;
  // Past 65536 expected packets (about 27 minutes of silence) the counter says nothing.
  const countJump = limit < 65536 && d > limit;

  const held = cur.ms === prev.ms && dtMs < 30_000;

  let msMismatch = false;
  if (!held) {
    const dtAnchorMs = Number(cur.tNs - anchor.tNs) / 1e6;
    const tol = cfg.msTolMs + cfg.msTolFraction * dtAnchorMs;
    if (tol < 32768) {
      const dMs = (cur.ms - anchor.ms) & 0xffff;
      let dev = (dMs - dtAnchorMs) % 65536;
      if (dev < -32768) dev += 65536;
      else if (dev >= 32768) dev -= 65536;
      msMismatch = Math.abs(dev) > tol;
    }
  }

  return { countJump, msMismatch, held, gap: countJump ? 0 : Math.max(0, d - 1) };
}

export function isJump(e: Evidence): boolean {
  return e.countJump || e.msMismatch;
}

/** After a restart a pod's orientation jumps to identity (brief §2.8). */
export function isNearIdentity(q: Quat, deg: number): boolean {
  return angleOf(q) <= deg * DEG;
}
