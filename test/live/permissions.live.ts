import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HOSTS, REPO, type World, startWorld } from '../e2e/world.ts';

// A real voice conversation about permission, end to end: macOS speaks into a
// virtual microphone, the real voice process (lk, GPT-Live) hears it and hands the
// request to the real Pi, the real permission extension asks, and a spoken yes or
// no decides. Only the coding model is a stand-in: it runs `echo ran-the-tests`
// for any spoken request.
//
// It costs money (a minute or two of the OpenAI realtime API) and is heard on the
// speakers. It needs a Mac, tmux, the virtual audio device BlackHole 2ch
// (`brew install blackhole-2ch`) and an OpenAI key in ~/.pi-earpiece/.env.

const MICROPHONE = 'BlackHole 2ch';
const KEY_FILE = join(homedir(), '.pi-earpiece', '.env');
const CONFIG = '.pi/agent/extensions/pi-permission-system/config.json';
const COMMAND = 'echo ran-the-tests';
const LAST_RUN = join(tmpdir(), 'pi-earpiece-live-last-run.jsonl');

const pi = HOSTS.find((h) => h.name === 'pi')!;
const virtualMicrophone = () => {
  if (process.platform !== 'darwin') return false;
  const { stdout, stderr } = spawnSync('say', ['-a', '?'], { encoding: 'utf8' });
  return `${stdout}${stderr}`.includes(MICROPHONE);
};
const missing = !pi.there
  ? 'tmux'
  : !virtualMicrophone()
    ? `the audio device ${MICROPHONE}`
    : !existsSync(KEY_FILE)
      ? KEY_FILE
      : undefined;
if (missing) console.warn(`Skipping the live voice test: it needs ${missing}.`);

describe.skipIf(missing)('a real voice answers permission questions, in pi', () => {
  let world: World;
  beforeAll(async () => {
    world = await startWorld('pi', {
      live: { input: MICROPHONE, keyFile: KEY_FILE },
      settings: { permissions: 'answer' },
      spokenCommand: COMMAND,
      extensions: [`${REPO}/node_modules/@gotgenes/pi-permission-system/src/index.ts`],
      files: {
        [CONFIG]: JSON.stringify({ authorizerChain: ['earpiece'], permission: { '*': 'ask' } }),
      },
    });
    await world.type('/voice');
    await world.sees('● listening', 90_000);
    // The voice says hello to the first sound it hears: give it a moment to settle.
    await new Promise((r) => setTimeout(r, 3000));
  });
  afterAll(async () => {
    if (!world) return;
    console.log(
      world
        .events()
        .filter((e) => /^(turn|permission\.|host\.request|voice\.error)$/.test(e.type))
        .map((e) => `${e.type}: ${JSON.stringify(e.text ?? e.answer ?? e.id ?? '')}`)
        .join('\n'),
    );
    // Everything the voice logged, kept for a look after a failure.
    writeFileSync(
      LAST_RUN,
      world
        .events()
        .map((e) => JSON.stringify(e))
        .join('\n'),
    );
    console.log(`The voice's events of this run: ${LAST_RUN}`);
    await world.type('/voice off');
    await world.seesNo('● listening', 20_000).catch(() => {});
    await world.close();
  });

  const lastAnswer = () =>
    world
      .events()
      .filter((e) => e.type === 'permission.answer')
      .at(-1);
  const count = (type: string) => world.events().filter((e) => e.type === type).length;

  /** Ask for the tests by voice, and wait until the voice has put the permission question. */
  async function askedAloud(request: string) {
    const [questions, runs] = [count('permission.asked'), world.prompts.length];
    world.speak(request);
    await world.until('the spoken request to reach the session', () =>
      world.prompts.slice(runs).some((p) => p.includes('🎤')),
    );
    await world.sees(`● may it run the command: ${COMMAND}?`, 30_000);
    await world.until(
      'the voice to ask the question',
      () => count('permission.asked') > questions,
      30_000,
    );
    // Let it finish the question: an answer over its voice is an interruption.
    const asked = world
      .events()
      .map((e) => e.type)
      .lastIndexOf('permission.asked');
    await world.until('the voice to finish asking', () =>
      world
        .events()
        .slice(asked)
        .some(
          (e) =>
            (e.type === 'turn' && e.role === 'assistant') ||
            (e.type === 'agent.state' && e.from === 'speaking'),
        ),
    );
  }

  it('hears a request, asks for permission aloud, and runs the command on a spoken yes', async () => {
    await askedAloud('Please ask the coding session to run the tests.');
    world.speak('Yes, go ahead.');
    await world.sees('The command said: ran-the-tests', 30_000);
    expect(lastAnswer()).toMatchObject({
      answer: 'yes',
    });
    await world.sees('● listening', 60_000);
  });

  it('does not run the command on a spoken no', async () => {
    await askedAloud('Now ask the session to run the tests one more time, please.');
    world.speak("No, don't do that.");
    await world.sees(/said no, by voice/, 30_000);
    expect(lastAnswer()).toMatchObject({
      answer: 'no',
    });
    expect(world.screen().match(/The command said: ran-the-tests/g)).toHaveLength(1);
  });

  it('asked to approve after the refusal, has the session try again and asks once more', async () => {
    await world.sees('● listening', 60_000);
    await askedAloud('Actually, I do approve it. Have it run them after all.');
    world.speak('Yes.');
    await world.until(
      'the command to run a second time',
      () => world.screen().match(/The command said: ran-the-tests/g)?.length === 2,
      30_000,
    );
  });
});

// Kept here so a failed run does not leave the virtual microphone talking.
process.on('exit', () => {
  try {
    execFileSync('pkill', ['-f', `say -a ${MICROPHONE}`]);
  } catch {
    // nothing was speaking
  }
});
