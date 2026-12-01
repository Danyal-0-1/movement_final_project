/**
 * S4: per-pod state (brief §3.1). For every pod packet it answers:
 *
 *   held?     the same sensor sample as the packet before (same `ms`)
 *   gap       how many packets the radio lost just before this one (from `count`)
 *   restart?  the pod's counters jumped, and its orientation snapped to near identity
 *   suspect?  the counters jumped but the orientation did not snap: the packet is held back, not a measurement,
 *             and the next packet decides between a restart and a corrupt packet (D-11, D-25)
 *   status    fresh / held / stale / lost
 *
 * `ms` is checked against the anchor: the first packet that carried the current sample, at its arrival basis (D-25).
 * A packet that carries on from an anchor becomes the next one through `follow`; a packet whose counters jumped
 * starts afresh at its own arrival.
 *
 * It reads no clock. "Now" is the arrival time of the newest chunk.
 */
import type { Config } from '../core/config.js';
import type { PodHealth, PodRec, PodSample, PodStatus } from '../core/types.js';
import { POD_NAMES } from '../protocol/constants.js';
import { type Anchor, type Stamp, evidence, follow, isJump, isNearIdentity } from './restart.js';

type StateConfig = Config['state'];

interface Before {
  prev: Stamp;
  anchor: Anchor;
  lastFreshNs: bigint;
}

interface WindowEntry {
  tNs: bigint;
  held: boolean;
  gap: number;
}

export class PodTracker {
  private prev: Stamp | null = null;
  private anchor: Anchor | null = null;
  /** A packet whose counters jumped but whose orientation is not near identity: a restart, or a corrupt packet. */
  private suspect: { stamp: Stamp; before: Before } | null = null;
  private lastFreshNs = 0n;
  private lastPacketNs = 0n;
  private firstNs = 0n;
  private window: WindowEntry[] = [];
  private batt = 0;
  private legacy = false;

  packets = 0;
  held = 0;
  lost = 0;
  restarts = 0;
  glitches = 0;

  private readonly freshNs: bigint;
  private readonly staleNs: bigint;
  private readonly lostNs: bigint;
  private readonly windowNs: bigint;

  constructor(
    readonly id: number,
    private readonly cfg: StateConfig,
  ) {
    this.freshNs = BigInt(Math.round(cfg.freshMs * 1e6));
    this.staleNs = BigInt(Math.round(cfg.staleMs * 1e6));
    this.lostNs = BigInt(Math.round(cfg.lostMs * 1e6));
    this.windowNs = BigInt(Math.round(cfg.rateWindowS * 1e9));
  }

  step(rec: PodRec): PodSample {
    const t = rec.tArrivalNs;
    const cur: Stamp = { count: rec.count, ms: rec.ms, tNs: t };
    const rc = this.cfg.restart;
    let held = false;
    let gap = 0;
    let restart = false;
    let suspect = false;
    // The anchor this packet becomes unless it is held: afresh at its arrival, or following the one it carries on from.
    let next: Anchor = { ms: rec.ms, tNs: t };

    if (rec.legacy) {
      // A legacy JSON pod sends no count and no ms: nothing to detect.
      this.suspect = null;
    } else if (!this.prev || !this.anchor || this.legacy) {
      // The first packet from this pod.
    } else if (this.suspect) {
      const s = this.suspect;
      // The stream carrying on from before the suspect proves it was a glitch, so that is asked first: with the
      // one-sided window a packet may also seem to carry on from a suspect whose `ms` jumped ahead, as a late one.
      const fromBefore = evidence(s.before.prev, s.before.anchor, cur, rc);
      if (!isJump(fromBefore)) {
        // This packet carries on from before the suspect one: that packet was a glitch.
        // It stood where a real packet should have been, so it is not also counted as lost.
        this.glitches++;
        held = fromBefore.held;
        gap = Math.max(0, fromBefore.gap - 1);
        this.anchor = s.before.anchor;
        this.lastFreshNs = s.before.lastFreshNs;
        this.suspect = null;
        next = follow(s.before.anchor, cur, rc);
      } else {
        const fromSuspect = evidence(s.stamp, s.stamp, cur, rc);
        if (!isJump(fromSuspect)) {
          // This packet carries on from the suspect one: the pod really did restart, at the suspect.
          restart = true;
          held = fromSuspect.held;
          gap = fromSuspect.gap;
          this.suspect = null;
          next = follow(s.stamp, cur, rc);
        } else if (isNearIdentity(rec.q, rc.identityDeg)) {
          restart = true;
          this.suspect = null;
        } else {
          this.suspect = { stamp: cur, before: s.before };
          suspect = true;
        }
      }
    } else {
      const e = evidence(this.prev, this.anchor, cur, rc);
      if (isJump(e)) {
        if (isNearIdentity(rec.q, rc.identityDeg)) restart = true;
        else {
          this.suspect = { stamp: cur, before: { prev: this.prev, anchor: this.anchor, lastFreshNs: this.lastFreshNs } };
          suspect = true;
        }
      } else {
        held = e.held;
        gap = e.gap;
        next = follow(this.anchor, cur, rc);
      }
    }

    if (this.packets === 0) this.firstNs = t;
    if (!held) {
      this.anchor = next;
      this.lastFreshNs = t;
    }
    this.prev = cur;
    this.lastPacketNs = t;
    this.legacy = rec.legacy === true;
    this.batt = rec.batt;
    this.packets++;
    if (held) this.held++;
    this.lost += gap;
    if (restart) this.restarts++;
    this.window.push({ tNs: t, held, gap });
    this.prune(t);

    const status = this.statusAt(t);
    // `suspect` appears only on a suspect packet, so every other sample keeps session 1's shape.
    return suspect ? { rec, held, gap, restart, suspect, status } : { rec, held, gap, restart, status };
  }

  private prune(t: bigint): void {
    const from = t - this.windowNs;
    let n = 0;
    while (n < this.window.length && this.window[n].tNs <= from) n++;
    if (n > 0) this.window.splice(0, n);
  }

  /** fresh: a new sample in the last 100 ms. held: packets, but no new sample. stale: no packet for 250 ms. lost: 2 s. */
  statusAt(t: bigint): PodStatus {
    const silent = t - this.lastPacketNs;
    if (silent >= this.lostNs) return 'lost';
    if (silent >= this.staleNs) return 'stale';
    return t - this.lastFreshNs <= this.freshNs ? 'fresh' : 'held';
  }

  healthAt(t: bigint): PodHealth {
    this.prune(t);
    let held = 0;
    let gaps = 0;
    for (const e of this.window) {
      if (e.held) held++;
      gaps += e.gap;
    }
    const n = this.window.length;
    // While the pod has been known for less than a full window, divide by the time it has been known.
    const known = Number(t - this.firstNs) / 1e9;
    const span = Math.max(0.25, Math.min(this.cfg.rateWindowS, known));
    return {
      id: this.id,
      name: POD_NAMES[this.id],
      status: this.statusAt(t),
      batt: this.batt,
      packetsPerS: n / span,
      samplesPerS: (n - held) / span,
      heldFraction: n > 0 ? held / n : 0,
      lossFraction: n + gaps > 0 ? gaps / (n + gaps) : 0,
      packets: this.packets,
      held: this.held,
      lost: this.lost,
      restarts: this.restarts,
      glitches: this.glitches,
      lastArrivalNs: this.lastPacketNs,
      legacy: this.legacy,
    };
  }
}
