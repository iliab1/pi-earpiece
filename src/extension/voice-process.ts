import { type ChildProcess, spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import {
  PACKAGE_ROOT,
  STATE_DIR,
  VOICE_ENTRY,
  VOICE_INFO_PATH,
  VOICE_LOG_PATH,
} from '../shared/paths.ts';
import {
  LAUNCHER_PID_ENV,
  type StreamEntry,
  type StreamEvent,
  type VoiceInfo,
} from '../shared/protocol.ts';
import { apiKeySource } from '../shared/settings.ts';
import { type AudioChoice, chosenAudio } from './audio-devices.ts';
import { type LkProgress, ensureLk } from './lk.ts';

// The voice process as seen from the extension: start it, stop it, follow its event
// stream and call its local API (../shared/api.ts).

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const quoted = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

/**
 * The shell command that starts the voice process. `lk agent console` owns the
 * microphone, the speakers and echo cancellation. `script` gives it the terminal it
 * expects; `cat` keeps its stdin open so `q` can stop it.
 */
export function consoleCommand(audio: AudioChoice, entry = VOICE_ENTRY, lk = 'lk'): string {
  const options = [
    audio.input && `--input-device ${quoted(audio.input)}`,
    audio.output && `--output-device ${quoted(audio.output)}`,
    !audio.echoCancellation && '--no-aec',
  ].filter(Boolean);
  return [
    `cat | script -q /dev/null ${lk === 'lk' ? lk : quoted(lk)} --legacy-auth agent console`,
    ...options,
    quoted(entry),
  ].join(' ');
}

/** The running voice process's port and token, if there is one. */
function voiceInfo(): VoiceInfo | undefined {
  try {
    const info = JSON.parse(readFileSync(VOICE_INFO_PATH, 'utf8')) as VoiceInfo;
    return alive(info.pid) ? info : undefined;
  } catch {
    return undefined;
  }
}

export class VoiceProcess {
  private child: ChildProcess | undefined;
  private stream = new AbortController();
  private info: VoiceInfo | undefined;
  private onEvent: (entry: StreamEntry) => unknown;

  private lkProgress: LkProgress;

  /** `lkProgress` is told how the download of `lk` goes, if a start needs one. */
  constructor(onEvent: (entry: StreamEntry) => unknown, lkProgress: LkProgress = {}) {
    this.onEvent = onEvent;
    this.lkProgress = lkProgress;
  }

  /** Start the voice process (or join one that is already running) and follow its events. */
  async start(): Promise<void> {
    this.info = voiceInfo();
    if (!this.info) {
      if (process.platform !== 'darwin') throw new Error('pi-earpiece only runs on macOS for now.');
      if (!apiKeySource()) throw new Error('Add your OpenAI API key in /voice settings first.');
      const lk = await ensureLk(this.lkProgress);
      const audio = await chosenAudio();
      mkdirSync(STATE_DIR, { recursive: true });
      rmSync(VOICE_INFO_PATH, { force: true });
      const log = openSync(VOICE_LOG_PATH, 'w');
      this.child = spawn('sh', ['-c', consoleCommand(audio, VOICE_ENTRY, lk)], {
        cwd: PACKAGE_ROOT,
        env: {
          ...process.env,
          LK_NO_SKILLS_PROMPT: '1',
          PI_EARPIECE_HOME: STATE_DIR,
          [LAUNCHER_PID_ENV]: String(process.pid),
        },
        stdio: ['pipe', log, log],
        detached: true,
      });
      closeSync(log);
      this.child.stdin?.on('error', () => {});
      const end = Date.now() + 60_000;
      while (!(this.info = voiceInfo()) || !(await this.healthy())) {
        if (this.child.exitCode !== null)
          throw new Error(`The voice process stopped while starting. See ${VOICE_LOG_PATH}`);
        if (Date.now() > end)
          throw new Error(`The voice process didn't start within 60 s. See ${VOICE_LOG_PATH}`);
        await sleep(250);
      }
    }
    // From the start if the voice process is ours: it may have failed before we could connect.
    void this.listen(this.child ? 0 : undefined);
  }

  /** Stop following events, and stop the voice process if this process started it. */
  async stop(): Promise<void> {
    this.stream.abort();
    const child = this.child;
    this.child = undefined;
    if (!child || child.exitCode !== null) return;
    child.stdin?.write('q');
    child.stdin?.end();
    const gone = new Promise<void>((r) => child.once('exit', () => r()));
    await Promise.race([gone, sleep(8000)]);
    if (this.info && alive(this.info.pid)) process.kill(this.info.pid, 'SIGTERM');
    if (child.exitCode === null) child.kill('SIGHUP');
  }

  /**
   * Call the voice process's API. Resolves with the JSON reply, or undefined if it
   * can't be reached or this process has been stopped.
   */
  post(path: string, body: unknown): Promise<unknown> {
    if (!this.info || this.stream.signal.aborted) return Promise.resolve(undefined);
    return fetch(`http://127.0.0.1:${this.info.port}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.info.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
      .then((r) => r.json())
      .catch(() => undefined);
  }

  private async healthy(): Promise<boolean> {
    try {
      return (await fetch(`http://127.0.0.1:${this.info!.port}/health`)).ok;
    } catch {
      return false;
    }
  }

  /** Follow the voice process's event stream and pass its entries on. Reconnects until stopped. */
  private async listen(after?: number): Promise<void> {
    while (!this.stream.signal.aborted && this.info) {
      try {
        const query = after === undefined ? '' : `?after=${after}`;
        const res = await fetch(`http://127.0.0.1:${this.info.port}/events${query}`, {
          headers: { authorization: `Bearer ${this.info.token}` },
          signal: this.stream.signal,
        });
        if (!res.ok || !res.body) throw new Error(`events: ${res.status}`);
        const decoder = new TextDecoder();
        let pending = '';
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          pending += decoder.decode(chunk, { stream: true });
          const frames = pending.split('\n\n');
          pending = frames.pop() ?? '';
          for (const frame of frames) {
            const data = frame.split('\n').find((l) => l.startsWith('data: '));
            if (!data) continue;
            const event = JSON.parse(data.slice(6)) as Partial<StreamEvent>;
            if (event.seq !== undefined) after = event.seq;
            // A frame can arrive while the stream is being torn down: a stopped
            // process is silent, so nobody downstream has to check which one it was.
            if (event.entry && !this.stream.signal.aborted) void this.onEvent(event.entry);
          }
        }
      } catch {
        if (this.stream.signal.aborted) return;
      }
      await sleep(1000);
    }
  }
}
