import { chmodSync, closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { ENV_PATHS, SETTINGS_PATH, STATE_DIR } from './paths.ts';

// What the user picks with `/voice settings`. The extension writes it and the voice process
// reads it when it starts. An environment variable wins over the saved value.

export const SETTINGS = {
  voice: { env: 'PI_EARPIECE_VOICE', fallback: 'marin' },
  model: { env: 'PI_EARPIECE_VOICE_MODEL', fallback: 'gpt-live-1.1' },
  /** A device name, or empty for the system's default. */
  input: { env: 'PI_EARPIECE_INPUT_DEVICE', fallback: '' },
  output: { env: 'PI_EARPIECE_OUTPUT_DEVICE', fallback: '' },
  /** `on` or `off`. Off is only for headphones: without it the voice hears itself. */
  echoCancellation: { env: 'PI_EARPIECE_ECHO_CANCELLATION', fallback: 'on' },
  /** The key that mutes and unmutes, as the host names keys: `alt+s`, `ctrl+]`, `f8`. */
  muteKey: { env: 'PI_EARPIECE_MUTE_KEY', fallback: 'alt+s' },
  /**
   * Permission questions of the session: `say` (the voice says one is waiting on
   * screen), `answer` (the voice asks, and a spoken yes or no decides) or `off`.
   */
  permissions: { env: 'PI_EARPIECE_PERMISSIONS', fallback: 'say' },
} as const;

export type SettingName = keyof typeof SETTINGS;

/** The settings file as it is, or {} if there is none. Throws if it isn't valid JSON. */
function readSaved(): Record<string, unknown> {
  let text: string;
  try {
    text = readFileSync(SETTINGS_PATH, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw err;
  }
  try {
    const saved: unknown = JSON.parse(text);
    if (saved && typeof saved === 'object' && !Array.isArray(saved))
      return saved as Record<string, unknown>;
  } catch {
    // reported below
  }
  throw new Error(`${SETTINGS_PATH} is not valid. Fix it or delete it.`);
}

/** The value in use, and the environment variable it comes from, if one sets it. */
export function getSetting(name: SettingName): { value: string; env?: string } {
  const { env, fallback } = SETTINGS[name];
  const fromEnv = process.env[env];
  if (fromEnv) return { value: fromEnv, env };
  const saved = readSaved()[name];
  return { value: typeof saved === 'string' && saved ? saved : fallback };
}

export function saveSetting(name: SettingName, value: string): void {
  const settings = { ...readSaved(), [name]: value };
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(SETTINGS_PATH, `${JSON.stringify(settings, null, 2)}\n`);
}

// ---- The OpenAI key ----
// The OpenAI key for the voice model. `/voice settings` writes it to ~/.pi-earpiece/.env,
// where the voice process loads it from. The key itself is never shown or logged.

export const API_KEY_ENV = 'OPENAI_API_KEY';

const LINE = /^\s*(?:export\s+)?OPENAI_API_KEY\s*=/;

function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw err;
  }
}

/** Where the voice process will find a key: the environment, a file, or nowhere. */
export function apiKeySource(): 'env' | 'file' | undefined {
  if (process.env[API_KEY_ENV]) return 'env';
  const inFile = (path: string) =>
    readText(path)
      .split('\n')
      .some((line) => LINE.test(line) && line.replace(LINE, '').replace(/["'\s]/g, ''));
  return ENV_PATHS.some(inFile) ? 'file' : undefined;
}

/** Save the key, keeping the file's other lines. Only the user can read the file. */
export function saveApiKey(key: string): void {
  if (!/^sk-[\w-]+$/.test(key))
    throw new Error("That doesn't look like an OpenAI API key (sk-...). Nothing was saved.");
  const path = ENV_PATHS[0];
  const others = readText(path)
    .split('\n')
    .filter((line) => line.trim() && !LINE.test(line));
  mkdirSync(STATE_DIR, { recursive: true });
  closeSync(openSync(path, 'a', 0o600));
  chmodSync(path, 0o600); // before the key goes in, in case the file was already there
  writeFileSync(path, [...others, `${API_KEY_ENV}=${key}`, ''].join('\n'));
}
