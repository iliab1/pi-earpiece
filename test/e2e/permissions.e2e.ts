import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HOSTS, REPO, type World, startWorld } from './world.ts';

// Permission questions by voice, with the real @gotgenes/pi-permission-system
// loaded beside the extension. It supports Pi only, so this runs in Pi only.
// The model calls bash when it is asked to "run `a command`".

const CONFIG = '.pi/agent/extensions/pi-permission-system/config.json';

const pi = HOSTS.find((h) => h.name === 'pi')!;

describe.skipIf(!pi.there)('permission questions by voice, in pi', () => {
  let world: World;
  beforeAll(async () => {
    world = await startWorld('pi', {
      extensions: [`${REPO}/node_modules/@gotgenes/pi-permission-system/src/index.ts`],
      files: {
        [CONFIG]: JSON.stringify({ permission: { '*': 'ask' } }),
      },
    });
    await world.type('/voice');
    await world.sees('● listening');
  });
  afterAll(() => world?.close());

  /** The question the voice was last asked to put to the user. */
  const question = (about: string) =>
    world.until(`a question about "${about}"`, () =>
      world.voice.asked.find((asked) => asked.text.includes(about)),
    );

  it('by default the question is on screen, and the voice says it is waiting there', async () => {
    await world.type('run `echo on-screen`');
    const asked = await question('echo on-screen');
    expect(asked.answerable).toBe(false);
    expect(asked.text).toContain('on screen');
    await world.sees('● it wants to run the command: echo on-screen   answer on screen');
    await world.sees('Permission Required');
    await world.press('Enter');
    await world.sees('The command said: on-screen');
    await world.sees('● listening');
    expect(world.voice.cancelled).toContain(asked.id);
  });

  it('/voice settings turns spoken answers on, and adds earpiece to the permission extension’s chain', async () => {
    await world.type('/voice settings');
    await world.sees('Permission questions: say');
    await world.press('Down', 'Down', 'Down', 'Down', 'Down', 'Down', 'Enter');
    await world.sees('answer (the voice asks, and you say yes or no)');
    await world.press('Down', 'Enter');
    await world.sees('Add it to');
    await world.press('Enter');
    await world.sees('Permission questions: answer');
    await world.press('Escape');
    expect(JSON.parse(readFileSync(join(world.home, CONFIG), 'utf8'))).toEqual({
      permission: { '*': 'ask' },
      authorizerChain: ['earpiece'],
    });
  });

  it('asks aloud, and a spoken yes lets the command run', async () => {
    await world.type('run `echo spoken-yes`');
    const asked = await question('echo spoken-yes');
    expect(asked.answerable).toBe(true);
    await world.sees('● may it run the command: echo spoken-yes?   say yes or no');
    world.log.log('permission.answer', { id: asked.id, answer: 'yes' });
    await world.sees('The command said: spoken-yes');
    await world.sees('● listening');
    expect(world.voice.cancelled).toContain(asked.id);
  });

  it('a spoken no stops the command, and the session is told why', async () => {
    await world.type('run `echo spoken-no`');
    const asked = await question('echo spoken-no');
    world.log.log('permission.answer', { id: asked.id, answer: 'no' });
    await world.sees(/The command said:[^]*said no, by voice/);
    expect(world.screen()).not.toContain('The command said: spoken-no');
  });

  it('muted, the question goes to the screen: the user could not answer aloud', async () => {
    await world.press('M-s');
    await world.sees('● muted');
    await world.type('run `echo while-muted`');
    const asked = await question('echo while-muted');
    expect(asked.answerable).toBe(false);
    expect(asked.text).toContain('on screen');
    await world.sees('● it wants to run the command: echo while-muted   answer on screen');
    await world.sees('Permission Required');
    await world.press('Enter');
    await world.sees('The command said: while-muted');
    await world.sees('● muted');
    expect(world.voice.cancelled).toContain(asked.id);
  });
});
