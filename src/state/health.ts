/**
 * S4: the state of everything on the stream: every pod seen so far, the hub's status lines, the phone.
 */
import type { Config } from '../core/config.js';
import type { Health, PhoneRec, PodRec, PodSample, StatusRec } from '../core/types.js';
import { PodTracker } from './pod_state.js';

export class PodState {
  private readonly pods = new Map<number, PodTracker>();
  private hubLines = 0;
  private hubLast: string | null = null;
  private hubLastNs: bigint | null = null;
  private phoneLines = 0;
  private phoneLastNs: bigint | null = null;

  constructor(private readonly cfg: Config['state']) {}

  step(rec: PodRec): PodSample {
    let t = this.pods.get(rec.id);
    if (!t) {
      t = new PodTracker(rec.id, this.cfg);
      this.pods.set(rec.id, t);
    }
    return t.step(rec);
  }

  noteStatus(rec: StatusRec): void {
    this.hubLines++;
    this.hubLast = rec.text;
    this.hubLastNs = rec.tArrivalNs;
  }

  notePhone(rec: PhoneRec): void {
    this.phoneLines++;
    this.phoneLastNs = rec.tArrivalNs;
  }

  /** Every pod seen so far, in id order, as of time tNs. */
  health(tNs: bigint): Health {
    const ids = [...this.pods.keys()].sort((a, b) => a - b);
    return {
      tNs,
      pods: ids.map((id) => this.pods.get(id)!.healthAt(tNs)),
      hub: { lines: this.hubLines, lastText: this.hubLast, lastArrivalNs: this.hubLastNs },
      phone: { lines: this.phoneLines, lastArrivalNs: this.phoneLastNs },
    };
  }
}
