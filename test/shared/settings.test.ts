import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tempHome } from '../helpers/home.ts';

let settingsFile: string;
let envFile: string;
let settings: typeof import('../../src/shared/settings.ts');

beforeEach(async () => {
  ({ settingsFile, envFile } = tempHome());
  settings = await import('../../src/shared/settings.ts');
});
afterEach(() => vi.unstubAllEnvs());

describe('getSetting', () => {
  it('falls back to the default voice and model', () => {
    expect(settings.getSetting('voice')).toEqual({ value: 'marin' });
    expect(settings.getSetting('model')).toEqual({ value: 'gpt-live-1.1' });
  });

  it('uses the saved value', () => {
    settings.saveSetting('voice', 'vesper');
    expect(settings.getSetting('voice')).toEqual({ value: 'vesper' });
  });

  it('lets an environment variable win, and names it', () => {
    settings.saveSetting('voice', 'vesper');
    vi.stubEnv('PI_EARPIECE_VOICE', 'halo');
    expect(settings.getSetting('voice')).toEqual({ value: 'halo', env: 'PI_EARPIECE_VOICE' });
  });

  it('ignores a saved value that is not a name', () => {
    writeFileSync(settingsFile, '{"voice": 3, "model": ""}');
    expect(settings.getSetting('voice')).toEqual({ value: 'marin' });
    expect(settings.getSetting('model')).toEqual({ value: 'gpt-live-1.1' });
  });

  it.each(['{"voice":', '[]', 'null'])('refuses a settings file containing %s', (content) => {
    writeFileSync(settingsFile, content);
    expect(() => settings.getSetting('voice')).toThrow(/settings\.json is not valid/);
  });
});

describe('saveSetting', () => {
  it('keeps the other settings, including ones it does not know', () => {
    writeFileSync(settingsFile, '{"model":"gpt-live-1","future":true}');
    settings.saveSetting('voice', 'vesper');
    expect(JSON.parse(readFileSync(settingsFile, 'utf8'))).toEqual({
      model: 'gpt-live-1',
      future: true,
      voice: 'vesper',
    });
  });

  it('does not overwrite a broken file', () => {
    writeFileSync(settingsFile, '{"voice":');
    expect(() => settings.saveSetting('voice', 'vesper')).toThrow(/is not valid/);
    expect(readFileSync(settingsFile, 'utf8')).toBe('{"voice":');
  });
});

describe('saveApiKey', () => {
  it('writes the key to a file only the user can read', () => {
    settings.saveApiKey('sk-proj_a-1');
    expect(readFileSync(envFile, 'utf8')).toBe('OPENAI_API_KEY=sk-proj_a-1\n');
    expect(statSync(envFile).mode & 0o777).toBe(0o600);
  });

  it('replaces an old key, keeps other lines, and tightens the file’s permissions', () => {
    writeFileSync(envFile, 'PI_EARPIECE_VOICE=halo\nexport OPENAI_API_KEY="sk-old"\n', {
      mode: 0o644,
    });
    settings.saveApiKey('sk-new');
    expect(readFileSync(envFile, 'utf8')).toBe('PI_EARPIECE_VOICE=halo\nOPENAI_API_KEY=sk-new\n');
    expect(statSync(envFile).mode & 0o777).toBe(0o600);
  });

  it.each(['hello there', 'sk-', 'sk-abc def', ''])('refuses %j and saves nothing', (key) => {
    expect(() => settings.saveApiKey(key)).toThrow(/doesn't look like an OpenAI API key/);
    expect(() => readFileSync(envFile)).toThrow(/ENOENT/);
  });
});

describe('apiKeySource', () => {
  it('finds no key at first', () => {
    expect(settings.apiKeySource()).toBeUndefined();
  });

  it('finds a saved key, however the line is written', () => {
    writeFileSync(envFile, 'export OPENAI_API_KEY="sk-file"\n');
    expect(settings.apiKeySource()).toBe('file');
  });

  it('does not count an empty key in the file', () => {
    writeFileSync(envFile, 'OPENAI_API_KEY=""\n');
    expect(settings.apiKeySource()).toBeUndefined();
  });

  it('prefers the environment', () => {
    writeFileSync(envFile, 'OPENAI_API_KEY=sk-file\n');
    vi.stubEnv('OPENAI_API_KEY', 'sk-env');
    expect(settings.apiKeySource()).toBe('env');
  });
});
