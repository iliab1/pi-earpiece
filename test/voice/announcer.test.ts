import { beforeEach, describe, expect, it } from 'vitest';
import { Announcer } from '../../src/voice/announcer.ts';

describe('Announcer', () => {
  let now: number;
  let spoken: string[];
  let events: string[];
  let announcer: Announcer;
  /** Let time pass, then give the announcer a chance to speak. */
  const wait = (ms: number) => {
    now += ms;
    announcer.tick();
  };

  beforeEach(() => {
    now = 100_000;
    spoken = [];
    events = [];
    announcer = new Announcer((text) => spoken.push(text), {
      now: () => now,
      autoTick: false,
      onEvent: (type, data) => events.push('reason' in data ? `held: ${data.reason}` : type),
    });
  });

  it('speaks straight away when nobody has been talking', () => {
    announcer.enqueue('announce', 'The tests pass.');
    expect(spoken).toEqual(['The tests pass.']);
    expect(announcer.pending()).toBe(0);
  });

  it('waits until the user has stopped and stayed quiet for 2.5 s', () => {
    announcer.setUserState('speaking');
    announcer.enqueue('announce', 'The tests pass.');
    wait(10_000);
    expect(spoken).toEqual([]);
    announcer.setUserState('listening');
    wait(2400);
    expect(spoken).toEqual([]);
    wait(100);
    expect(spoken).toEqual(['The tests pass.']);
    expect(events).toEqual([
      'queued',
      'held: user speaking',
      'held: waiting for a pause',
      'delivered',
    ]);
  });

  it('waits until the voice has finished speaking, and a moment more', () => {
    announcer.setAgentState('speaking');
    announcer.enqueue('announce', 'The tests pass.');
    wait(5000);
    announcer.setAgentState('listening');
    expect(spoken).toEqual([]);
    wait(800);
    expect(spoken).toEqual(['The tests pass.']);
  });

  it('needs a shorter pause for a question', () => {
    announcer.setUserState('speaking');
    announcer.setUserState('listening');
    announcer.enqueue('ask', 'May it run the migration?');
    wait(1200);
    expect(spoken).toEqual(['May it run the migration?']);
  });

  it('says news as earlier news when the user asked for something new before hearing it', () => {
    announcer.setUserState('speaking');
    announcer.enqueue('announce', 'Got it.');
    announcer.overtaken();
    announcer.overtaken(); // a second request does not say it twice
    announcer.setUserState('listening');
    wait(2500);
    expect(spoken).toEqual([
      "This came in before the user's latest request. Say it as earlier news, not as the answer to that request: Got it.",
    ]);
  });

  it('merges what queued up into one announcement, with questions last', () => {
    announcer.setUserState('speaking');
    announcer.enqueue('ask', 'May it push?');
    announcer.enqueue('announce', 'The tests pass.');
    announcer.setUserState('listening');
    wait(1200);
    expect(spoken).toEqual([
      'There are 2 updates; cover them together in two or three short sentences, questions last: (1) The tests pass. (2) May it push?',
    ]);
  });

  it('drops a queued item by its key before it is spoken', () => {
    announcer.setUserState('speaking');
    announcer.enqueue('ask', 'May it push?', 'permission-1');
    expect(announcer.drop('permission-1')).toBe(true);
    expect(announcer.drop('permission-1')).toBe(false);
    announcer.setUserState('listening');
    wait(5000);
    expect(spoken).toEqual([]);
  });

  it('says which keyed items an announcement carried, so an answer can be waited for', () => {
    const delivered: unknown[] = [];
    const keyed = new Announcer(() => {}, {
      now: () => now,
      autoTick: false,
      onEvent: (type, data) => type === 'delivered' && delivered.push(data),
    });
    keyed.enqueue('ask', 'May it push?', 'permission-1');
    expect(delivered).toMatchObject([{ keys: ['permission-1'] }]);
  });
});
