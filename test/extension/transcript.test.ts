import { beforeEach, describe, expect, it } from 'vitest';
import { Transcript } from '../../src/extension/transcript.ts';

describe('Transcript', () => {
  let transcript: Transcript;
  const event = (type: string, role: string, text: string) =>
    transcript.add({ t: '', ms: 0, type, role, text });
  /** The lines, as `who: words`. */
  const said = () => transcript.said().map((l) => `${l.role}: ${l.text}`);
  beforeEach(() => {
    transcript = new Transcript();
  });

  it('shows words while they are spoken, then the finished sentence', () => {
    expect(event('turn.partial', 'user', ' Have a')).toBe(true);
    expect(said()).toEqual(['user: Have a']);
    event('turn.partial', 'user', ' Have a look');
    event('turn', 'user', ' Have a look');
    expect(said()).toEqual(['user: Have a look']);
  });

  it('keeps what one speaker says across a pause on one line', () => {
    event('turn', 'user', ' Have a look');
    event('turn', 'user', ' at this');
    expect(said()).toEqual(['user: Have a look at this']);
  });

  it('starts a new line when the other speaker talks', () => {
    event('turn', 'user', ' Hi');
    event('turn', 'assistant', ' Hello.');
    event('turn', 'user', ' Thanks');
    expect(said()).toEqual(['assistant: Hello.', 'user: Thanks']);
  });

  it('finishes the right line when both talk at once', () => {
    event('turn.partial', 'assistant', ' On');
    event('turn', 'user', ' Yeah');
    event('turn', 'assistant', ' On it.');
    expect(said()).toEqual(['assistant: On it.', 'user: Yeah']);
  });

  it('keeps the last thing each side said', () => {
    for (const n of [1, 2, 3]) {
      event('turn', 'user', `question ${n}`);
      event('turn', 'assistant', `answer ${n}`);
    }
    expect(said()).toEqual(['user: question 3', 'assistant: answer 3']);
  });

  it('ignores other events, other roles and silence', () => {
    expect(event('user.state', 'user', 'x')).toBe(false);
    expect(event('turn', 'system', 'x')).toBe(false);
    expect(event('turn', 'user', '  ')).toBe(false);
    expect(said()).toEqual([]);
  });
});
