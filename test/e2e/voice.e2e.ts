import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HOSTS, type World, startWorld } from './world.ts';

// One voice conversation from start to finish, as the user sees it in the terminal
// and as the voice and the model see it. The tests of a host run in order and
// build on each other, like the conversation does.

const LISTENING = '● listening';

describe.each(HOSTS)('a voice conversation in $name', ({ name, there }) => {
  let world: World;
  beforeAll(async () => {
    if (there) world = await startWorld(name);
  });
  afterAll(() => world?.close());
  const test = it.skipIf(!there);

  test('/voice turns voice on: the strip says it is listening, and how to mute', async () => {
    await world.type('/voice');
    await world.sees(`${LISTENING}   alt+s mute · /voice off`);
  });

  test('the voice is told what project the session is in', async () => {
    await world.until('the brief', () =>
      world.voice.heard.find((h) => h.startsWith('background:') && h.includes('"work"')),
    );
  });

  test('the strip follows who is speaking, word by word', async () => {
    world.log.log('user.state', { from: 'listening', to: 'speaking' });
    world.saying('user', ' Why is checkout');
    await world.sees('● hearing you');
    await world.sees('you    Why is checkout');
    world.says('user', ' Why is checkout slow?');
    world.log.log('user.state', { from: 'speaking', to: 'listening' });
    world.log.log('agent.state', { from: 'listening', to: 'speaking' });
    world.saying('assistant', ' Want me to');
    await world.sees('● speaking');
    world.says('assistant', ' Want me to have the session look?');
    world.log.log('agent.state', { from: 'speaking', to: 'listening' });
    await world.sees(LISTENING);
    await world.sees('voice  Want me to have the session look?');
  });

  test('a spoken request goes to the session as a 🎤 message, with the conversation before it', async () => {
    world.says('user', ' Yeah, do that');
    const reply = await world.asks('Yeah, do that', 'request', [' Yeah, do that']);
    expect(reply).toMatch(/Passed that to the session|Sent that to the session/);
    await world.sees('🎤 Yeah, do that');
    await world.sees('2 lines of the conversation shared with the session');
    const prompt = await world.asked('🎤 Yeah, do that');
    expect(prompt).toContain('User: Why is checkout slow?');
    expect(prompt).toContain('Voice assistant: Want me to have the session look?');
    // the words of the request are not in the conversation a second time
    expect(prompt.match(/Yeah, do that/g)).toHaveLength(1);
  });

  test('the voice is told what the session answered, to say in a sentence or two', async () => {
    await world.until('the announcement', () => world.voice.announced.length === 1);
    expect(world.voice.announced[0]).toMatch(/^In one or two short sentences/);
    expect(world.voice.announced[0]).toMatch(/Reply \d+: fixed the refund bug\.$/);
    await world.sees(/Reply \d+: fixed the refund bug\./);
  });

  test('something typed reaches the session, and the voice is told about it', async () => {
    await world.type('check the cart too');
    await world.asked('check the cart too');
    await world.until('the voice to hear of it', () =>
      world.voice.heard.find((h) => h.includes('The user typed this') && h.includes('cart too')),
    );
    await world.until('the announcement', () => world.voice.announced.length === 2);
  });

  test('speech during a run steers it, and the strip says the session is working', async () => {
    world.setModel('slow');
    await world.asks('now the checkout page');
    await world.sees('● session working');
    const reply = await world.asks("and don't commit", 'continued');
    expect(reply).toMatch(/in the middle of something/);
    world.setModel('ok');
    await world.asked("🎤 and don't commit");
    await world.sees(LISTENING, 30_000);
  });

  test('speech that is not a request stays out of a session that is not working', async () => {
    // more than the few seconds in which speech still counts as the end of a request
    await new Promise((r) => setTimeout(r, 5500));
    world.says('user', ' One, two, three, four');
    expect(await world.asks('One, two, three, four', 'continued', ['One, two, three, four'])).toBe(
      '',
    );
    await new Promise((r) => setTimeout(r, 1500));
    expect(world.prompts.join('\n')).not.toContain('One, two, three');
    expect(world.screen()).not.toContain('🎤 One, two, three, four');
  });

  test('a run that fails is said to have failed', async () => {
    const before = world.voice.announced.length;
    world.setModel('error');
    await world.asks('try again');
    await world.until(
      'the failure to be announced',
      () => world.voice.announced.slice(before).find((a) => /hit an error and stopped/.test(a)),
      45_000,
    );
    world.setModel('ok');
  });

  test('the mute key mutes and unmutes, and the strip shows it', async () => {
    await world.press('M-s');
    await world.sees('● muted   alt+s to talk');
    expect(world.voice.mutes).toEqual([true]);
    await world.press('M-s');
    await world.sees(LISTENING);
    expect(world.voice.mutes).toEqual([true, false]);
  });

  test('/voice mute and /voice unmute do the same', async () => {
    await world.type('/voice mute');
    await world.sees('● muted');
    await world.type('/voice unmute');
    await world.sees(LISTENING);
    expect(world.voice.mutes).toEqual([true, false, true, false]);
  });

  test('/voice settings saves a voice picked from the list', async () => {
    await world.type('/voice settings');
    await world.sees('Voice: marin');
    await world.sees('Mute key: alt+s');
    await world.press('Enter'); // Voice, the first row
    await world.sees('cedar');
    await world.press('Down', 'Enter'); // cedar, the second voice
    await world.sees('Voice: cedar');
    await world.press('Escape');
    await world.sees('Saved. Turn voice off and on with /voice to use it.');
    expect(world.settings()).toEqual({ voice: 'cedar' });
  });

  test('/voice settings lists the microphones that are connected', async () => {
    await world.type('/voice settings');
    await world.sees('Microphone: system default');
    await world.press('Down', 'Down', 'Enter'); // Microphone, the third row
    await world.sees('Desk Headset Microphone');
    await world.sees('MacBook Pro Microphone');
    await world.press('Down', 'Enter'); // the headset, after "system default"
    await world.sees('Microphone: Desk Headset Microphone');
    await world.press('Escape');
    expect(world.settings()).toEqual({ voice: 'cedar', input: 'Desk Headset Microphone' });
  });

  test('an OpenAI error that waiting cannot fix is shown, and voice turns off', async () => {
    world.log.log('voice.error', {
      code: 'insufficient_quota',
      message: 'You have no credits remaining.',
    });
    await world.sees('Voice stopped: You have no credits remaining.');
    await world.seesNo(LISTENING);
  });

  test('/voice turns it on again, and /voice off turns it off for good', async () => {
    await world.type('/voice');
    await world.sees(LISTENING);
    await world.type('/voice off');
    await world.seesNo(LISTENING);
    void world.asks('is anyone there');
    await new Promise((r) => setTimeout(r, 1500));
    expect(world.prompts.join('\n')).not.toContain('is anyone there');
  });
});
