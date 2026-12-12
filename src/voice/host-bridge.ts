import { randomUUID } from 'node:crypto';
import type { EventLog } from './event-log.ts';

// The link to the host harness (Pi, omp), whose open session does the coding work.
// Spoken requests are published on the event stream as `host.request`; the
// extension passes them to its session and answers with what the voice should say
// (POST /host/reply).

const NOT_CONNECTED = "The coding session isn't connected, so that didn't go through.";

export class HostBridge {
  private waiting = new Map<string, (reply: string) => void>();
  private log: EventLog;
  private timeoutMs: number;

  constructor(log: EventLog, opts: { timeoutMs?: number } = {}) {
    this.log = log;
    this.timeoutMs = opts.timeoutMs ?? 4000;
  }

  /**
   * Pass the user's words to the host session. Resolves with what the voice should say.
   * `covers` are the finished utterances these words came from: the extension drops
   * them from the spoken conversation instead of guessing which words it already has.
   */
  handleSpeech(
    text: string,
    kind: 'request' | 'continued',
    covers: string[] = [],
  ): Promise<string> {
    const id = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        resolve(NOT_CONNECTED);
      }, this.timeoutMs);
      this.waiting.set(id, (reply) => {
        clearTimeout(timer);
        resolve(reply);
      });
      this.log.log('host.request', { id, kind, text, covers });
    });
  }

  /** The plugin's answer to a `host.request`. False if it came too late or the id is unknown. */
  reply(id: string, text: string): boolean {
    const done = this.waiting.get(id);
    if (!done) return false;
    this.waiting.delete(id);
    done(text);
    return true;
  }

  dispose(): void {
    for (const done of this.waiting.values()) done(NOT_CONNECTED);
    this.waiting.clear();
  }
}
