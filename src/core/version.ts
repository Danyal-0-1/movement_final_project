import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The repository root, found from this file. Works from src/ and from dist/src/. */
export function findRoot(): string {
  for (const up of ['../../', '../../../']) {
    const root = fileURLToPath(new URL(up, import.meta.url));
    try {
      const pkg = JSON.parse(readFileSync(root + 'package.json', 'utf8')) as { name?: string };
      if (pkg.name === 'mesquite-bridge') return root;
    } catch {
      // try the next candidate
    }
  }
  throw new Error('cannot find the mesquite-bridge package root');
}

export const ROOT = findRoot();

/** The bridge version, written into every log and report (brief §3.1). */
export const BRIDGE_VERSION: string = (
  JSON.parse(readFileSync(ROOT + 'package.json', 'utf8')) as { version: string }
).version;
