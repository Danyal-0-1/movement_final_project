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
 *   the arrival clock moves on. The comparison is one-sided (D-25): a packet delivered late, by a host or USB stall,
 *   makes `ms` lag the arrival clock, and that is not a jump; `ms` running ahead of the arrival clock is one.
 * - It is measured from the anchor's arrival basis (`follow`), not from its arrival: an anchor that was itself
 *   delivered late would otherwise make every later packet that arrives on time look ahead.
 */
import type { RestartConfig } from '../core/config.js';
import { DEG, angleOf, tryNormalize } from '../core/quat.js';
import type { Quat } from '../core/types.js';

/** `ms` is 16 bits: it wraps every 65.536 s (brief §2.2). */
const MS_WRAP = 65536;

/** A packet's counters and its arrival time. */
export interface Stamp {
  count: number;
  ms: number;
  tNs: bigint;
}

/**
 * The first packet that carried the current sensor sample: its `ms`, and its arrival basis `tNs`, the arrival time it
 * would have had if it had not been delivered late (`follow`). For a packet that arrived on time, its arrival.
 */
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

/**
 * The numbers of 65536 ms wraps k for which dev(k) = dMsRaw + 65536·k − Δt lies in the one-sided window
 * −(tol + maxDelayMs) ≤ dev ≤ tol (see `unwrapMs`): every integer from `lo` to `hi`, none when lo > hi.
 */
function wraps(dMsRaw: number, dtMs: number, cfg: RestartConfig): { lo: number; hi: number } {
  const tol = cfg.msTolMs + cfg.msTolFraction * dtMs;
  return {
    lo: Math.ceil((dtMs - tol - cfg.maxDelayMs - dMsRaw) / MS_WRAP),
    hi: Math.floor((dtMs + tol - dMsRaw) / MS_WRAP),
  };
}

/**
 * How far a pod's `ms` moved from a reference packet, unwrapped so that it agrees with the arrival clock; null when
 * no number of wraps makes it agree (docs/STEP2_INTERFACES.md §2, D-25). S4 and the sample clock share this rule.
 *
 * With Δt the arrival interval since the reference's arrival basis and dev = Δms − Δt (all in ms), agreement is the
 * one-sided window
 *
 *     −(tol + maxDelayMs) ≤ dev ≤ tol,   tol = msTolMs + msTolFraction · Δt
 *
 * because a late delivery can only make `ms` lag the arrival clock. Of the wraps that fit, the one that puts dev
 * nearest 0 is taken. Several fit only once the window, 2·tol + maxDelayMs wide, is wider than a wrap (with the
 * defaults, Δt above about 4.4 hours): then every `ms` fits, so S4 sees no mismatch, and the Δms returned is a guess.
 *
 * @param dMsRaw (ms − ms_ref) mod 65536, in 0..65535
 * @param dtMs Δt, the arrival time since the reference's arrival basis, ms
 * @returns Δms, which may be 0 (the same sample) or negative (an older one)
 */
export function unwrapMs(dMsRaw: number, dtMs: number, cfg: RestartConfig): number | null {
  const { lo, hi } = wraps(dMsRaw, dtMs, cfg);
  if (lo > hi) return null;
  const k = Math.min(hi, Math.max(lo, Math.round((dtMs - dMsRaw) / MS_WRAP)));
  return dMsRaw + MS_WRAP * k;
}

/**
 * The anchor that packet `cur` becomes when it carries on from `anchor` (D-25): its `ms`, with the arrival basis
 *
 *     basis = min(tArrival, basis_anchor + Δms + msTolFraction·|Δms|)
 *
 * the earlier of its arrival and the latest on-time arrival the pod clock allows (Δms on the pod clock, plus the clock
 * error the check allows). A packet delivered late, in a burst after a host or USB stall, so keeps the anchor's
 * on-time basis, and its delay does not make the next packets that arrive on time look ahead of the arrival clock.
 * Corrupt `ms` bits that make it lag are carried the same way, so the next packet agrees again.
 *
 * A packet on time resets the basis to its arrival. The allowance lets the basis keep up with a pod clock that runs
 * slow by up to msTolFraction, the clock error the check assumes (assumption, D-25). A clock slower still would leave
 * the basis behind by the difference, and streaming for (msTolMs + maxDelayMs) / (its error − msTolFraction) would
 * end in a false jump: about 37 minutes at 0.3 %.
 *
 * When `ms` does not tell how far the clock moved (no wrap count fits: a jump; several fit: hours of silence), the
 * packet starts afresh at its own arrival.
 */
export function follow(anchor: Anchor, cur: Anchor, cfg: RestartConfig): Anchor {
  const raw = (cur.ms - anchor.ms) & 0xffff;
  const { lo, hi } = wraps(raw, Number(cur.tNs - anchor.tNs) / 1e6, cfg);
  if (lo !== hi) return { ms: cur.ms, tNs: cur.tNs };
  const dMs = raw + MS_WRAP * lo;
  const latest = anchor.tNs + BigInt(Math.round((dMs + cfg.msTolFraction * Math.abs(dMs)) * 1e6));
  return { ms: cur.ms, tNs: latest < cur.tNs ? latest : cur.tNs };
}

export function evidence(prev: Stamp, anchor: Anchor, cur: Stamp, cfg: RestartConfig): Evidence {
  const dtMs = Number(cur.tNs - prev.tNs) / 1e6;
  const d = (cur.count - prev.count) & 0xffff;
  const limit = (dtMs / 1000) * cfg.nominalTxHz * (1 + cfg.countTolFraction) + cfg.countTolPackets;
  // Past 65536 expected packets (about 27 minutes of silence) the counter says nothing.
  const countJump = limit < 65536 && d > limit;

  const held = cur.ms === prev.ms && dtMs < 30_000;

  // Past a window as wide as a wrap (hours of silence) every `ms` fits, so the clock says nothing either.
  const msMismatch = !held && unwrapMs((cur.ms - anchor.ms) & 0xffff, Number(cur.tNs - anchor.tNs) / 1e6, cfg) === null;

  return { countJump, msMismatch, held, gap: countJump ? 0 : Math.max(0, d - 1) };
}

export function isJump(e: Evidence): boolean {
  return e.countJump || e.msMismatch;
}

/**
 * After a restart a pod's orientation jumps to identity (brief §2.8). A quaternion that cannot be normalised (norm
 * below 1e−6, or not finite) is near nothing: an all-zero packet with jumped counters is a suspect, not a restart (D-25).
 */
export function isNearIdentity(q: Quat, deg: number): boolean {
  const unit = tryNormalize(q, 1e-6);
  return unit !== null && angleOf(unit) <= deg * DEG;
}
