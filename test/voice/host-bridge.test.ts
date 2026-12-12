import { describe, expect, it } from 'vitest';
import { EventLog } from '../../src/voice/event-log.ts';
import { HostBridge } from '../../src/voice/host-bridge.ts';

const quietLog = () => new EventLog({ write: false });

describe('HostBridge', () => {
  it('publishes the spoken words as an event and resolves with the extension’s reply', async () => {
    const log = quietLog();
    const host = new HostBridge(log);
    const reply = host.handleSpeech('fix the refund bug', 'request', ['fix the refund bug']);
    const entry = log.entries.find((e) => e.type === 'host.request')!;
    expect(entry).toMatchObject({
      kind: 'request',
      text: 'fix the refund bug',
      covers: ['fix the refund bug'],
    });
    expect(host.reply(String(entry.id), 'Passed along.')).toBe(true);
    expect(await reply).toBe('Passed along.');
  });

  it('turns down a reply that is late, repeated or unknown', async () => {
    const log = quietLog();
    const host = new HostBridge(log, { timeoutMs: 10 });
    await host.handleSpeech('hello', 'request');
    const { id } = log.entries.find((e) => e.type === 'host.request')!;
    expect(host.reply(String(id), 'too late')).toBe(false);
    expect(host.reply('no-such-id', 'hi')).toBe(false);
  });

  it('answers what is still waiting when it shuts down', async () => {
    const host = new HostBridge(quietLog());
    const reply = host.handleSpeech('hello', 'request');
    host.dispose();
    expect(await reply).toMatch(/isn't connected/);
  });

  it('says the session is not connected when nothing answers in time', async () => {
    const host = new HostBridge(quietLog(), { timeoutMs: 10 });
    expect(await host.handleSpeech('hello', 'request')).toMatch(/isn't connected/);
  });
});
