import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tempHome } from '../helpers/home.ts';

let envFile: string;
let loadEnv: () => void;

beforeEach(async () => {
  ({ envFile } = tempHome());
  ({ loadEnv } = await import('../../src/voice/env.ts'));
});
afterEach(() => {
  delete process.env.OPENAI_API_KEY; // set by dotenv, not by a stub
  vi.unstubAllEnvs();
});

describe('loadEnv', () => {
  it('loads the key that /voice settings saved', async () => {
    const { saveApiKey } = await import('../../src/shared/settings.ts');
    saveApiKey('sk-saved');
    loadEnv();
    expect(process.env.OPENAI_API_KEY).toBe('sk-saved');
  });

  it('keeps a key that is already in the environment', () => {
    writeFileSync(envFile, 'OPENAI_API_KEY=sk-file\n');
    vi.stubEnv('OPENAI_API_KEY', 'sk-env');
    loadEnv();
    expect(process.env.OPENAI_API_KEY).toBe('sk-env');
  });

  it('treats an empty variable as not set', () => {
    writeFileSync(envFile, 'OPENAI_API_KEY=sk-file\n');
    vi.stubEnv('OPENAI_API_KEY', '');
    loadEnv();
    expect(process.env.OPENAI_API_KEY).toBe('sk-file');
  });
});
