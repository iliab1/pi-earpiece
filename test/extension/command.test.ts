import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FakeHost, startFakeHost } from '../helpers/fake-host.ts';

// Nothing here may start the real voice process.
vi.mock('node:child_process', () => ({
  spawn: () => {
    throw new Error('spawned');
  },
}));

let host: FakeHost;
afterEach(() => host.close());

describe('/voice', () => {
  beforeEach(async () => {
    host = await startFakeHost();
  });

  it('turns voice on, then off', async () => {
    await host.command('');
    expect(host.ui.notices).toEqual([]);
    expect(host.ui.state).toBe('● listening   alt+s mute · /voice off');
    await host.command('');
    expect(host.ui.notices).toEqual(['Voice off.']);
    expect(host.ui.widget).toBeUndefined();
  });

  it('does nothing for "on" when it is on, or "off" when it is off', async () => {
    await host.command('off');
    expect(host.ui.notices).toEqual([]);
    await host.command('on');
    await host.command('on');
    expect(host.ui.notices).toEqual([]);
  });

  it('shows the valid commands for a mistyped one, and leaves voice off', async () => {
    await host.command('setings');
    expect(host.ui.notices).toEqual(['Use /voice, /voice mute, /voice unmute or /voice settings.']);
    expect(host.ui.widget).toBeUndefined();
  });

  it('suggests its options as you type', () => {
    expect(host.suggestions('')).toEqual(['on', 'off', 'mute', 'unmute', 'settings']);
    expect(host.suggestions('s')).toEqual(['settings']);
    expect(host.suggestions('x')).toBeUndefined();
  });

  it('reports a broken settings file instead of starting', async () => {
    writeFileSync(host.settingsFile, '{"voice":');
    await host.command('');
    expect(host.ui.notices).toEqual([expect.stringMatching(/settings\.json is not valid/)]);
    expect(host.ui.widget).toBeUndefined();
  });
});

describe('/voice with no voice process running', () => {
  it('asks for an OpenAI key before starting one', async () => {
    host = await startFakeHost({ voiceRunning: false });
    const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
    await host.command('');
    platform.mockRestore();
    expect(host.ui.notices).toEqual(['Add your OpenAI API key in /voice settings first.']);
  });
});

describe('muting the microphone', () => {
  beforeEach(async () => {
    host = await startFakeHost();
  });

  it('follows /voice mute and /voice unmute', async () => {
    await host.command('on');
    await host.command('mute');
    expect(host.ui.state).toBe('● muted   alt+s to talk · /voice off');
    await host.command('unmute');
    expect(host.ui.state).toBe('● listening   alt+s mute · /voice off');
    expect(host.voice.mutes).toEqual([true, false]);
  });

  it('switches on each press of the mute key', async () => {
    await host.command('on');
    for (const key of ['alt+s', 'alt+s', 'alt+s']) await host.pressKey(key);
    expect(host.voice.mutes).toEqual([true, false, true]);
    await host.command('unmute');
    await host.pressKey('alt+s');
    expect(host.voice.mutes).toEqual([true, false, true, false, true]);
  });

  it('uses the key chosen in settings, and names it above the prompt', async () => {
    await host.close();
    host = await startFakeHost({ settings: { muteKey: 'f8' } });
    await host.command('on');
    expect(host.ui.state).toBe('● listening   f8 mute · /voice off');
    await host.pressKey('alt+s'); // no longer the key
    await host.pressKey('f8');
    expect(host.voice.mutes).toEqual([true]);
    expect(host.ui.state).toBe('● muted   f8 to talk · /voice off');
  });

  it('keeps the usual key when the saved one is not a key name', async () => {
    await host.close();
    host = await startFakeHost({ settings: { muteKey: 7 } });
    await host.command('on');
    await host.pressKey('alt+s');
    expect(host.voice.mutes).toEqual([true]);
  });

  it('starts unmuted each time voice is turned on', async () => {
    await host.command('on');
    await host.pressKey('alt+s');
    await host.command('off');
    await host.command('on');
    expect(host.ui.state).toBe('● listening   alt+s mute · /voice off');
    await host.pressKey('alt+s');
    expect(host.voice.mutes).toEqual([true, true]);
  });

  it('says voice is off when there is nothing to mute', async () => {
    await host.pressKey('alt+s');
    await host.command('mute');
    expect(host.ui.notices).toEqual(Array(2).fill('Voice is off. Turn it on with /voice.'));
  });

  it('keeps the strip as it was when the microphone cannot be reached', async () => {
    await host.command('on');
    host.voice.ready = false;
    await host.command('mute');
    expect(host.ui.notices.at(-1)).toBe("Couldn't reach the microphone. Try again.");
    expect(host.ui.state).toBe('● listening   alt+s mute · /voice off');
  });
});
