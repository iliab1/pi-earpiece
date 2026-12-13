import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Paint, VoiceStrip, progressBar } from '../../src/extension/voice-strip.ts';
import { type FakeHost, startFakeHost } from '../helpers/fake-host.ts';

describe('VoiceStrip: the lines above the prompt', () => {
  let strip: VoiceStrip;
  const event = (type: string, data: object) => strip.handle({ t: '', ms: 0, type, ...data });
  const state = () => strip.render()[0];
  beforeEach(() => {
    strip = new VoiceStrip();
    strip.ready();
  });

  it('says voice is starting until the voice process is up', () => {
    expect(new VoiceStrip().render()).toEqual(['○ voice starting…   ']);
  });

  it('shows what is taking time before voice can start, then goes back to starting', () => {
    const starting = new VoiceStrip();
    starting.settingUp('downloading lk  50%');
    expect(starting.render()).toEqual(['○ downloading lk  50%   ']);
    starting.settingUp(undefined);
    expect(starting.render()).toEqual(['○ voice starting…   ']);
  });

  it('says it is listening, and how to mute and stop', () => {
    expect(state()).toBe('● listening   alt+s mute · /voice off');
  });

  it('follows who is speaking', () => {
    expect(event('user.state', { from: 'listening', to: 'speaking' })).toBe(true);
    expect(state()).toMatch(/^● hearing you/);
    event('user.state', { from: 'speaking', to: 'listening' });
    event('agent.state', { from: 'listening', to: 'speaking' });
    expect(state()).toMatch(/^● speaking/);
    event('agent.state', { from: 'speaking', to: 'listening' });
    expect(state()).toMatch(/^● listening/);
  });

  it('puts a permission question before everything else, muted or not', () => {
    strip.setQuestion({ text: 'may it run the command: git push?', how: 'say yes or no' });
    expect(state()).toBe('● may it run the command: git push?   say yes or no');
    strip.setMuted(true);
    event('agent.state', { from: 'listening', to: 'speaking' });
    expect(state()).toMatch(/^● may it run/);
    strip.setQuestion(undefined);
    expect(state()).toMatch(/^● muted/);
  });

  it('says the session is working while a run is going and nobody is speaking', () => {
    strip.setWorking(true);
    expect(state()).toMatch(/^● session working/);
    event('user.state', { from: 'listening', to: 'speaking' });
    expect(state()).toMatch(/^● hearing you/);
  });

  it('says muted above everything else, and how to talk again', () => {
    strip.setWorking(true);
    event('agent.state', { from: 'listening', to: 'speaking' });
    strip.setMuted(true);
    expect(state()).toBe('● muted   alt+s to talk · /voice off');
  });

  it('follows a mute made somewhere else', () => {
    expect(event('voice.muted', { muted: true })).toBe(true);
    expect(state()).toMatch(/^● muted/);
  });

  it('does not ask to be drawn again when nothing changed', () => {
    expect(event('user.state', { from: 'away', to: 'listening' })).toBe(false);
    expect(event('announcer.queued', {})).toBe(false);
  });

  it('shows the last thing each side said under the state', () => {
    event('turn', { role: 'user', text: ' Have a look' });
    event('turn.partial', { role: 'assistant', text: ' On' });
    expect(strip.render().slice(1)).toEqual(['you    Have a look', 'voice  On']);
  });

  it('keeps a long line to the width, showing its end', () => {
    event('turn', { role: 'assistant', text: `${'word '.repeat(100)}end` });
    const line = strip.render(undefined, 60)[1]!;
    expect(line.length).toBeLessThanOrEqual(60);
    expect(line).toMatch(/^voice {2}….*word end$/);
  });

  it('colours the state, and dims all but the latest line', () => {
    const paint: Paint = (tone, text) => `<${tone}>${text}</>`;
    event('turn', { role: 'user', text: 'Hi' });
    event('turn', { role: 'assistant', text: 'Hello.' });
    strip.setMuted(true);
    expect(strip.render(paint)).toEqual([
      '<error>● muted</>   <dim>alt+s to talk · /voice off</>',
      '<accent>you  </>  <dim>Hi</>',
      '<muted>voice</>  Hello.',
    ]);
  });
});

describe('progressBar', () => {
  it('fills with the download, and says how much of how much', () => {
    expect(progressBar(0, 38_000_000, 10)).toBe('░░░░░░░░░░  0%  0 of 38 MB');
    expect(progressBar(19_000_000, 38_000_000, 10)).toBe('█████░░░░░  50%  19 of 38 MB');
    expect(progressBar(38_000_000, 38_000_000, 10)).toBe('██████████  100%  38 of 38 MB');
  });

  it('shows only the amount when the total is not known', () => {
    expect(progressBar(12_400_000, 0)).toBe('12 MB');
  });
});

describe('the strip while voice is on', () => {
  let host: FakeHost;
  beforeEach(async () => {
    host = await startFakeHost();
    await host.turnVoiceOn();
  });
  afterEach(() => host.close());

  it('follows the voice conversation and goes away when voice is turned off', async () => {
    host.saying('user', ' Have a');
    await vi.waitFor(() => expect(host.ui.said).toEqual(['you    Have a']));
    host.say('user', ' Have a look');
    host.say('assistant', ' On it.');
    await vi.waitFor(() => expect(host.ui.said).toEqual(['you    Have a look', 'voice  On it.']));
    await host.command('off');
    expect(host.ui.widget).toBeUndefined();
  });

  it('starts empty each time voice is turned on', async () => {
    host.say('user', ' Hello');
    await vi.waitFor(() => expect(host.ui.said).toHaveLength(1));
    await host.command('off');
    await host.turnVoiceOn();
    host.say('assistant', ' Hi again.');
    await vi.waitFor(() => expect(host.ui.said).toEqual(['voice  Hi again.']));
  });

  it('says the session is working from the start of a run to its end', async () => {
    await host.emit('agent_start');
    expect(host.ui.state).toMatch(/^● session working/);
    await host.emit('agent_end', { messages: [] });
    expect(host.ui.state).toMatch(/^● listening/);
  });

  it('shows who is speaking', async () => {
    host.log.log('user.state', { from: 'listening', to: 'speaking' });
    await vi.waitFor(() => expect(host.ui.state).toMatch(/^● hearing you/));
  });
});
