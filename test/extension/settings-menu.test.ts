import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FakeHost, startFakeHost } from '../helpers/fake-host.ts';
import { fakeLk } from '../helpers/fake-lk.ts';

let host: FakeHost;
const saved = () => JSON.parse(readFileSync(host.settingsFile, 'utf8')) as unknown;

beforeEach(async () => {
  host = await startFakeHost();
});
afterEach(() => host.close());

describe('/voice settings: microphone and speakers', () => {
  it('lists the devices that are connected and saves the ones picked', async () => {
    fakeLk();
    host.ui.answers = ['Microphone', 'Desk Headset Microphone', 'Speakers', 'Desk Headset', 'Done'];
    await host.command('settings');
    expect(host.ui.shown[1]).toEqual([
      'system default ✓',
      'Desk Headset Microphone',
      'BlackHole 2ch',
      'MacBook Pro Microphone',
    ]);
    expect(saved()).toEqual({ input: 'Desk Headset Microphone', output: 'Desk Headset' });
    expect(host.ui.shown.at(-1)).toContain('Microphone: Desk Headset Microphone');
    expect(host.ui.notices).toEqual(['Saved.']);
  });

  it('goes back to the system default', async () => {
    fakeLk();
    writeFileSync(host.settingsFile, '{"output":"Desk Headset"}');
    host.ui.answers = ['Speakers', 'system default', 'Done'];
    await host.command('settings');
    expect(host.ui.shown[1]).toContain('Desk Headset ✓');
    expect(saved()).toEqual({ output: '' });
    expect(host.ui.shown.at(-1)).toContain('Speakers: system default');
  });

  it('shows a saved device that is unplugged as not connected', async () => {
    fakeLk();
    writeFileSync(host.settingsFile, '{"input":"AirPods"}');
    host.ui.answers = ['Microphone'];
    await host.command('settings');
    expect(host.ui.shown[1]!.at(-1)).toBe('AirPods (not connected) ✓');
  });

  it('says why when the devices cannot be listed, and saves nothing', async () => {
    fakeLk(null);
    host.ui.answers = ['Microphone', 'Done'];
    await host.command('settings');
    expect(host.ui.notices).toEqual([expect.stringMatching(/Couldn't list the audio devices/)]);
    expect(() => readFileSync(host.settingsFile)).toThrow(/ENOENT/);
  });

  it('turns echo cancellation off, for headphones', async () => {
    host.ui.answers = ['Echo cancellation', 'off', 'Done'];
    await host.command('settings');
    expect(host.ui.shown[1]).toEqual([
      'on (default) ✓',
      'off (only with headphones: otherwise the voice hears itself)',
    ]);
    expect(saved()).toEqual({ echoCancellation: 'off' });
  });
});

describe('/voice settings: the mute key', () => {
  it('saves a key from the list and says when it starts to work', async () => {
    host.ui.answers = ['Mute key', 'f8', 'Done'];
    await host.command('settings');
    expect(host.ui.shown[1]).toEqual([
      'alt+s (default; Option+S on a Mac) ✓',
      'alt+m',
      'ctrl+] (if Option does not act as Alt in your terminal)',
      'f8',
      'Other…',
    ]);
    expect(saved()).toEqual({ muteKey: 'f8' });
    expect(host.ui.notices).toEqual(['f8 mutes and unmutes once you restart Pi or omp.', 'Saved.']);
  });

  it('takes a typed key however it is spaced and cased', async () => {
    host.ui.answers = ['Mute key', 'Other', ' Ctrl + Shift+M ', 'Done'];
    await host.command('settings');
    expect(saved()).toEqual({ muteKey: 'ctrl+shift+m' });
  });

  it('refuses something that is not a key, and saves nothing', async () => {
    host.ui.answers = ['Mute key', 'Other', 'mute please', 'Done'];
    await host.command('settings');
    expect(host.ui.notices).toEqual([
      '"mute please" isn\'t a key. Write it like alt+m, ctrl+shift+m or f8.',
    ]);
    expect(() => readFileSync(host.settingsFile)).toThrow(/ENOENT/);
  });
});

describe('/voice settings: permission questions', () => {
  const config = () =>
    join(dirname(host.settingsFile), 'pi/extensions/pi-permission-system/config.json');
  const written = () => JSON.parse(readFileSync(config(), 'utf8')) as unknown;
  const LINE = '"authorizerChain": ["earpiece"]';
  beforeEach(() => vi.stubEnv('PI_CODING_AGENT_DIR', join(dirname(host.settingsFile), 'pi')));

  it('offers three ways, and saves the one picked', async () => {
    host.ui.answers = ['Permission questions', 'off', 'Done'];
    await host.command('settings');
    expect(host.ui.shown[1]).toEqual([
      'say (default; the voice says the session is waiting, you answer on screen) ✓',
      'answer (the voice asks, and you say yes or no)',
      'off (not spoken)',
    ]);
    expect(saved()).toEqual({ permissions: 'off' });
    expect(() => readFileSync(config())).toThrow(/ENOENT/);
  });

  it('for spoken answers, adds earpiece to the permission extension’s chain if the user says so', async () => {
    mkdirSync(dirname(config()), { recursive: true });
    writeFileSync(
      config(),
      JSON.stringify({ authorizerChain: ['model-judge'], permission: { '*': 'ask' } }),
    );
    host.ui.answers = ['Permission questions', 'answer', 'Add it', 'Done'];
    await host.command('settings');
    expect(written()).toEqual({
      authorizerChain: ['model-judge', 'earpiece'],
      permission: { '*': 'ask' },
    });
    expect(host.ui.notices).toEqual([
      'Added. The voice now asks, and you say yes or no.',
      'Saved.',
    ]);
  });

  it('makes the config if there is none', async () => {
    host.ui.answers = ['Permission questions', 'answer', 'Add it', 'Done'];
    await host.command('settings');
    expect(written()).toEqual({ authorizerChain: ['earpiece'] });
  });

  it('writes nothing if the user would rather add it themselves, and says what to add', async () => {
    host.ui.answers = ['Permission questions', 'answer', 'I will', 'Done'];
    await host.command('settings');
    expect(() => readFileSync(config())).toThrow(/ENOENT/);
    expect(host.ui.notices[0]).toBe(`Until ${config()} has ${LINE}, you answer on screen.`);
    expect(saved()).toEqual({ permissions: 'answer' });
  });

  it('asks nothing when earpiece is already in the chain', async () => {
    mkdirSync(dirname(config()), { recursive: true });
    writeFileSync(config(), JSON.stringify({ authorizerChain: ['earpiece'] }));
    host.ui.answers = ['Permission questions', 'answer', 'Done'];
    await host.command('settings');
    expect(host.ui.notices).toEqual(['Saved.']);
  });

  it('leaves alone a config it cannot read as plain JSON, and says what to add', async () => {
    mkdirSync(dirname(config()), { recursive: true });
    const text = '{\n  // my rules\n  "permission": { "*": "ask" }\n}\n';
    writeFileSync(config(), text);
    host.ui.answers = ['Permission questions', 'answer', 'Done'];
    await host.command('settings');
    expect(readFileSync(config(), 'utf8')).toBe(text);
    expect(host.ui.notices[0]).toContain(LINE);
  });
});

describe('/voice settings: voice and model', () => {
  it('saves a voice picked from the list and a model typed under Other', async () => {
    host.ui.answers = ['Voice', 'vesper', 'Model', 'Other', ' gpt-live-2 ', 'Done'];
    await host.command('settings');
    expect(saved()).toEqual({ voice: 'vesper', model: 'gpt-live-2' });
    expect(host.ui.shown.at(-1)).toEqual([
      'Voice: vesper',
      'Model: gpt-live-2',
      'Microphone: system default',
      'Speakers: system default',
      'Echo cancellation: on',
      'Mute key: alt+s',
      'Permission questions: say',
      'OpenAI API key: not set',
      'Done',
    ]);
    expect(host.ui.notices).toEqual(['Saved.']);
  });

  it('marks the voice in use in the list', async () => {
    host.ui.answers = ['Voice'];
    await host.command('settings');
    expect(host.ui.shown[1]).toContain('marin (default) ✓');
  });

  it('says to turn voice off and on when it is running', async () => {
    await host.command('on');
    host.ui.answers = ['Voice', 'halo', 'Done'];
    await host.command('settings');
    expect(host.ui.notices.at(-1)).toBe('Saved. Turn voice off and on with /voice to use it.');
  });

  it('does not say so for a setting that applies at once', async () => {
    await host.command('on');
    host.ui.answers = ['Permission questions', 'off', 'Done'];
    await host.command('settings');
    expect(host.ui.notices.at(-1)).toBe('Saved.');
  });

  it('saves nothing and says nothing when every menu is dismissed', async () => {
    await host.command('settings');
    host.ui.answers = ['Voice']; // then dismiss the list, then the menu
    await host.command('settings');
    expect(() => readFileSync(host.settingsFile)).toThrow(/ENOENT/);
    expect(host.ui.notices).toEqual([]);
  });

  it('shows a setting that an environment variable sets, and does not change it', async () => {
    vi.stubEnv('PI_EARPIECE_VOICE', 'halo');
    host.ui.answers = ['Voice'];
    await host.command('settings');
    expect(host.ui.shown[0]![0]).toBe('Voice: halo (set by PI_EARPIECE_VOICE)');
    expect(host.ui.notices).toEqual([
      'Voice is set by PI_EARPIECE_VOICE. Unset it to choose here.',
    ]);
    expect(() => readFileSync(host.settingsFile)).toThrow(/ENOENT/);
  });

  it('reports a broken settings file and leaves it alone', async () => {
    writeFileSync(host.settingsFile, '{"voice":');
    await host.command('settings');
    expect(host.ui.notices).toEqual([expect.stringMatching(/settings\.json is not valid/)]);
    expect(readFileSync(host.settingsFile, 'utf8')).toBe('{"voice":');
  });
});

describe('/voice settings: the OpenAI key', () => {
  it('saves a pasted key to a private file and never shows it', async () => {
    host.ui.answers = ['OpenAI', ' sk-new_1-x ', 'Done'];
    await host.command('settings');
    expect(readFileSync(host.envFile, 'utf8')).toBe('OPENAI_API_KEY=sk-new_1-x\n');
    expect(statSync(host.envFile).mode & 0o777).toBe(0o600);
    expect(host.ui.shown.at(-1)).toContain('OpenAI API key: saved');
    expect(host.ui.notices).toEqual(['Saved.']);
    expect(JSON.stringify([host.ui.shown, host.ui.notices])).not.toContain('sk-');
  });

  it('refuses something that is not a key', async () => {
    host.ui.answers = ['OpenAI', 'hello there', 'Done'];
    await host.command('settings');
    expect(() => readFileSync(host.envFile)).toThrow(/ENOENT/);
    expect(host.ui.notices).toEqual([expect.stringMatching(/doesn't look like an OpenAI API key/)]);
  });

  it('leaves a key that the environment sets alone', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-env');
    host.ui.answers = ['OpenAI'];
    await host.command('settings');
    expect(host.ui.shown[0]).toContain('OpenAI API key: set by OPENAI_API_KEY');
    expect(host.ui.notices).toEqual([
      'The key is set by OPENAI_API_KEY. Unset it to add one here.',
    ]);
    expect(() => readFileSync(host.envFile)).toThrow(/ENOENT/);
  });
});
