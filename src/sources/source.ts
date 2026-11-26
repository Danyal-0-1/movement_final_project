/**
 * S1: what every source shares.
 *
 * A source delivers bytes, each chunk stamped with its arrival time. It is the only stage that knows about a clock.
 * When no bytes arrive, a source sends an empty chunk (a heartbeat), so that time still moves for the later stages:
 * a silent pod can become `stale` and `lost`, and a half-received line can stall out.
 */
import type { Chunk } from '../core/types.js';

export type { Source } from '../core/types.js';

/** Passes a large read on in pieces of at most `max` bytes, all with the same arrival time (decision D-07). */
export function splitChunk(bytes: Uint8Array, tArrivalNs: bigint, tWallMs: number, max: number): Chunk[] {
  if (bytes.length <= max) return [{ bytes, tArrivalNs, tWallMs }];
  const out: Chunk[] = [];
  for (let o = 0; o < bytes.length; o += max) {
    out.push({ bytes: bytes.subarray(o, Math.min(bytes.length, o + max)), tArrivalNs, tWallMs });
  }
  return out;
}

/** A promise with its resolve and reject on the outside. */
export class Deferred<T = void> {
  readonly promise: Promise<T>;
  resolve!: (v: T) => void;
  reject!: (e: unknown) => void;
  settled = false;
  constructor() {
    this.promise = new Promise<T>((res, rej) => {
      this.resolve = (v) => {
        this.settled = true;
        res(v);
      };
      this.reject = (e) => {
        this.settled = true;
        rej(e);
      };
    });
  }
}

export const EMPTY = new Uint8Array(0);
