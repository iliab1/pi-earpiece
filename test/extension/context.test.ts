import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Conversation,
  lastAssistantText,
  runOutcome,
  sessionBrief,
} from '../../src/extension/context.ts';
import { type FakeHost, startFakeHost } from '../helpers/fake-host.ts';

const SAID = 'Said in the voice conversation since your last message';

describe('Conversation: what the session is told', () => {
  let conversation: Conversation;
  beforeEach(() => {
    conversation = new Conversation();
  });

  it('has nothing to tell before anything is said', () => {
    expect(conversation.take()).toBe('');
  });

  it('gives both sides of what was said, once', () => {
    conversation.add('user', ' Hey');
    conversation.add('assistant', ' Want me to start with the tests?');
    expect(conversation.take()).toMatch(
      /separate message\):\nUser: Hey\nVoice assistant: Want me to start with the tests\?$/,
    );
    expect(conversation.take()).toBe('');
  });

  it('joins what one speaker says in a row', () => {
    conversation.add('user', ' Have a look');
    conversation.add('user', ' at this');
    expect(conversation.take()).toMatch(/\nUser: Have a look at this$/);
  });

  it('explains voice the first time, and again after voice is turned back on', () => {
    conversation.add('user', 'hello');
    expect(conversation.take()).toMatch(/^The user is talking to you through a voice assistant/);
    conversation.add('user', 'more');
    expect(conversation.take()).toMatch(new RegExp(`^${SAID}`));
    conversation.voiceOn();
    conversation.add('user', 'back again');
    expect(conversation.take()).toMatch(/^The user is talking to you through a voice assistant/);
  });

  it("tells the session that 🎤 is the user's mark, not its own", () => {
    conversation.add('user', 'hello');
    expect(conversation.take()).toMatch(/never start a message of your own with it/);
  });

  it('explains voice on a first request even if nothing else was said', () => {
    conversation.requested(['fix the bug']);
    expect(conversation.take()).toMatch(/^The user is talking.*of your own with it\.$/);
  });

  it('leaves out the utterances the request carried, heard before it or just after', () => {
    conversation.add('user', ' Hey');
    conversation.add('user', ' Yeah,');
    conversation.requested([' Yeah,']);
    conversation.add('user', ' do that', ' do that');
    expect(conversation.take()).toMatch(/\nUser: Hey$/);
  });

  it('keeps the rest of an utterance the request only half carried', () => {
    conversation.add('user', 'Fix the tags, but keep the API', 'Fix the tags');
    expect(conversation.take()).toMatch(/\nUser: but keep the API$/);
  });

  it('keeps the same words when they are said again later', () => {
    conversation.requested(['Yeah, do that']);
    conversation.take();
    conversation.add('user', 'do that');
    expect(conversation.take()).toMatch(/\nUser: do that$/);
  });

  it('leaves out the rest of a half-carried utterance once that is passed on too', () => {
    conversation.add('user', 'Fix the tags, but keep the API', 'Fix the tags');
    conversation.requested(['but keep the API']);
    expect(conversation.take()).not.toMatch(/keep the API/);
  });

  it('leaves out an utterance that began with the full stop of the one before', () => {
    conversation.add('user', 'Oh');
    conversation.add('user', '. Yeah and no commits yet');
    conversation.requested(['Oh', 'Yeah and no commits yet']);
    expect(conversation.take()).not.toMatch(/commits/);
  });

  it('leaves out only what the user said, and only as often as it was carried', () => {
    conversation.add('user', 'Yes.');
    conversation.add('assistant', 'Yes.');
    conversation.add('user', 'Yes.');
    conversation.requested(['Yes.']);
    expect(conversation.take()).toMatch(/\nUser: Yes\.\nVoice assistant: Yes\.$/);
  });

  it('keeps words a request did not carry, however alike they are', () => {
    conversation.add('user', 'um');
    conversation.requested(['sum the totals']);
    expect(conversation.take()).toMatch(/\nUser: um$/);
  });

  it('keeps the end of a very long conversation', () => {
    conversation.add('assistant', `${'word '.repeat(1000)}end`);
    const told = conversation.take();
    expect(told.length).toBeLessThan(3600);
    expect(told).toMatch(/…[^…]*word end$/);
  });

  it('ignores silence and speakers it does not know', () => {
    conversation.add('user', '   ');
    conversation.add('system', 'x');
    expect(conversation.take()).toBe('');
  });
});

describe('sessionBrief: what the voice is told when it starts', () => {
  it('names the project and the latest messages', () => {
    const brief = sessionBrief('/work/shop', [
      { role: 'user', content: 'why is checkout slow?' },
      { role: 'toolResult', content: 'rows: 9000' },
      { role: 'assistant', content: [{ type: 'text', text: 'The cart query has no index.' }] },
    ]);
    expect(brief).toMatch(/project "shop"/);
    expect(brief).toMatch(
      /\nUser: why is checkout slow\?\nSession: The cart query has no index\.$/,
    );
  });

  it('says so when the session is new', () => {
    expect(sessionBrief('/work/shop', [])).toMatch(/Nothing has been said in it yet\.$/);
  });

  it('keeps the last six messages and shortens long ones', () => {
    const messages = Array.from({ length: 8 }, (_, n) => ({
      role: 'user',
      content: `message ${n} ${'x'.repeat(400)}`,
    }));
    const brief = sessionBrief('/work/shop', messages);
    expect(brief.match(/User: message/g)).toHaveLength(6);
    expect(brief).not.toMatch(/message 1 /);
    expect(brief.length).toBeLessThan(1800); // what the voice API takes in one go
  });
});

describe('runOutcome: what the voice is told when a run ends', () => {
  it('passes on what the session said last', () => {
    expect(
      runOutcome([{ role: 'assistant', content: [{ type: 'text', text: 'All tests pass.' }] }]),
    ).toBe(
      'In one or two short sentences and in your own words, giving the outcome and leaving out the details (they are on the screen, which you need not mention), tell the user what the coding session just reported: All tests pass.',
    );
  });

  it('passes on everything the session wrote in the run, not only its last remark', () => {
    const outcome = runOutcome([
      { role: 'user', content: '🎤 fix both' },
      { role: 'assistant', content: 'Fixed both issues. Tests now pass.' },
      { role: 'user', content: '🎤 one two three' },
      { role: 'assistant', content: 'I am here. No changes made.' },
    ]);
    expect(outcome).toMatch(/reported in the messages of this run \(what it did matters more/);
    expect(outcome).toMatch(
      /: Fixed both issues\. Tests now pass\.\n\nI am here\. No changes made\.$/,
    );
    expect(outcome).not.toMatch(/one two three/);
  });

  it('drops a 🎤 the session put on its own message', () => {
    expect(runOutcome([{ role: 'assistant', content: '🎤 All tests pass.' }])).toMatch(
      /reported: All tests pass\.$/,
    );
  });

  it('says the run failed, and why', () => {
    expect(
      runOutcome([
        { role: 'assistant', content: [], stopReason: 'error', errorMessage: '401 key expired' },
      ]),
    ).toMatch(/hit an error and stopped.*: 401 key expired$/);
  });

  it('has nothing to say when the session said nothing', () => {
    expect(runOutcome([{ role: 'user', content: 'hi' }])).toBe('');
    expect(runOutcome([])).toBe('');
  });

  it('cuts a long report to what the voice model takes', () => {
    const outcome = runOutcome([{ role: 'assistant', content: 'x'.repeat(5000) }]);
    expect(outcome.length).toBeLessThan(1400);
  });

  it('passes on the end of a long report, where the conclusion is', () => {
    const report = `${'I looked at a file. '.repeat(200)}\n\nTwo findings. Both are fixed.`;
    const outcome = runOutcome([{ role: 'assistant', content: report }]);
    expect(outcome).toMatch(/Two findings\. Both are fixed\.$/);
    expect(outcome).toMatch(/the end of a longer message/);
  });

  it('starts the part it passes on at a paragraph, not mid-word', () => {
    const report = `${'x'.repeat(3000)}\n\nFirst.\n\n${'Then more. '.repeat(60)}`;
    expect(runOutcome([{ role: 'assistant', content: report }])).toMatch(/: (First|Then more)\./);
  });
});

describe('lastAssistantText', () => {
  it('takes the text of the last assistant message, without tool calls', () => {
    expect(
      lastAssistantText([
        { role: 'assistant', content: [{ type: 'text', text: 'Looking.' }] },
        { role: 'toolResult', content: 'ok' },
        {
          role: 'assistant',
          content: [{ type: 'toolCall' }, { type: 'text', text: 'Fixed the refund check.' }],
        },
        { role: 'user', content: 'thanks' },
      ]),
    ).toBe('Fixed the refund check.');
  });

  it('reads content given as a plain string, and copes with no messages', () => {
    expect(lastAssistantText([{ role: 'assistant', content: 'plain string' }])).toBe(
      'plain string',
    );
    expect(lastAssistantText([])).toBe('');
  });
});

describe('context shared while voice is on', () => {
  let host: FakeHost;
  /** A run starts; resolves with what the extension adds to the session's context. */
  const runStarts = async (prompt: string) =>
    ((await host.emit('before_agent_start', { prompt })) as { message?: { content: string } })
      ?.message?.content;
  const heardByExtension = (lines: number) =>
    vi.waitFor(() => expect(host.ui.said).toHaveLength(lines));

  beforeEach(async () => {
    host = await startFakeHost();
    host.session.push(
      { role: 'user', content: 'why is checkout slow?' },
      { role: 'assistant', content: [{ type: 'text', text: 'The cart query has no index.' }] },
    );
    await host.turnVoiceOn();
  });
  afterEach(() => host.close());

  it('tells the voice what the session was doing', async () => {
    await vi.waitFor(() => expect(host.voice.heard).toHaveLength(1));
    expect(host.voice.heard[0]).toMatch(/^background: .*project "shop"/);
    expect(host.voice.heard[0]).toMatch(/Session: The cart query has no index\.$/);
  });

  it('gives a spoken request’s run the conversation that led to it', async () => {
    host.say('assistant', ' Want me to start with the tests?');
    host.say('user', ' Yeah,');
    await heardByExtension(2);
    void host.request('Yeah, do that', 'request', [' Yeah,']);
    await vi.waitFor(() => expect(host.sendUserMessage).toHaveBeenCalled());
    expect(await runStarts('🎤 Yeah, do that')).toMatch(
      /\nVoice assistant: Want me to start with the tests\?$/,
    );
    expect(await runStarts('🎤 thanks')).toBeUndefined(); // nothing new since
  });

  it('gives a typed message’s run the conversation too, and tells the voice what was typed', async () => {
    host.say('user', ' never mind the tests');
    await heardByExtension(1);
    expect(await runStarts('run the linter')).toMatch(/\nUser: never mind the tests$/);
    await vi.waitFor(() =>
      expect(host.voice.heard.at(-1)).toBe(
        'background: The user typed this to the coding session: run the linter',
      ),
    );
  });

  it('does not tell the voice about its own requests', async () => {
    await vi.waitFor(() => expect(host.voice.heard).toHaveLength(1));
    await runStarts('🎤 fix it');
    expect(host.voice.heard).toHaveLength(1);
  });

  it('steers the conversation into a run that is already going', async () => {
    await host.emit('agent_start');
    host.say('assistant', ' Should I also update the docs?');
    await heardByExtension(1);
    await host.request('yes please');
    expect(host.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        customType: 'earpiece',
        content: expect.stringMatching(/\nVoice assistant: Should I also update the docs\?$/),
      }),
      { deliverAs: 'steer' },
    );
  });

  it('announces what a run reported, but only while voice is on', async () => {
    const messages = [{ role: 'assistant', content: 'Done.' }];
    await host.emit('agent_end', { messages });
    await vi.waitFor(() => expect(host.voice.announced).toHaveLength(1));
    expect(host.voice.announced[0]).toMatch(/just reported: Done\.$/);
    await host.command('off');
    await host.emit('agent_end', { messages });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(host.voice.announced).toHaveLength(1);
  });
});
