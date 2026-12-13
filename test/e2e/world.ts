import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { type ApiServer, startApiServer } from '../../src/voice/api-server.ts';
import { EventLog } from '../../src/voice/event-log.ts';
import { HostBridge } from '../../src/voice/host-bridge.ts';
import { FakeVoice } from '../helpers/fake-host.ts';
import { DEVICE_TABLE } from '../helpers/fake-lk.ts';

// A whole pi-earpiece setup for an end-to-end test: the real Pi or omp, running in
// a terminal (tmux) with the extension loaded, a model that answers from this
// process, and a voice that is either a stand-in in this process (`voice`) or a
// process the extension starts itself through a stand-in `lk`.
//
// Nothing here talks to OpenAI or opens the microphone.

export const REPO = resolve(import.meta.dirname, '../..');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const onPath = (name: string) => spawnSync('sh', ['-c', `command -v ${name}`]).status === 0;

/** The hosts these tests can drive on this machine. */
export const HOSTS = [
  { name: 'pi', command: join(REPO, 'node_modules/.bin/pi'), there: onPath('tmux') },
  { name: 'omp', command: 'omp', there: onPath('tmux') && onPath('omp') },
] as const;
export type HostName = (typeof HOSTS)[number]['name'];

/** How the model answers the next request. */
type ModelMood = 'ok' | 'slow' | 'error';

export interface WorldOptions {
  /** Start with a voice process already running, as a stand-in in this process. Default true. */
  voiceRunning?: boolean;
  /** What ~/.pi-earpiece/settings.json holds when the host starts. */
  settings?: Record<string, string>;
  /** Other extensions to load, by path, and files to put in the home folder before the host starts. */
  extensions?: string[];
  files?: Record<string, string>;
}

export async function startWorld(host: HostName, options: WorldOptions = {}) {
  const { command } = HOSTS.find((h) => h.name === host)!;
  const home = mkdtempSync(join(tmpdir(), `pi-earpiece-e2e-${host}-`));
  const state = join(home, 'state');
  const work = join(home, 'work');
  const bin = join(home, 'bin');
  for (const dir of [state, work, bin, join(home, '.pi/agent'), join(home, '.omp/agent')])
    mkdirSync(dir, { recursive: true });
  if (options.settings)
    writeFileSync(join(state, 'settings.json'), JSON.stringify(options.settings));
  for (const [file, content] of Object.entries(options.files ?? {})) {
    mkdirSync(dirname(join(home, file)), { recursive: true });
    writeFileSync(join(home, file), content);
  }
  // Not a real key: the stand-in voice never calls OpenAI.
  writeFileSync(join(state, '.env'), 'OPENAI_API_KEY=sk-e2e-not-a-real-key\n');

  // ---- The model: answers every request with a line that names its number ----
  const prompts: string[] = [];
  let mood: ModelMood = 'ok';
  const model: Server = createServer((req, res) => {
    void (async () => {
      let body = '';
      for await (const chunk of req) body += String(chunk);
      if (!req.url?.includes('completions')) return void res.writeHead(404).end();
      const { messages } = JSON.parse(body) as {
        messages: { role: string; content: string | { text?: string }[] | null }[];
      };
      const said = (m: (typeof messages)[number]) =>
        typeof m.content === 'string' ? m.content : (m.content ?? []).map((c) => c.text).join('');
      prompts.push(
        messages
          .filter((m) => m.role === 'user')
          .map(said)
          .join(' || '),
      );
      const now = mood;
      if (now === 'error')
        return void res
          .writeHead(401, { 'content-type': 'application/json' })
          .end('{"error":{"message":"key expired"}}');
      if (now === 'slow') await sleep(2500);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta: object, finish: string | null = null) =>
        res.write(
          `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'fake', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
        );
      // Asked to "run `a command`", the model calls bash with it, then says how that went.
      const last = messages.at(-1)!;
      const command = last.role === 'user' && /run `([^`]+)`/.exec(said(last))?.[1];
      if (command) {
        chunk({
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: `call_${prompts.length}`,
              type: 'function',
              function: { name: 'bash', arguments: JSON.stringify({ command }) },
            },
          ],
        });
        chunk({}, 'tool_calls');
        return void res.end('data: [DONE]\n\n');
      }
      if (last.role === 'tool')
        chunk({ role: 'assistant', content: `The command said: ${said(last)}` });
      else chunk({ role: 'assistant', content: `Reply ${prompts.length}: fixed the refund bug.` });
      chunk({}, 'stop');
      res.end('data: [DONE]\n\n');
    })();
  });
  await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));
  const config = JSON.stringify({
    providers: {
      fake: {
        baseUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`,
        api: 'openai-completions',
        apiKey: 'fake',
        models: [
          {
            id: 'fake',
            name: 'fake',
            contextWindow: 100000,
            maxTokens: 1000,
            input: ['text'],
            reasoning: false,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          },
        ],
      },
    },
  });
  writeFileSync(join(home, '.pi/agent/models.json'), config);
  writeFileSync(join(home, '.omp/agent/models.yml'), config);
  // A new home gets Pi's introduction, which waits for a key: say it was shown.
  writeFileSync(join(home, '.pi/agent/settings.json'), JSON.stringify({ radiusIntroShown: true }));

  // ---- The voice ----
  // A stand-in `lk`: lists devices, and "runs the agent" by starting a stand-in
  // voice process, after noting what it was started with.
  const lkArgs = join(home, 'lk-args.txt');
  writeFileSync(
    join(bin, 'lk'),
    `#!/bin/sh
case "$*" in *--list-devices*) cat <<'TABLE'
${DEVICE_TABLE}
TABLE
exit 0;; esac
echo "$*" > '${lkArgs}'
exec '${process.execPath}' '${join(REPO, 'test/e2e/standin-voice.ts')}'
`,
  );
  chmodSync(join(bin, 'lk'), 0o755);

  const log = new EventLog({ write: false });
  const bridge = new HostBridge(log);
  const voice = new FakeVoice();
  let api: ApiServer | undefined;
  if (options.voiceRunning ?? true)
    api = await startApiServer({ voice, host: bridge, log, infoPath: join(state, 'voice.json') });

  // ---- The host, in a terminal ----
  const socket = `pi-earpiece-e2e-${process.pid}-${host}`;
  const tmux = (...args: string[]) =>
    execFileSync('tmux', ['-L', socket, ...args], { encoding: 'utf8' });
  const env = [
    `PATH='${bin}:${process.env.PATH ?? ''}'`,
    `HOME='${home}'`,
    'TERM=xterm-256color',
    'LANG=en_US.UTF-8',
    'PI_OFFLINE=1',
    `PI_EARPIECE_HOME='${state}'`,
  ].join(' ');
  tmux(
    '-f',
    '/dev/null',
    'new-session',
    '-d',
    '-x',
    '110',
    '-y',
    '45',
    `cd '${work}' && env -i ${env} '${command}' --model fake/fake -e '${join(REPO, 'src/index.ts')}'${(options.extensions ?? []).map((e) => ` -e '${e}'`).join('')}; sleep 600`,
  );

  /** What is on the screen now, without colours or empty lines. */
  const screen = () =>
    tmux('capture-pane', '-p')
      .split('\n')
      .filter((line) => line.trim())
      .join('\n');

  /** Wait until `check` returns something, or fail with the screen as it is then. */
  async function until<T>(what: string, check: () => T | undefined | false, ms = 20_000) {
    const end = Date.now() + ms;
    for (;;) {
      const got = check();
      if (got) return got;
      if (Date.now() > end)
        throw new Error(`Timed out waiting for ${what}. The screen:\n${screen()}`);
      await sleep(50);
    }
  }

  const world = {
    host,
    /** The home folder the host runs with. */
    home,
    /** The stand-in voice: what it was told, its event log, its link to the extension. */
    voice,
    log,
    bridge,
    /**
     * Everything the user said in each request the model got. A host also asks the
     * model for things of its own (a title, a suggestion), so don't count these.
     */
    prompts,
    /** Wait for the model to be asked something that contains `text`. Resolves with that request. */
    asked: (text: string, ms?: number) =>
      until(`the model to be asked "${text}"`, () => prompts.find((p) => p.includes(text)), ms),
    /** Make the model slow, or fail, from the next request on. */
    setModel: (to: ModelMood) => void (mood = to),
    screen,
    until,
    /** Wait for text (or a pattern) to be on the screen. */
    sees: (text: string | RegExp, ms?: number) =>
      until(
        `"${String(text)}" on the screen`,
        () => (typeof text === 'string' ? screen().includes(text) : text.test(screen())),
        ms,
      ),
    /** Wait for text to be gone from the screen. */
    seesNo: (text: string, ms?: number) =>
      until(`"${text}" to leave the screen`, () => !screen().includes(text), ms),
    /** Press keys, named as tmux names them: `Enter`, `Escape`, `Down`, `M-s`. */
    press: async (...keys: string[]) => {
      for (const key of keys) {
        tmux('send-keys', key);
        await sleep(250);
      }
    },
    /** Type a line into the prompt and send it. */
    type: async (text: string) => {
      tmux('send-keys', '-l', text);
      await sleep(500);
      // A slash command opens suggestions: close them so Enter sends what was typed.
      if (text.startsWith('/')) {
        tmux('send-keys', 'Escape');
        await sleep(300);
      }
      tmux('send-keys', 'Enter');
    },
    /** Someone is speaking: the words so far. */
    saying: (role: 'user' | 'assistant', text: string) => log.log('turn.partial', { role, text }),
    /** Someone finished saying something. */
    says: (role: 'user' | 'assistant', text: string) =>
      log.log('turn', { role, text, interrupted: false }),
    /** The voice hands the user's words to the session. Resolves with what the voice is told to say. */
    asks: (text: string, kind: 'request' | 'continued' = 'request', covers: string[] = []) =>
      bridge.handleSpeech(text, kind, covers),
    /** The saved settings file. */
    settings: () =>
      JSON.parse(readFileSync(join(state, 'settings.json'), 'utf8')) as Record<string, string>,
    /** What the stand-in `lk` was started with to run the voice process, if it was. */
    lkStartedWith: () => (existsSync(lkArgs) ? readFileSync(lkArgs, 'utf8').trim() : undefined),
    /** The voice process the extension started, if it is running. */
    voiceProcessRunning: () => {
      try {
        const { pid } = JSON.parse(readFileSync(join(state, 'voice.json'), 'utf8')) as {
          pid: number;
        };
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },
    close: async () => {
      try {
        tmux('kill-server');
      } catch {
        // already gone
      }
      bridge.dispose();
      await api?.close();
      await new Promise((r) => model.close(r));
    },
  };

  // omp opens its first-run setup in a new home: leave it.
  await sleep(host === 'omp' ? 6000 : 1500);
  if (host === 'omp') await world.press('C-c');
  await world.sees('fake', 30_000); // the model's name, in the footer
  return world;
}

export type World = Awaited<ReturnType<typeof startWorld>>;
