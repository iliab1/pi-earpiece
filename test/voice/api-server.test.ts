import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StreamEvent } from '../../src/shared/protocol.ts';
import { type ApiServer, startApiServer } from '../../src/voice/api-server.ts';
import { EventLog } from '../../src/voice/event-log.ts';
import { HostBridge } from '../../src/voice/host-bridge.ts';
import { FakeVoice } from '../helpers/fake-host.ts';

let api: ApiServer;
let voice: FakeVoice;
let host: HostBridge;
let log: EventLog;
let infoPath: string;

const url = (path: string) => `http://127.0.0.1:${api.port}${path}`;
const post = (path: string, body: unknown, token = api.token) =>
  fetch(url(path), {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(async () => {
  voice = new FakeVoice();
  log = new EventLog({ write: false });
  host = new HostBridge(log);
  infoPath = join(mkdtempSync(join(tmpdir(), 'pi-earpiece-')), 'voice.json');
  api = await startApiServer({ voice, host, log, infoPath });
});
afterEach(async () => {
  host.dispose();
  await api.close();
});

describe('the voice process’s local API', () => {
  it('writes its port and token to a private info file and removes it on close', async () => {
    const info = JSON.parse(readFileSync(infoPath, 'utf8'));
    expect(info).toMatchObject({ port: api.port, token: api.token, pid: process.pid });
    expect(statSync(infoPath).mode & 0o777).toBe(0o600);
    await api.close();
    expect(existsSync(infoPath)).toBe(false);
    api = await startApiServer({ voice, host, log }); // for afterEach
  });

  it('takes a permission question to ask, and takes it back', async () => {
    expect(
      (await post('/ask', { id: 'r1', text: ' May it push? ', answerable: true })).status,
    ).toBe(200);
    expect((await post('/ask', { id: 'r2', text: 'Waiting on screen.' })).status).toBe(200);
    expect(voice.asked).toEqual([
      { id: 'r1', text: 'May it push?', answerable: true },
      { id: 'r2', text: 'Waiting on screen.', answerable: false },
    ]);
    expect((await post('/ask', { text: 'no id' })).status).toBe(400);
    expect((await post('/ask', { id: 'r3', text: ' ' })).status).toBe(400);
    expect((await post('/ask/cancel', { id: 'r1' })).status).toBe(200);
    expect((await post('/ask/cancel', {})).status).toBe(400);
    expect(voice.cancelled).toEqual(['r1']);
  });

  it('needs the token everywhere except /health', async () => {
    expect((await fetch(url('/health'))).status).toBe(200);
    expect((await post('/announce', { text: 'hi' }, 'wrong')).status).toBe(401);
    expect(voice.announced).toEqual([]);
  });

  it('streams a spoken request as an event and passes the extension’s reply back', async () => {
    const stream = await fetch(url('/events?after=0'), {
      headers: { authorization: `Bearer ${api.token}` },
    });
    const reader = stream.body!.getReader();
    const reply = host.handleSpeech('fix the refund bug', 'request');
    let text = '';
    while (!text.includes('host.request'))
      text += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    const event = JSON.parse(
      text
        .split('\n')
        .find((l) => l.startsWith('data: '))!
        .slice(6),
    ) as StreamEvent;
    expect(event.entry).toMatchObject({
      type: 'host.request',
      kind: 'request',
      text: 'fix the refund bug',
    });

    expect(
      await (await post('/host/reply', { id: event.entry.id, reply: 'Passed along.' })).json(),
    ).toEqual({ ok: true });
    expect(await reply).toBe('Passed along.');
  });

  it('announces what it is given, trimmed', async () => {
    expect((await post('/announce', { text: ' The run finished. ' })).status).toBe(200);
    expect(voice.announced).toEqual(['The run finished.']);
    expect((await post('/announce', { text: '  ' })).status).toBe(400);
  });

  it('mutes and unmutes the microphone', async () => {
    expect(await (await post('/voice/mute', { muted: true })).json()).toEqual({
      ok: true,
      muted: true,
    });
    expect(voice.mutes).toEqual([true]);
    expect((await post('/voice/mute', { muted: 'yes' })).status).toBe(400);
  });

  it('gives text to the voice model in the mode asked for, as typed context by default', async () => {
    await post('/input', { text: 'TypeError: x is undefined' });
    await post('/input', { text: 'The session is in project shop.', mode: 'background' });
    expect(voice.heard).toEqual([
      'context: TypeError: x is undefined',
      'background: The session is in project shop.',
    ]);
    expect((await post('/input', { text: 'hi', mode: 'shout' })).status).toBe(400);
  });

  it('cuts input longer than the voice model takes', async () => {
    const res = await post('/input', { text: 'x'.repeat(5000) });
    expect(await res.json()).toMatchObject({ truncated: true });
    expect(voice.heard[0]).toMatch(/x …\[truncated\]$/);
    expect(voice.heard[0]!.length).toBeLessThan(1900);
  });

  it('answers 503 while the voice session is not ready', async () => {
    voice.ready = false;
    expect((await post('/voice/mute', { muted: false })).status).toBe(503);
    expect((await post('/input', { text: 'hi' })).status).toBe(503);
  });

  it('answers 404 for a route it does not have, and 400 for a body that is not JSON', async () => {
    expect((await post('/nope', {})).status).toBe(404);
    const res = await fetch(url('/announce'), {
      method: 'POST',
      headers: { authorization: `Bearer ${api.token}` },
      body: 'not json',
    });
    expect(res.status).toBe(400);
  });
});
