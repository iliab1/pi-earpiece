import { afterEach, describe, expect, it } from 'vitest';
import { HOSTS, type World, startWorld } from './world.ts';

// Starting and stopping the voice process itself: the extension runs `lk`, waits
// for the voice process to come up, and shuts it down. `lk` and the voice are
// stand-ins (see world.ts), so no microphone opens and nothing is paid for.
// The extension only starts a voice process on a Mac.

describe.each(HOSTS)('starting the voice process from $name', ({ name, there }) => {
  let world: World | undefined;
  afterEach(async () => {
    await world?.close();
    world = undefined;
  });
  const test = it.skipIf(!there || process.platform !== 'darwin');

  test('/voice starts it on the chosen devices, and /voice off stops it', async () => {
    world = await startWorld(name, {
      voiceRunning: false,
      settings: { input: 'Desk Headset Microphone', echoCancellation: 'off' },
    });
    await world.type('/voice');
    await world.sees('● listening', 30_000);
    expect(world.voiceProcessRunning()).toBe(true);
    expect(world.lkStartedWith()).toMatch(
      /^--legacy-auth agent console --input-device Desk Headset Microphone --no-aec \S*src\/voice\/main\.ts$/,
    );
    await world.type('/voice off');
    await world.seesNo('● listening');
    await world.until('the voice process to stop', () => !world!.voiceProcessRunning(), 15_000);
  });

  test('a chosen microphone that is unplugged stops voice from starting, by name', async () => {
    world = await startWorld(name, { voiceRunning: false, settings: { input: 'AirPods' } });
    await world.type('/voice');
    await world.sees('The microphone "AirPods" isn\'t connected');
    expect(world.lkStartedWith()).toBeUndefined();
    expect(world.screen()).not.toContain('● listening');
  });

  test('the voice process stops when the host is closed', async () => {
    world = await startWorld(name, { voiceRunning: false });
    await world.type('/voice');
    await world.sees('● listening', 30_000);
    await world.press('C-c', 'C-c', 'C-d');
    await world.until('the voice process to stop', () => !world!.voiceProcessRunning(), 20_000);
  });
});
