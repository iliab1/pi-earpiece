import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Conversation } from '../../src/extension/context.ts';
import { wrap } from '../../src/extension/session-message.ts';
import { type FakeHost, startFakeHost } from '../helpers/fake-host.ts';

describe('the spoken conversation as shown in the session', () => {
  let host: FakeHost;
  let message: string;
  beforeEach(async () => {
    host = await startFakeHost();
    const conversation = new Conversation();
    conversation.add('user', 'Why is checkout slow?');
    conversation.add('assistant', 'Want me to have the session look?');
    message = conversation.take();
  });
  afterEach(() => host.close());

  it('is one line until it is expanded, without the explanation for the model', () => {
    expect(host.shows(message)).toEqual([
      '  voice  2 lines of the conversation shared with the session',
    ]);
  });

  it('is what each side said when expanded', () => {
    expect(host.shows(message, true)).toEqual([
      '  voice  2 lines of the conversation shared with the session',
      '    you    Why is checkout slow?',
      '    voice  Want me to have the session look?',
    ]);
  });

  it('wraps long speech to the width', () => {
    const lines = host.shows(message, true, 34);
    expect(lines.slice(2)).toEqual(['    voice  Want me to have the', '           session look?']);
  });

  it('says so when the session was only told how voice works', () => {
    const conversation = new Conversation();
    conversation.requested([]);
    expect(host.shows(conversation.take())).toEqual([
      '  voice  the session was told how voice works',
    ]);
  });
});

describe('wrap', () => {
  it('breaks at spaces, and inside a word only when it is longer than a line', () => {
    expect(wrap('one two three', 7)).toEqual(['one two', 'three']);
    expect(wrap('abcdefghij k', 4)).toEqual(['abcd', 'efgh', 'ij k']);
    expect(wrap('', 10)).toEqual([]);
  });
});
