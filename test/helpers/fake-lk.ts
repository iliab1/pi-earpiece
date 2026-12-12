import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';

/** What `lk agent console --list-devices` prints on a laptop with a headset plugged in. */
export const DEVICE_TABLE = `
  #    Type     Name                                          Default
──────────────────────────────────────────────────────────────────────
  0    Input    Desk Headset Microphone                       
  1    Both     BlackHole 2ch                                 
  2    Input    MacBook Pro Microphone                        ✓ input
  3    Output   MacBook Pro Speakers                          ✓ output
  4    Output   Desk Headset                                  
`;

/**
 * Put a stand-in `lk` first on the PATH. It prints `output`, or fails as a broken
 * install would if `output` is null. Call `vi.unstubAllEnvs()` afterwards.
 */
export function fakeLk(output: string | null = DEVICE_TABLE) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-earpiece-lk-'));
  const lk = join(dir, 'lk');
  writeFileSync(
    lk,
    output === null
      ? '#!/bin/sh\necho "lk: no audio" >&2\nexit 1\n'
      : `#!/bin/sh\ncat <<'TABLE'\n${output}\nTABLE\n`,
  );
  chmodSync(lk, 0o755);
  vi.stubEnv('PATH', `${dir}:${process.env.PATH ?? ''}`);
}
