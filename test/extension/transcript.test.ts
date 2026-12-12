import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Transcript } from '../../src/extension/transcript.ts';
import { type FakeHost, startFakeHost } from '../helpers/fake-host.ts';

describe('Transcript', () => {
  let transcript: Transcript;
  const event = (type: string, role: string, text: string) =>
    transcript.add({ t: '', ms: 0, type, role, text });
  beforeEach(() => {
    transcript = new Transcript();
  });

  it('shows words while they are spoken, then the finished sentence', () => {
    expect(event('turn.partial', 'user', ' Have a')).toBe(true);
    expect(transcript.render()).toEqual(['🎤 You: Have a']);
    event('turn.partial', 'user', ' Have a look');
    event('turn', 'user', ' Have a look');
    expect(transcript.render()).toEqual(['🎤 You: Have a look']);
  });

  it('keeps what one speaker says across a pause on one line', () => {
    event('turn', 'user', ' Have a look');
    event('turn', 'user', ' at this');
    expect(transcript.render()).toEqual(['🎤 You: Have a look at this']);
  });

  it('starts a new line when the other speaker talks', () => {
    event('turn', 'user', ' Hi');
    event('turn', 'assistant', ' Hello.');
    event('turn', 'user', ' Thanks');
    expect(transcript.render()).toEqual(['🎤 You: Hi', '🔊 Voice: Hello.', '🎤 You: Thanks']);
  });

  it('finishes the right line when both talk at once', () => {
    event('turn.partial', 'assistant', ' On');
    event('turn', 'user', ' Yeah');
    event('turn', 'assistant', ' On it.');
    expect(transcript.render()).toEqual(['🔊 Voice: On it.', '🎤 You: Yeah']);
  });

  it('keeps the last four lines', () => {
    for (const n of [1, 2, 3]) {
      event('turn', 'user', `question ${n}`);
      event('turn', 'assistant', `answer ${n}`);
    }
    expect(transcript.render()).toEqual([
      '🎤 You: question 2',
      '🔊 Voice: answer 2',
      '🎤 You: question 3',
      '🔊 Voice: answer 3',
    ]);
  });

  it('shows the end of a very long line', () => {
    event('turn', 'assistant', `${'word '.repeat(100)}end`);
    expect(transcript.render()[0]).toMatch(/^🔊 Voice: ….{240}$/);
    expect(transcript.render()[0]).toMatch(/word end$/);
  });

  it('ignores other events, other roles and silence', () => {
    expect(event('user.state', 'user', 'x')).toBe(false);
    expect(event('turn', 'system', 'x')).toBe(false);
    expect(event('turn', 'user', '  ')).toBe(false);
    expect(transcript.render()).toEqual([]);
  });
});

describe('the conversation above the prompt', () => {
  let host: FakeHost;
  beforeEach(async () => {
    host = await startFakeHost();
    await host.turnVoiceOn();
  });
  afterEach(() => host.close());

  it('follows the voice conversation and goes away when voice is turned off', async () => {
    host.saying('user', ' Have a');
    await vi.waitFor(() => expect(host.ui.widget).toEqual(['🎤 You: Have a']));
    host.say('user', ' Have a look');
    host.say('assistant', ' On it.');
    await vi.waitFor(() =>
      expect(host.ui.widget).toEqual(['🎤 You: Have a look', '🔊 Voice: On it.']),
    );
    await host.command('off');
    expect(host.ui.widget).toBeUndefined();
  });

  it('starts empty each time voice is turned on', async () => {
    host.say('user', ' Hello');
    await vi.waitFor(() => expect(host.ui.widget).toHaveLength(1));
    await host.command('off');
    await host.turnVoiceOn();
    host.say('assistant', ' Hi again.');
    await vi.waitFor(() => expect(host.ui.widget).toEqual(['🔊 Voice: Hi again.']));
  });
});
