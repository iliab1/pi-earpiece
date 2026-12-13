import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FakeHost, startFakeHost } from './helpers/fake-host.ts';

let host: FakeHost;
beforeEach(async () => {
  host = await startFakeHost();
  await host.turnVoiceOn();
  host.ui.notices = [];
});
afterEach(() => host.close());

const fails = (code: string, message: string) => host.log.log('voice.error', { code, message });

describe('when OpenAI refuses the voice session', () => {
  it('shows the reason once, however often it is retried', async () => {
    fails('server_error', 'Try again.');
    fails('server_error', 'Try again.');
    host.say('user', 'hello'); // so we know the errors before it were handled
    await vi.waitFor(() => expect(host.ui.said).toEqual(['you    hello']));
    expect(host.ui.notices).toEqual(['Voice problem: Try again.']);
    expect(host.ui.state).toBe('● listening   alt+s mute · /voice off');
  });

  it.each(['credit_balance_exhausted', 'insufficient_quota', 'invalid_api_key'])(
    'turns voice off for %s, which waiting cannot fix',
    async (code) => {
      fails(code, 'You have no credits remaining.');
      await vi.waitFor(() => expect(host.ui.widget).toBeUndefined());
      expect(host.ui.notices).toEqual(['Voice stopped: You have no credits remaining.']);
      await host.command('mute');
      expect(host.ui.notices.at(-1)).toBe('Voice is off. Turn it on with /voice.');
    },
  );
});

describe('when the session closes', () => {
  it('turns voice off', async () => {
    host.say('user', 'hello');
    await vi.waitFor(() => expect(host.ui.said).toHaveLength(1));
    await host.emit('session_shutdown');
    expect(host.ui.widget).toBeUndefined();
    expect(host.ui.widget).toBeUndefined();
  });
});
