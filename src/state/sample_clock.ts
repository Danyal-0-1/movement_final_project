/**
 * S4b: the sample clock (step 2 brief §3 "Sample timing and filter lifecycle").
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §2, D-25). The exported names and signatures below are fixed.
 *
 * A pod frame carries two 16-bit numbers with separate wraps and epochs: `count`, which follows transmissions, and
 * `ms`, which is the pod's own clock when the sensor sample was decoded. Filters need the time between sensor
 * samples, so this stage unwraps `ms` per pod, within a boot epoch, and checks it against the arrival clock.
 * The rows of docs/STEP2_INTERFACES.md §2, first match wins ("the reference" is the packet Δms and Δt are measured from):
 *
 *   1. first sight, or sample.restart (even when held): fresh, dtS null, 'none', tSampleS 0, epoch+1 on a restart;
 *      this packet becomes the reference (a restart confirmed after a suspect: placed from the suspect, see below)
 *   2. sample.held or sample.suspect: not fresh, dtS 0, 'none', tSampleS unchanged; the reference is kept
 *   3. a legacy JSON pod: fresh, dtS = the arrival interval since the reference (it may be 0), 'arrival'
 *   4. binary, −(tol + maxDelayMs) ≤ Δms − Δt_arrival ≤ tol and Δms > 0: fresh, dtS = Δms/1000, 'pod-ms'
 *      (tol = msTolMs + msTolFraction·Δt_arrival; the number of wraps puts Δms − Δt_arrival in that window)
 *   5. any other binary packet (a duplicate, out of order, or contradicted): not fresh, dtS 0, 'none'; reference kept
 *
 * The window of row 4 is S4's own (`unwrapMs` in restart.ts), measured the same way: from the reference's arrival
 * basis (`follow`), the arrival it would have had on time, so a reference delivered late by a host or USB stall does
 * not make the packets after it that arrive on time look ahead (D-25). So the two stages never disagree about a
 * packet that both measure from the same reference. `count` is not used for time.
 *
 * A restart that S4 confirms on the packet after a suspect (row 1) began at the suspect, the first packet of the new
 * boot. The reference then follows from the suspect, as S4's anchor does: for a held confirmation, which repeats the
 * suspect's sample, it is the suspect itself.
 *
 * One more case starts a new epoch (row 1): a pod that switches between legacy JSON and binary. Its `ms` changes
 * meaning (the parser's stand-in becomes a pod clock, or the reverse), and such a switch means new firmware, which
 * means a reboot; S4 does not flag it, because it detects nothing for a legacy pod (contract request, D-25).
 *
 * It reads no clock. The arrival timeline stays the one used for replay, scheduling and output age.
 */
import type { Config } from '../core/config.js';
import type { DtSource, PodSample, SampleTiming } from '../core/types.js';
import { type Anchor, type Stamp, evidence, follow, isJump, unwrapMs } from './restart.js';

/** One pod's sample timeline. */
interface Timeline {
  name: string;
  epoch: number;
  /** The timeline is a legacy JSON pod's: its `ms` is the parser's stand-in (the arrival clock), not a pod clock. */
  legacy: boolean;
  /**
   * The time from the first packet of the epoch to the reference, nanoseconds, kept as an exact integer: the sum of
   * whole pod milliseconds (binary) or of arrival intervals (legacy). So tSampleS has no rounding drift however long
   * the epoch runs, and the same packets always give the same number.
   */
  elapsedNs: bigint;
  /**
   * The reference: the packet that started the epoch, or the newest fresh sample since. Its `ms`, and its arrival
   * basis (binary) or its arrival (legacy, whose intervals are arrival intervals).
   */
  ref: Anchor;
  /** The packet S4 holds as a suspect, while it is unresolved: the previous packet of this pod was flagged suspect. */
  suspect: Stamp | null;
  /** Fresh samples whose interval came from the arrival clock (row 3), since the start, across epochs. */
  fallbacks: number;
}

export class SampleClock {
  private readonly pods = new Map<number, Timeline>();

  /** `ms` wraps every 65.536 s. The check against the arrival clock uses state.restart.msTolMs, msTolFraction and maxDelayMs. */
  constructor(protected readonly cfg: Config['state']) {}

  /** One pod packet, in stream order. Keeps one timeline per pod id. */
  step(sample: PodSample): SampleTiming {
    const rec = sample.rec;
    const legacy = rec.legacy === true;
    const cur: Stamp = { count: rec.count, ms: rec.ms, tNs: rec.tArrivalNs };
    const p = this.pods.get(rec.id);
    // S4 resolves a suspect at the next packet, unless that packet is a suspect too.
    const pending = p?.suspect ?? null;
    if (p) p.suspect = sample.suspect ? cur : null;

    // Row 1, and the legacy/binary switch (see above).
    if (!p || sample.restart || p.legacy !== legacy) {
      const epoch = p ? p.epoch + 1 : 0;
      this.pods.set(rec.id, {
        name: rec.name,
        epoch,
        legacy,
        elapsedNs: 0n,
        ref: sample.restart && pending ? this.fromSuspect(pending, sample, cur) : { ms: rec.ms, tNs: rec.tArrivalNs },
        suspect: null,
        fallbacks: p?.fallbacks ?? 0,
      });
      return { epoch, fresh: true, tSampleS: 0, dtS: null, dtSource: 'none' };
    }

    // Row 2: a held frame repeats a sample; a suspect packet may be corrupt. Neither is a measurement.
    if (sample.held || sample.suspect) return standStill(p);

    const dtNs = rec.tArrivalNs - p.ref.tNs;
    let stepNs: bigint;
    let dtS: number;
    let dtSource: DtSource;
    if (legacy) {
      // Row 3: a legacy pod sends no clock of its own, so the arrival interval stands in. Two lines in one chunk: 0.
      stepNs = dtNs;
      dtS = Number(dtNs) / 1e9;
      dtSource = 'arrival';
      p.fallbacks++;
      p.ref = { ms: rec.ms, tNs: rec.tArrivalNs };
    } else {
      // Rows 4 and 5: the pod's clock, when the arrival clock agrees with it and it moved forward.
      // Δms is a whole number of milliseconds: both stamps are integers and the wraps are multiples of 65536.
      const dMs = unwrapMs((rec.ms - p.ref.ms) & 0xffff, Number(dtNs) / 1e6, this.cfg.restart);
      if (dMs === null || dMs <= 0) return standStill(p);
      stepNs = BigInt(dMs) * 1_000_000n;
      dtS = dMs / 1000;
      dtSource = 'pod-ms';
      p.ref = follow(p.ref, cur, this.cfg.restart);
    }
    p.elapsedNs += stepNs;
    return { epoch: p.epoch, fresh: true, tSampleS: seconds(p), dtS, dtSource };
  }

  /**
   * Row 1's reference for a restart flagged on the packet after a suspect. When the packet carries on from the
   * suspect (S4's own test, so the two stages agree), the boot began at the suspect: a held confirmation repeats the
   * suspect's sample, whose first packet is the suspect; any other follows from it. Otherwise (S4 found the packet
   * near identity after a second jump) the new epoch starts at this packet.
   */
  private fromSuspect(suspect: Stamp, sample: PodSample, cur: Stamp): Anchor {
    const rc = this.cfg.restart;
    if (sample.held) return { ms: suspect.ms, tNs: suspect.tNs };
    return isJump(evidence(suspect, suspect, cur, rc)) ? { ms: cur.ms, tNs: cur.tNs } : follow(suspect, cur, rc);
  }

  /**
   * How many fresh samples took their interval from the arrival clock, per pod name, since the start.
   * Every pod seen is listed, in id order; 0 means it always ran on its own clock.
   */
  fallbacks(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [, p] of [...this.pods].sort((a, b) => a[0] - b[0])) out[p.name] = p.fallbacks;
    return out;
  }
}

/** The reference's place on the sample timeline, seconds (the exact integer, rounded once). */
function seconds(p: Timeline): number {
  return Number(p.elapsedNs) / 1e9;
}

/** Rows 2 and 5: not a new measurement. The timeline stands still and keeps its reference. */
function standStill(p: Timeline): SampleTiming {
  return { epoch: p.epoch, fresh: false, tSampleS: seconds(p), dtS: 0, dtSource: 'none' };
}
