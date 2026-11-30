/**
 * S6: channels (brief §3.6; step 2 brief §2 "S6 channels and mapping"). A channel is the processing chain for one
 * object:
 *
 *     Oriented (registered; delta when zeroed) → mode / zero → filter → mapping → ChannelOut
 *
 * CONTRACT (docs/STEP2_INTERFACES.md §5). The constructor and the signatures of `process`, `tick`, `states`, `list`
 * and `info` are fixed. The bodies below are the transitional ones of the contract commit: every pod has its own
 * pass-through channel (what /mesquite/pod/<name>/quat publishes, exactly as session 1), and there are no named
 * channels yet.
 * TODO(M3): named channels, created and changed by Control.apply, each with its own mode, zero, filter and mapping.
 * TODO(M4): the other filters, switched and tuned live per channel; fixed-rate output (`tick`).
 */
import type { Config } from '../core/config.js';
import type {
  ChannelInfo,
  ChannelOut,
  ChannelState,
  ChannelSummary,
  Filter,
  FilterSpec,
  Health,
  Oriented,
  PodSample,
  SampleTiming,
} from '../core/types.js';
import type { Calibration } from '../orient/calibration.js';
import { createFilter } from './filters/index.js';

/** Each pod's own channel: absolute, channels.defaultFilter (none), no mapping. Not a named channel; no control reaches it. */
class PodChannel {
  constructor(
    readonly pod: string,
    private readonly filter: Filter,
  ) {}

  step(o: Oriented, sample: PodSample): ChannelOut {
    // Session 1's input: the registered orientation (= qApp while unregistered), fresh unless S4 said held.
    const r = this.filter.step({ q: o.qReg, dtS: null, fresh: !sample.held });
    return { kind: 'pod', channel: this.pod, q: r.q, tArrivalNs: o.tArrivalNs, action: r.action };
  }

  reset(): void {
    this.filter.reset();
  }
}

export class ChannelBank {
  private readonly podChannels = new Map<string, PodChannel>();

  constructor(
    protected readonly cfg: Config,
    protected readonly calibration: Calibration,
  ) {}

  private podFilterSpec(): FilterSpec {
    return { kind: this.cfg.channels.defaultFilter as FilterSpec['kind'], params: {}, deadbandRad: 0, holdGuard: this.cfg.filters.holdGuard };
  }

  /**
   * Every output for one pod packet, in this order: the pod's own channel (kind 'pod'), then the pod's named
   * on-arrival channels in creation order (kind 'channel'). A fixed-rate channel buffers its pose and returns nothing here.
   */
  process(o: Oriented, _timing: SampleTiming, sample: PodSample): ChannelOut[] {
    let ch = this.podChannels.get(o.name);
    if (!ch) {
      ch = new PodChannel(o.name, createFilter(this.podFilterSpec(), this.cfg.filters));
      this.podChannels.set(o.name, ch);
    }
    if (sample.restart) ch.reset();
    return [ch.step(o, sample)];
  }

  /**
   * Fixed-rate ticks due before the chunk that arrives at `nowNs` (§8), for every fixed-rate channel, merged:
   * ascending tArrivalNs, ties in channel creation order. `prevChunkNs` is the previous chunk's arrival time (null
   * before the first chunk).
   */
  tick(_nowNs: bigint, _prevChunkNs: bigint | null): ChannelOut[] {
    return [];
  }

  /** The /state of every named channel, in creation order. `health` is the pipeline's health at `nowNs`. */
  states(_nowNs: bigint, _health: Health): ChannelState[] {
    return [];
  }

  /** The named channels, in creation order. */
  list(): ChannelSummary[] {
    return [];
  }

  /** One named channel; null when there is none of that name. */
  info(_name: string, _nowNs: bigint, _health: Health): ChannelInfo | null {
    return null;
  }

  /** How many named channels exist. */
  get size(): number {
    return 0;
  }
}
