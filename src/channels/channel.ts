/**
 * S6: channels (brief §3.6). A channel is the processing chain for one object:
 *
 *     pod → (map → zero / registration) → filter → mapping
 *
 * Many channels may read the same pod with different settings. The bridge computes every channel, so the
 * mathematics lives in one tested place.
 *
 * Session 1: every pod has exactly one channel, named after the pod, with the `none` filter and no mapping. It is
 * what `/mesquite/pod/<name>/quat` publishes.
 * TODO(M3, brief §3.6): named channels created by control messages, and the mappings of mapping.ts.
 * TODO(M4, brief §3.5): the other filters, switched and tuned live per channel.
 */
import type { Config } from '../core/config.js';
import type { ChannelOut, Filter, Oriented, PodSample } from '../core/types.js';
import { createFilter } from './filters/index.js';

export class Channel {
  private lastNs: bigint | null = null;

  constructor(
    readonly name: string,
    readonly pod: string,
    private readonly filter: Filter,
  ) {}

  step(o: Oriented, _sample: PodSample): ChannelOut {
    const dtS = this.lastNs === null ? 0 : Number(o.tArrivalNs - this.lastNs) / 1e9;
    this.lastNs = o.tArrivalNs;
    return { channel: this.name, q: this.filter.step(o.qApp, dtS), tArrivalNs: o.tArrivalNs };
  }

  reset(): void {
    this.lastNs = null;
    this.filter.reset();
  }
}

export class ChannelBank {
  /** The default channel of each pod, keyed by pod name. */
  private readonly podChannels = new Map<string, Channel>();

  constructor(private readonly cfg: Config['channels']) {}

  /** Everything that reads this pod. Session 1: its default channel only. */
  process(o: Oriented, sample: PodSample): ChannelOut[] {
    let ch = this.podChannels.get(o.name);
    if (!ch) {
      ch = new Channel(o.name, o.name, createFilter(this.cfg.defaultFilter));
      this.podChannels.set(o.name, ch);
    }
    if (sample.restart) ch.reset();
    return [ch.step(o, sample)];
  }
}
