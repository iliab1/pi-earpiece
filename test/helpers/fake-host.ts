import { writeFileSync } from 'node:fs';
import { vi } from 'vitest';
import type { InputMode } from '../../src/shared/protocol.ts';
import { type ApiServer, startApiServer } from '../../src/voice/api-server.ts';
import { EventLog } from '../../src/voice/event-log.ts';
import { HostBridge } from '../../src/voice/host-bridge.ts';
import { tempHome } from './home.ts';

// The extension, loaded into a stand-in for Pi or omp. With `voiceRunning`, the real
// voice API is running too, with a voice that only records what it is asked to do,
// so `/voice` joins it and nothing is spoken or paid for.

type Handler = (...args: never[]) => unknown;

/** Stands in for GPT-Live behind the voice API. */
export class FakeVoice {
  ready = true;
  /** Text given to the voice model, as "mode: text". */
  heard: string[] = [];
  mutes: boolean[] = [];
  announced: string[] = [];
  injectText(mode: InputMode, text: string) {
    if (this.ready) this.heard.push(`${mode}: ${text}`);
    return this.ready;
  }
  setMuted(muted: boolean) {
    if (this.ready) this.mutes.push(muted);
    return this.ready;
  }
  announce(text: string) {
    this.announced.push(text);
  }
  /** Permission questions it was asked to put to the user, and those taken back. */
  asked: { id: string; text: string; answerable: boolean }[] = [];
  cancelled: string[] = [];
  ask(id: string, text: string, answerable: boolean) {
    this.asked.push({ id, text, answerable });
  }
  cancelAsk(id: string) {
    this.cancelled.push(id);
  }
}

/** The host's dialogs. Each `select` and `input` takes the next of `answers`. */
export class FakeUI {
  answers: string[] = [];
  /** The options of each menu shown. */
  shown: string[][] = [];
  notices: string[] = [];
  /** The lines above the prompt. */
  widget: string[] | undefined;
  /** The first of those lines: what the voice is doing. */
  get state() {
    return this.widget?.[0];
  }
  /** The rest: who said what. */
  get said() {
    return this.widget?.slice(1);
  }
  /** Picks the first option that starts with the next answer; no answer dismisses the menu. */
  select = async (_title: string, options: string[]) => {
    this.shown.push(options);
    const answer = this.answers.shift();
    return answer === undefined ? undefined : options.find((o) => o.startsWith(answer));
  };
  input = async () => this.answers.shift();
  notify = (text: string) => void this.notices.push(text);
  setWidget = (_key: string, lines?: string[]) => void (this.widget = lines);
}

/** The id of the fake host's session. */
export const SESSION_ID = 'session-1';

/** `settings` is what the settings file holds when the host loads the extension. */
export async function startFakeHost({ voiceRunning = true, settings = {} } = {}) {
  const paths = tempHome();
  if (Object.keys(settings).length) writeFileSync(paths.settingsFile, JSON.stringify(settings));
  const { default: piEarpiece } = await import('../../src/index.ts');

  const ui = new FakeUI();
  const handlers = new Map<string, Handler>();
  const shortcuts = new Map<string, Handler>();
  let command!: { handler: Handler; getArgumentCompletions: Handler };
  let renderer: Handler | undefined;
  const sendUserMessage = vi.fn<(text: string, options?: unknown) => unknown>();
  const sendMessage = vi.fn<(message: { content: string }, options?: unknown) => void>();
  /** The session's messages so far. */
  const session: { role: string; content: unknown }[] = [];
  const ctx = {
    ui,
    cwd: '/work/shop',
    sessionManager: {
      getBranch: () => session.map((message) => ({ type: 'message', message })),
      getSessionId: () => SESSION_ID,
    },
  };
  /** The bus extensions share: what the permission extension broadcasts on. */
  const bus = new Map<string, ((data: unknown) => void)[]>();
  const call = (handler: Handler | undefined, ...args: unknown[]) =>
    (handler as ((...a: unknown[]) => unknown) | undefined)?.(...args);

  piEarpiece({
    on: (event: string, handler: Handler) => handlers.set(event, handler),
    registerCommand: (_name: string, c: typeof command) => (command = c),
    registerShortcut: (key: string, s: { handler: Handler }) => shortcuts.set(key, s.handler),
    registerMessageRenderer: (_type: string, r: Handler) => (renderer = r),
    sendUserMessage,
    sendMessage,
    events: {
      on: (channel: string, handler: (data: unknown) => void) =>
        void bus.set(channel, [...(bus.get(channel) ?? []), handler]),
    },
  } as never);

  const log = new EventLog({ write: false });
  const bridge = new HostBridge(log);
  const voice = new FakeVoice();
  let api: ApiServer | undefined;
  if (voiceRunning)
    api = await startApiServer({ voice, host: bridge, log, infoPath: paths.voiceInfoFile });

  const host = {
    ...paths,
    ui,
    session,
    sendUserMessage,
    sendMessage,
    /** The voice side: what it was asked to do, its event log, and its link to the extension. */
    voice,
    log,
    bridge,
    /** How the host shows one of the extension's messages, `width` columns wide. */
    shows: (content: string, expanded = false, width = 80) =>
      (
        call(renderer, { content }, { expanded }, undefined) as { render(w: number): string[] }
      ).render(width),
    /** Type `/voice <args>`. */
    command: async (args = '') => call(command.handler, args, ctx),
    /** What the host suggests after `/voice <typed>`. */
    suggestions: (typed: string) =>
      (call(command.getArgumentCompletions, typed) as { value: string }[] | null)?.map(
        (o) => o.value,
      ),
    pressKey: async (key: string) => call(shortcuts.get(key), ctx),
    /** A session event, such as `agent_start`. Resolves with what the extension returned. */
    emit: async (event: string, data: unknown = {}) => call(handlers.get(event), data, ctx),
    /** Another extension broadcasts something to all extensions. */
    broadcast: (channel: string, data: unknown) => bus.get(channel)?.forEach((h) => h(data)),
    /** `/voice on`, resolved once the extension is following the voice's events. */
    turnVoiceOn: async () => {
      const following = new Promise((resolve) =>
        api!.server.on('request', (req) => req.url?.startsWith('/events') && resolve(0)),
      );
      await host.command('on');
      await following;
      await new Promise((resolve) => setTimeout(resolve, 50)); // the stream is registered
    },
    /** Someone finished saying something. `delegated` is the part of it already handed over. */
    say: (role: 'user' | 'assistant', text: string, delegated?: string) =>
      log.log('turn', { role, text, interrupted: false, ...(delegated ? { delegated } : {}) }),
    /** Someone is in the middle of saying something. */
    saying: (role: 'user' | 'assistant', text: string) => log.log('turn.partial', { role, text }),
    /** The voice hands the user's words to the session. Resolves with what the voice is told to say. */
    request: (text: string, kind: 'request' | 'continued' = 'request', covers: string[] = []) =>
      bridge.handleSpeech(text, kind, covers),
    close: async () => {
      await host.emit('session_shutdown');
      bridge.dispose();
      await api?.close();
      vi.unstubAllEnvs();
    },
  };
  return host;
}

export type FakeHost = Awaited<ReturnType<typeof startFakeHost>>;
