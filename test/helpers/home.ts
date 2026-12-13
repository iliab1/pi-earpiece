import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';

/**
 * Point pi-earpiece at an empty state directory, with no settings in the environment.
 * Import `src` modules after this (with `await import`): they read the directory when they load.
 * Call `vi.unstubAllEnvs()` afterwards.
 */
export function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'pi-earpiece-'));
  vi.stubEnv('PI_EARPIECE_HOME', home);
  for (const name of [
    'PI_EARPIECE_VOICE',
    'PI_EARPIECE_VOICE_MODEL',
    'PI_EARPIECE_INPUT_DEVICE',
    'PI_EARPIECE_OUTPUT_DEVICE',
    'PI_EARPIECE_ECHO_CANCELLATION',
    'PI_EARPIECE_MUTE_KEY',
    'OPENAI_API_KEY',
  ])
    vi.stubEnv(name, undefined);
  vi.resetModules();
  return {
    home,
    settingsFile: join(home, 'settings.json'),
    envFile: join(home, '.env'),
    voiceInfoFile: join(home, 'voice.json'),
  };
}
