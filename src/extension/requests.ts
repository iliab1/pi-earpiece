import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { HostRequest } from '../shared/protocol.ts';
import type { Conversation } from './context.ts';

// A spoken request: pass the user's words to the session as a message, and tell
// the voice process what to say about it.

/** How long to wait for the session to take a message. Less than the voice process waits for our reply (4 s). */
const ACCEPT_MS = 2000;

/** How the spoken conversation is stored in the session. */
export const spoken = (content: string) => ({ customType: 'earpiece', content, display: true });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const refused = (err: unknown) =>
  `Tell the user the coding session couldn't take that: ${(err as Error).message.slice(0, 300)}`;

export class Requests {
  private busy = false;
  private onRunStart: (() => void) | undefined;
  private pi: ExtensionAPI;
  private conversation: Conversation;
  private post: (path: string, body: unknown) => unknown;

  /** `post` calls the voice process's API. */
  constructor(
    pi: ExtensionAPI,
    conversation: Conversation,
    post: (path: string, body: unknown) => unknown,
  ) {
    this.pi = pi;
    this.conversation = conversation;
    this.post = post;
  }

  /** The session started a run. */
  runStarted() {
    this.busy = true;
    this.onRunStart?.();
  }

  /** The session's run ended. */
  runEnded() {
    this.busy = false;
  }

  /** Pass a request to the session and answer the voice process within seconds. */
  async handle(request: HostRequest) {
    const { pi } = this;
    const wasBusy = this.busy;
    const reply = (text: string) => void this.post('/host/reply', { id: request.id, reply: text });

    let started = false;
    const runStarted = new Promise<void>((resolve) => {
      this.onRunStart = () => {
        started = true;
        resolve();
      };
    });
    this.conversation.requested(request.text);
    // A run that is going has no start to hang the conversation on: steer it in.
    const said = wasBusy ? this.conversation.take() : '';
    if (said) pi.sendMessage(spoken(said), { deliverAs: 'steer' });
    // While a run is going, the words steer it instead of waiting for it to finish.
    // Pi returns nothing. omp returns a promise that rejects if the session can't take
    // the message, but otherwise resolves only when the whole run has ended.
    const sent = (async () =>
      pi.sendUserMessage(`🎤 ${request.text}`, wasBusy ? { deliverAs: 'steer' } : undefined))();
    try {
      // So don't wait for `sent` alone: the voice needs its answer within seconds.
      await Promise.race([sent, runStarted, sleep(ACCEPT_MS)]);
    } catch (err) {
      return reply(refused(err));
    }
    reply(
      wasBusy
        ? 'Passed that along. The session is in the middle of something and will take it into account.'
        : 'Passed that to the session. It is starting on it now.',
    );
    // Refused after all. Once a run has started, the end of the run reports how it went.
    sent.catch((err) => {
      if (!started) void this.post('/announce', { text: refused(err) });
    });
  }
}
