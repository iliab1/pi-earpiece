import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { HostRequest } from '../shared/protocol.ts';
import type { Conversation } from './context.ts';
import { spoken } from './session-message.ts';

// A spoken request: pass the user's words to the session as a message, and tell
// the voice process what to say about it.

/** How long to wait for the session to take a message. Less than the voice process waits for our reply (4 s). */
const ACCEPT_MS = 2000;

/** A request sent this recently counts as a run about to start. */
const JUST_SENT_MS = 5000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const refused = (err: unknown) =>
  `Tell the user the coding session couldn't take that: ${(err as Error).message.slice(0, 300)}`;

/** Calls the API of the voice process a request came from. */
type Post = (path: string, body: unknown) => unknown;

/** How far a request got before the voice had to be answered. */
type Outcome =
  /** The host took the message (Pi returns at once; omp only when the run ends). */
  | 'taken'
  /** A run started on it. */
  | 'started'
  /** Neither happened within ACCEPT_MS: it was sent, and that is all we know. */
  | 'waiting';

export class Requests {
  private busy = false;
  private lastSent = 0;
  private onRunStart: (() => void) | undefined;
  private pi: ExtensionAPI;
  private conversation: Conversation;

  constructor(pi: ExtensionAPI, conversation: Conversation) {
    this.pi = pi;
    this.conversation = conversation;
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
  async handle(request: HostRequest, post: Post) {
    const { pi } = this;
    const wasBusy = this.busy;
    const reply = (text: string) => void post('/host/reply', { id: request.id, reply: text });

    // `continued` is speech the voice did not hand over as a request. While the session
    // is working it may be about that work ("and don't commit"), so it steers the run.
    // Otherwise it is talk, a cough or a microphone test: it stays in the conversation,
    // which the session gets with the next request, and starts nothing.
    if (request.kind === 'continued' && !wasBusy && Date.now() - this.lastSent > JUST_SENT_MS)
      return reply('');
    this.lastSent = Date.now();

    let started = false;
    // Promise.withResolvers needs a newer lib than this code is compiled against.
    const runStarted = new Promise<'started'>((resolve) => {
      this.onRunStart = () => {
        started = true;
        resolve('started');
      };
    });
    this.conversation.requested(request.covers);
    // A run that is going has no start to hang the conversation on: steer it in.
    const said = wasBusy ? this.conversation.take() : '';
    if (said) pi.sendMessage(spoken(said), { deliverAs: 'steer' });
    // While a run is going, the words steer it instead of waiting for it to finish.
    // Pi returns nothing. omp returns a promise that rejects if the session can't take
    // the message, but otherwise resolves only when the whole run has ended.
    const sent = (async () =>
      pi.sendUserMessage(`🎤 ${request.text}`, wasBusy ? { deliverAs: 'steer' } : undefined))();
    let outcome: Outcome;
    try {
      // So don't wait for `sent` alone: the voice needs its answer within seconds.
      outcome = await Promise.race([
        sent.then(() => 'taken' as const),
        runStarted,
        sleep(ACCEPT_MS).then(() => 'waiting' as const),
      ]);
    } catch (err) {
      return reply(refused(err));
    }
    // A steer has no run of its own to start, and omp's promise stays pending until the
    // run it steered ends: nothing was refused, so it was taken.
    reply(
      wasBusy
        ? 'Passed that along. The session is in the middle of something and will take it into account.'
        : outcome === 'waiting'
          ? "Sent that to the session, but it hasn't picked it up yet."
          : 'Passed that to the session. It is starting on it now.',
    );
    // Refused after all. Once a run has started, the end of the run reports how it went.
    sent.catch((err) => {
      if (!started) void post('/announce', { text: refused(err) });
    });
  }
}
