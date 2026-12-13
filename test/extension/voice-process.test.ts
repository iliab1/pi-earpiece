import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StreamEntry } from '../../src/shared/protocol.ts';
import { type ApiServer, startApiServer } from '../../src/voice/api-server.ts';
import { EventLog } from '../../src/voice/event-log.ts';
import { HostBridge } from '../../src/voice/host-bridge.ts';
import { FakeVoice } from '../helpers/fake-host.ts';
import { tempHome } from '../helpers/home.ts';

// Joining a voice process that is already running. Starting one needs `lk` and a microphone.

let api: ApiServer;
let log: EventLog;
let voice: FakeVoice;
let seen: StreamEntry[];
let voiceProcess: import('../../src/extension/voice-process.ts').VoiceProcess;

beforeEach(async () => {
  const { voiceInfoFile } = tempHome();
  const { VoiceProcess } = await import('../../src/extension/voice-process.ts');
  log = new EventLog({ write: false });
  voice = new FakeVoice();
  api = await startApiServer({ voice, host: new HostBridge(log), log, infoPath: voiceInfoFile });
  seen = [];
  voiceProcess = new VoiceProcess((entry) => seen.push(entry));
});
afterEach(async () => {
  await voiceProcess.stop();
  await api.close();
  vi.unstubAllEnvs();
});

describe('consoleCommand: how the voice process is started', () => {
  it('leaves the devices to the system when none is chosen', async () => {
    const { consoleCommand } = await import('../../src/extension/voice-process.ts');
    expect(consoleCommand({ input: '', output: '', echoCancellation: true }, '/app/main.ts')).toBe(
      "cat | script -q /dev/null lk --legacy-auth agent console '/app/main.ts'",
    );
  });

  it('runs the lk this extension installed, wherever that is', async () => {
    const { consoleCommand } = await import('../../src/extension/voice-process.ts');
    expect(
      consoleCommand(
        { input: '', output: '', echoCancellation: true },
        'main.ts',
        '/my home/bin/lk',
      ),
    ).toBe("cat | script -q /dev/null '/my home/bin/lk' --legacy-auth agent console 'main.ts'");
  });

  it('names the chosen microphone and speakers, and turns echo cancellation off', async () => {
    const { consoleCommand } = await import('../../src/extension/voice-process.ts');
    expect(
      consoleCommand(
        { input: 'Desk Headset Microphone', output: "Ilia's AirPods", echoCancellation: false },
        '/app/main.ts',
      ),
    ).toBe(
      "cat | script -q /dev/null lk --legacy-auth agent console --input-device 'Desk Headset Microphone' --output-device 'Ilia'\\''s AirPods' --no-aec '/app/main.ts'",
    );
  });
});

describe('VoiceProcess, joining one that is running', () => {
  it('receives events from the moment it joins, not earlier ones', async () => {
    log.log('turn', { role: 'user', text: 'before', interrupted: false });
    const following = new Promise((resolve) => api.server.once('request', resolve));
    await voiceProcess.start();
    await following;
    await new Promise((resolve) => setTimeout(resolve, 50)); // the stream is registered
    log.log('turn', { role: 'user', text: 'after', interrupted: false });
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toMatchObject({ type: 'turn', text: 'after' });
  });

  it('calls the API with the token and resolves with the reply', async () => {
    await voiceProcess.start();
    expect(await voiceProcess.post('/voice/mute', { muted: true })).toEqual({
      ok: true,
      muted: true,
    });
    expect(voice.mutes).toEqual([true]);
  });

  it('leaves the voice process running when it stops following', async () => {
    await voiceProcess.start();
    await voiceProcess.stop();
    expect((await fetch(`http://127.0.0.1:${api.port}/health`)).ok).toBe(true);
  });

  it('says nothing more to a voice process it has stopped following', async () => {
    await voiceProcess.start();
    await voiceProcess.stop();
    expect(await voiceProcess.post('/voice/mute', { muted: true })).toBeUndefined();
    expect(voice.mutes).toEqual([]);
  });

  it('resolves with undefined when the voice process cannot be reached', async () => {
    await voiceProcess.start();
    await api.close();
    expect(await voiceProcess.post('/announce', { text: 'hi' })).toBeUndefined();
  });

  it('resolves with undefined before it has started', async () => {
    expect(await voiceProcess.post('/announce', { text: 'hi' })).toBeUndefined();
  });
});
