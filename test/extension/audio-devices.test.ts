import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEVICE_TABLE, fakeLk } from '../helpers/fake-lk.ts';
import { tempHome } from '../helpers/home.ts';

let audio: typeof import('../../src/extension/audio-devices.ts');
let settings: typeof import('../../src/shared/settings.ts');

beforeEach(async () => {
  tempHome();
  audio = await import('../../src/extension/audio-devices.ts');
  settings = await import('../../src/shared/settings.ts');
});
afterEach(() => vi.unstubAllEnvs());

describe('parseDevices: the table lk prints', () => {
  it('sorts the names into microphones and speakers, a device that is both into each', () => {
    expect(audio.parseDevices(DEVICE_TABLE)).toEqual({
      input: ['Desk Headset Microphone', 'BlackHole 2ch', 'MacBook Pro Microphone'],
      output: ['BlackHole 2ch', 'MacBook Pro Speakers', 'Desk Headset'],
    });
  });

  it('finds nothing in text that is not the table', () => {
    expect(audio.parseDevices('Tip: run lk skills install\n')).toEqual({ input: [], output: [] });
  });
});

describe('listDevices', () => {
  it('asks lk which devices are connected', async () => {
    fakeLk();
    expect((await audio.listDevices()).output).toContain('Desk Headset');
  });

  it('says so when lk fails', async () => {
    fakeLk(null);
    await expect(audio.listDevices()).rejects.toThrow(/Couldn't list the audio devices/);
  });
});

describe('chosenAudio: what the voice process is started with', () => {
  it('is the system default with echo cancellation, without asking lk, when nothing is chosen', async () => {
    fakeLk(null);
    expect(await audio.chosenAudio()).toEqual({ input: '', output: '', echoCancellation: true });
  });

  it('is the saved microphone and speakers', async () => {
    fakeLk();
    settings.saveSetting('input', 'Desk Headset Microphone');
    settings.saveSetting('output', 'Desk Headset');
    settings.saveSetting('echoCancellation', 'off');
    expect(await audio.chosenAudio()).toEqual({
      input: 'Desk Headset Microphone',
      output: 'Desk Headset',
      echoCancellation: false,
    });
  });

  it('refuses a microphone that is not connected, and names it', async () => {
    fakeLk();
    settings.saveSetting('input', 'AirPods');
    await expect(audio.chosenAudio()).rejects.toThrow(
      'The microphone "AirPods" isn\'t connected. Choose one in /voice settings.',
    );
  });

  it('refuses speakers that are not connected', async () => {
    fakeLk();
    settings.saveSetting('output', 'Desk Headset Microphone'); // a microphone, not speakers
    await expect(audio.chosenAudio()).rejects.toThrow(/speakers "Desk Headset Microphone"/);
  });
});
