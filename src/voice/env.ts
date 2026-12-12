import dotenv from 'dotenv';
import { ENV_PATHS } from '../shared/paths.ts';
import { API_KEY_ENV } from '../shared/settings.ts';

/** Load OPENAI_API_KEY from ~/.pi-earpiece/.env or a .env next to the package, unless it is already set. */
export function loadEnv() {
  // dotenv would take an empty variable as set.
  if (!process.env[API_KEY_ENV]) delete process.env[API_KEY_ENV];
  dotenv.config({ path: [...ENV_PATHS], quiet: true });
}
