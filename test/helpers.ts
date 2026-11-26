import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Chunk } from '../src/core/types.js';
import { hexToBytes } from '../src/protocol/encode.js';

/** The golden vectors of test/fixtures/golden.hex, by name. */
export function golden(): Record<string, Uint8Array> {
  const text = readFileSync(fileURLToPath(new URL('./fixtures/golden.hex', import.meta.url)), 'utf8');
  const out: Record<string, Uint8Array> = {};
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [name, hex] = line.split(':');
    out[name.trim()] = hexToBytes(hex);
  }
  return out;
}

export function chunk(bytes: Uint8Array | number[], tMs = 0): Chunk {
  return {
    bytes: bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes),
    tArrivalNs: BigInt(Math.round(tMs * 1e6)),
    tWallMs: 1_700_000_000_000 + tMs,
  };
}

export function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}
