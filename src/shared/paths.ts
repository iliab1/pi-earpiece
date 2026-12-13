import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Shared by the extension and the voice process. No dependencies: the extension runs
// inside the host's process (Node for Pi, Bun for omp).

/** Where this package is installed. */
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * The voice process's entry point, relative to the package root. Node does not run
 * TypeScript from inside node_modules, so an installed package runs the built copy.
 */
export const VOICE_ENTRY = /[\\/]node_modules[\\/]/.test(PACKAGE_ROOT)
  ? 'dist/voice/main.js'
  : 'src/voice/main.ts';

/** Runtime state: the voice process's port and token, its log, event logs, settings, and an optional .env. */
export const STATE_DIR = process.env.PI_EARPIECE_HOME ?? join(homedir(), '.pi-earpiece');

/** `lk`, if this extension installed it (extension/lk.ts). */
export const LK_PATH = join(STATE_DIR, 'bin', 'lk');

/** Port, token and pid of the running voice process. */
export const VOICE_INFO_PATH = join(STATE_DIR, 'voice.json');

/** What the user picked with `/voice settings`. */
export const SETTINGS_PATH = join(STATE_DIR, 'settings.json');

/** Where the voice process loads variables from; the first file that sets one wins. */
export const ENV_PATHS = [
  join(STATE_DIR, '.env'),
  join(PACKAGE_ROOT, '.env.local'),
  join(PACKAGE_ROOT, '.env'),
] as const;

/** Everything the voice process and `lk` print. The first place to look when voice won't start. */
export const VOICE_LOG_PATH = join(STATE_DIR, 'voice.log');
