import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FakeHost, startFakeHost } from '../helpers/fake-host.ts';

let host: FakeHost;
beforeEach(async () => {
  host = await startFakeHost();
  await host.turnVoiceOn();
});
afterEach(() => host.close());

describe('a spoken request', () => {
  it('goes to the session as a 🎤 message, and the voice is told it was passed on', async () => {
    expect(await host.request('fix it')).toBe(
      'Passed that to the session. It is starting on it now.',
    );
    expect(host.sendUserMessage).toHaveBeenCalledWith('🎤 fix it', undefined);
  });

  it('is answered when the run starts, not when it ends (omp resolves only at the end)', async () => {
    host.sendUserMessage.mockImplementation(() => {
      setTimeout(() => void host.emit('agent_start'), 10);
      return new Promise(() => {}); // a run that is still going
    });
    const asked = Date.now();
    expect(await host.request('a long job')).toMatch(/starting on it now/);
    expect(Date.now() - asked).toBeLessThan(1000);
  });

  it('steers a run that is already going', async () => {
    await host.emit('agent_start');
    expect(await host.request('and no commits', 'continued')).toMatch(/middle of something/);
    expect(host.sendUserMessage).toHaveBeenLastCalledWith('🎤 and no commits', {
      deliverAs: 'steer',
    });
  });

  it('keeps speech that was not a request away from a session that is not working', async () => {
    host.say('user', 'One, two, three, four');
    expect(
      await host.request('One, two, three, four', 'continued', ['One, two, three, four']),
    ).toBe('');
    expect(host.sendUserMessage).not.toHaveBeenCalled();
    // it is still part of the conversation the session gets with the next request
    await vi.waitFor(() => expect(host.ui.said).toHaveLength(1));
    expect(await host.emit('before_agent_start', { prompt: '🎤 fix it' })).toMatchObject({
      message: { content: expect.stringMatching(/User: One, two, three, four$/) as unknown },
    });
  });

  it('passes on the rest of a sentence said just after a request, before the run has started', async () => {
    await host.request('fix the tags');
    await host.request('but keep the API', 'continued');
    expect(host.sendUserMessage).toHaveBeenLastCalledWith('🎤 but keep the API', undefined);
  });

  it('starts a new run once the last one has ended', async () => {
    await host.emit('agent_start');
    await host.emit('agent_end', { messages: [] });
    await host.request('next thing');
    expect(host.sendUserMessage).toHaveBeenLastCalledWith('🎤 next thing', undefined);
  });

  it('says only that it was sent when the session has not picked it up in time', async () => {
    host.sendUserMessage.mockReturnValue(new Promise(() => {}));
    const asked = Date.now();
    expect(await host.request('fix it')).toBe(
      "Sent that to the session, but it hasn't picked it up yet.",
    );
    // still within the 4 s the voice process waits
    expect(Date.now() - asked).toBeLessThan(3500);
  });
});

describe('a request the session refuses', () => {
  it('is reported to the voice straight away (Pi throws, omp rejects)', async () => {
    host.sendUserMessage.mockRejectedValue(new Error('no model selected'));
    expect(await host.request('fix it')).toBe(
      "Tell the user the coding session couldn't take that: no model selected",
    );
    host.sendUserMessage.mockImplementation(() => {
      throw new Error('session closed');
    });
    expect(await host.request('fix it')).toMatch(/couldn't take that: session closed/);
    expect(host.voice.announced).toEqual([]);
  });

  it('is announced if the refusal comes after the voice was already answered', async () => {
    let refuse!: (err: Error) => void;
    host.sendUserMessage.mockReturnValue(new Promise((_, reject) => (refuse = reject)));
    await host.request('fix it');
    refuse(new Error('no model selected'));
    await vi.waitFor(() =>
      expect(host.voice.announced).toEqual([
        "Tell the user the coding session couldn't take that: no model selected",
      ]),
    );
  });
});
