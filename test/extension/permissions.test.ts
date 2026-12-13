import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTHORIZER } from '../../src/extension/permission-config.ts';
import { onlyOnScreen, describe as say } from '../../src/extension/permissions.ts';
import { type FakeHost, SESSION_ID, startFakeHost } from '../helpers/fake-host.ts';

// The permission extension, as far as ours can see it: a service per session on
// `globalThis`, and broadcasts on the bus the extensions share.
const SERVICES = Symbol.for('@gotgenes/pi-permission-system:session-services');
type Authorize = (details: object) => Promise<{ kind: string; reason?: string }>;

describe('what the voice is told the session wants to do', () => {
  it('names a command, a file, and any other tool', () => {
    expect(say({ surface: 'bash', value: 'git  push\n origin' })).toBe(
      'run the command: git push origin',
    );
    expect(say({ surface: 'write', value: 'src/a.ts' })).toBe('write the file src/a.ts');
    expect(say({ toolName: 'bash', command: 'ls' })).toBe('run the command: ls');
    expect(say({ surface: 'mcp', value: 'github:create_issue' })).toBe(
      'use mcp: github:create_issue',
    );
    expect(say({})).toBe('use a tool');
    expect(say({ surface: 'grep' })).toBe('use the grep tool');
  });

  it('finds the file in what the permission extension shows of the tool’s input', () => {
    const read = { surface: 'read', toolName: 'read', value: 'read', path: null };
    expect(say(read)).toBe('read a file');
    expect(
      say({
        ...read,
        toolInputPreview: `for path '${process.cwd()}/package.json', offset 1, limit 100`,
      }),
    ).toBe('read the file package.json');
    expect(say({ surface: 'grep', value: 'grep', toolInputPreview: 'for pattern TODO' })).toBe(
      'use the grep tool, for pattern TODO',
    );
  });

  it('cuts a long command short', () => {
    expect(say({ surface: 'bash', value: 'x'.repeat(500) })).toHaveLength(
      'run the command: '.length + 201,
    );
  });

  it('knows which questions a spoken yes could not answer', () => {
    expect(onlyOnScreen({ surface: 'bash' })).toBe(false);
    expect(onlyOnScreen({ surface: 'bash', accessIntent: { surface: 'external_directory' } })).toBe(
      true,
    );
    expect(onlyOnScreen({ surface: 'path_write' })).toBe(true);
    expect(onlyOnScreen({ surface: 'pathfinder' })).toBe(false);
    expect(onlyOnScreen({})).toBe(true);
  });
});

describe('permission questions by voice', () => {
  let host: FakeHost;
  let links: Map<string, Authorize>;
  const services = () => (globalThis as Record<symbol, unknown>)[SERVICES] as Map<string, unknown>;
  const authorize = (details: object) => links.get(AUTHORIZER)!(details);
  const asked = () => vi.waitFor(() => expect(host.voice.asked).not.toEqual([]));
  const answer = (id: string, a: 'yes' | 'no') =>
    host.log.log('permission.answer', { id, answer: a });
  const PUSH = { requestId: 'r1', surface: 'bash', value: 'git push' };

  beforeEach(async () => {
    links = new Map();
    (globalThis as Record<symbol, unknown>)[SERVICES] = new Map([
      [
        SESSION_ID,
        {
          registerAuthorizer: (name: string, link: Authorize) => {
            if (links.has(name)) throw new Error(`${name} is already registered`);
            links.set(name, link);
            return () => links.delete(name);
          },
        },
      ],
    ]);
    host = await startFakeHost({ settings: { permissions: 'answer' } });
    await host.emit('session_start');
  });
  afterEach(async () => {
    await host.close();
    services().clear();
    vi.useRealTimers();
  });

  it('offers to answer for the session, once, and takes the offer back on shutdown', async () => {
    expect([...links.keys()]).toEqual([AUTHORIZER]);
    host.broadcast('permissions:ready', { sessionId: SESSION_ID }); // again: no error
    host.broadcast('permissions:ready', { sessionId: 'another session' });
    await host.emit('session_shutdown');
    expect(links.size).toBe(0);
  });

  it('leaves the question to the screen while voice is off', async () => {
    expect(await authorize(PUSH)).toEqual({ kind: 'defer' });
    expect(host.voice.asked).toEqual([]);
  });

  it('asks aloud, shows the question, and allows on a spoken yes', async () => {
    await host.turnVoiceOn();
    const verdict = authorize(PUSH);
    await asked();
    expect(host.voice.asked[0]).toMatchObject({ id: 'r1', answerable: true });
    expect(host.voice.asked[0]!.text).toContain('may run the command: git push');
    expect(host.ui.state).toBe('● may it run the command: git push?   say yes or no');
    answer('r1', 'yes');
    expect(await verdict).toEqual({ kind: 'allow' });
    await vi.waitFor(() => expect(host.voice.cancelled).toEqual(['r1']));
    expect(host.ui.state).toMatch(/^● listening/);
  });

  it('denies on a spoken no, and says why', async () => {
    await host.turnVoiceOn();
    const verdict = authorize(PUSH);
    await asked();
    answer('r1', 'no');
    expect(await verdict).toEqual({ kind: 'deny', reason: 'The user said no, by voice' });
  });

  it('takes an answer only for the question it was given to', async () => {
    await host.turnVoiceOn();
    const verdict = authorize(PUSH);
    await asked();
    answer('another', 'yes');
    answer('r1', 'no');
    expect(await verdict).toMatchObject({ kind: 'deny' });
  });

  it('leaves it to the screen while muted: the user could not answer aloud', async () => {
    await host.turnVoiceOn();
    await host.command('mute');
    expect(await authorize(PUSH)).toEqual({ kind: 'defer' });
    expect(host.voice.asked).toEqual([]);
  });

  it('leaves it to the screen when a spoken yes would not count', async () => {
    await host.turnVoiceOn();
    expect(await authorize({ ...PUSH, accessIntent: { surface: 'external_directory' } })).toEqual({
      kind: 'defer',
    });
    expect(host.voice.asked).toEqual([]);
  });

  it('gives up after half a minute without an answer, and the question goes to the screen', async () => {
    await host.turnVoiceOn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const verdict = authorize(PUSH);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await verdict).toEqual({ kind: 'defer' });
    vi.useRealTimers();
    await vi.waitFor(() => expect(host.voice.cancelled).toEqual(['r1']));
  });

  it('stops waiting when voice is turned off', async () => {
    await host.turnVoiceOn();
    const verdict = authorize(PUSH);
    await asked();
    await host.command('off');
    expect(await verdict).toEqual({ kind: 'defer' });
  });

  it('says a prompt on screen is waiting, and stops saying so once it is answered', async () => {
    await host.turnVoiceOn();
    host.broadcast('permissions:ui_prompt', {
      requestId: 'r2',
      surface: 'bash',
      value: 'rm -rf dist',
    });
    await asked();
    expect(host.voice.asked[0]).toMatchObject({ id: 'r2', answerable: false });
    expect(host.voice.asked[0]!.text).toMatch(
      /permission to run the command: rm -rf dist.*on screen/,
    );
    expect(host.ui.state).toBe('● it wants to run the command: rm -rf dist   answer on screen');
    host.broadcast('permissions:decision', { requestId: 'r2', result: 'allow' });
    await vi.waitFor(() => expect(host.voice.cancelled).toEqual(['r2']));
    expect(host.ui.state).toMatch(/^● listening/);
  });

  it('only says a prompt is waiting, unless spoken answers were chosen in the settings', async () => {
    writeFileSync(host.settingsFile, JSON.stringify({ permissions: 'say' }));
    await host.turnVoiceOn();
    expect(await authorize(PUSH)).toEqual({ kind: 'defer' });
    expect(host.voice.asked).toEqual([]);
    host.broadcast('permissions:ui_prompt', PUSH);
    await asked();
    expect(host.voice.asked[0]).toMatchObject({ id: 'r1', answerable: false });
    expect(host.voice.asked[0]!.text).toContain('Permission questions in /voice settings');
  });

  it('says nothing at all when the setting is off', async () => {
    writeFileSync(host.settingsFile, JSON.stringify({ permissions: 'off' }));
    await host.turnVoiceOn();
    expect(await authorize(PUSH)).toEqual({ kind: 'defer' });
    host.broadcast('permissions:ui_prompt', PUSH);
    await new Promise((r) => setTimeout(r, 50));
    expect(host.voice.asked).toEqual([]);
    expect(host.ui.state).toMatch(/^● listening/);
  });

  it('says nothing of prompts while voice is off, or of decisions nobody was asked about', async () => {
    host.broadcast('permissions:ui_prompt', { requestId: 'r2', surface: 'bash', value: 'ls' });
    host.broadcast('permissions:decision', { requestId: 'r9', result: 'allow' });
    await host.turnVoiceOn();
    host.broadcast('permissions:decision', { requestId: 'r9', result: 'allow' });
    await new Promise((r) => setTimeout(r, 50));
    expect(host.voice.asked).toEqual([]);
    expect(host.voice.cancelled).toEqual([]);
  });
});

describe('without the permission extension', () => {
  it('loads and runs as before', async () => {
    delete (globalThis as Record<symbol, unknown>)[SERVICES];
    const host = await startFakeHost();
    await host.emit('session_start');
    host.broadcast('permissions:ready', { sessionId: SESSION_ID });
    await host.close();
  });
});
