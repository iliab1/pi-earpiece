import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { type StreamEntry, isEvent } from '../shared/protocol.ts';
import { getSetting } from '../shared/settings.ts';
import { AUTHORIZER } from './permission-config.ts';

// Permission questions, by voice. This works with the extension
// @gotgenes/pi-permission-system, if it is installed; without it nothing here runs.
//
//   it shows a prompt   -> the voice says the session is waiting for an answer on screen
//   the prompt is over  -> the voice stops waiting
//
// And, if the user chose spoken answers in `/voice settings` and has named `earpiece`
// in that extension's `authorizerChain`:
//
//   it is about to ask  -> the voice asks, and a spoken yes or no decides
//   no clear answer     -> the question goes to the screen, as it would have
//
// Nothing of that extension is imported: it publishes its service on `globalThis`
// and its events on the bus that extensions share.

/** How long a spoken answer is waited for before the question goes to the screen. */
const ANSWER_MS = 30_000;

/** Where @gotgenes/pi-permission-system publishes each session's service. */
const SERVICES = Symbol.for('@gotgenes/pi-permission-system:session-services');

type Verdict = { kind: 'allow' } | { kind: 'deny'; reason?: string } | { kind: 'defer' };

/** The parts of a permission request this file reads. */
interface Request {
  requestId?: unknown;
  surface?: unknown;
  value?: unknown;
  toolName?: unknown;
  command?: unknown;
  path?: unknown;
  /** The tool's input in a few words, where the permission extension gives it. */
  toolInputPreview?: unknown;
  /** What the rule that asked was about; this, not what is shown, decides what a link may allow. */
  accessIntent?: { surface?: unknown } | null;
}

interface PermissionsService {
  registerAuthorizer(name: string, authorize: (details: Request) => Promise<Verdict>): () => void;
}

/** A question as the strip shows it: what is asked, and how to answer. */
export interface Question {
  text: string;
  how: string;
}

/** What this file needs of the voice. */
export interface VoiceForPermissions {
  isOn(): boolean;
  isMuted(): boolean;
  /** Calls the voice process's API. */
  post(path: string, body: unknown): unknown;
  /** Show, above the prompt, the question that is waiting; undefined when none is. */
  showQuestion(question: Question | undefined): void;
}

/** What the user chose for permission questions; `say` if the settings can't be read. */
function chosen(): string {
  try {
    return getSetting('permissions').value;
  } catch {
    return 'say';
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const short = (value: string) => (value.length > 200 ? `${value.slice(0, 200)}…` : value);

/** What the session wants leave to do, as the end of "may it …" and "permission to …". */
export function describe(request: Request): string {
  const surface = text(request.surface) || text(request.toolName);
  // For a tool without rules of its own the value is only the tool's name again.
  const named = text(request.value) === surface ? '' : text(request.value);
  const preview = text(request.toolInputPreview);
  const file = /\bpath '([^']+)'/.exec(preview)?.[1] ?? '';
  const value = short(
    (named || text(request.command) || text(request.path) || file)
      .replace(`${process.cwd()}/`, '')
      .replace(/\s+/g, ' '),
  );
  if (!surface) return 'use a tool';
  if (surface === 'bash') return `run the command: ${value}`;
  if (surface === 'external_directory' || surface === 'path')
    return `reach a path outside the project: ${value}`;
  if (['read', 'write', 'edit'].includes(surface))
    return value ? `${surface} the file ${value}` : `${surface} a file`;
  if (value) return `use ${surface}: ${value}`;
  return preview ? `use the ${surface} tool, ${short(preview)}` : `use the ${surface} tool`;
}

/**
 * The permission extension never lets a link allow reaching outside the project
 * or a guarded path: it turns that yes into "ask on screen". So for those there
 * is no use asking aloud, and the same holds when it can't be told what is asked.
 */
export function onlyOnScreen(details: Request): boolean {
  const surface = text(details.accessIntent?.surface) || text(details.surface);
  return !surface || /^(external_directory|path)(_|$)/.test(surface);
}

export class VoicePermissions {
  private voice: VoiceForPermissions;
  /** Questions asked aloud that are waiting for a spoken answer. */
  private waiting = new Map<string, (answer: 'yes' | 'no' | undefined) => void>();
  /** Questions the voice knows of, with what is shown for each. */
  private shown = new Map<string, Question>();
  private unregister: (() => void)[] = [];

  constructor(pi: ExtensionAPI, voice: VoiceForPermissions) {
    this.voice = voice;
    const events = (
      pi as { events?: { on?(channel: string, handler: (data: unknown) => void): void } }
    ).events;
    events?.on?.('permissions:ready', (data) =>
      this.register(text((data as { sessionId?: unknown } | undefined)?.sessionId)),
    );
    events?.on?.('permissions:ui_prompt', (data) => this.onScreen(data ?? {}));
    events?.on?.('permissions:decision', (data) =>
      this.over(text((data as Request | undefined)?.requestId)),
    );
  }

  /** Offer to answer this session's permission questions. Does nothing without the permission extension. */
  register(sessionId: string) {
    const services = (globalThis as Record<symbol, unknown>)[SERVICES];
    const service = services instanceof Map ? (services.get(sessionId) as unknown) : undefined;
    if (
      !sessionId ||
      typeof (service as PermissionsService | undefined)?.registerAuthorizer !== 'function'
    )
      return;
    try {
      this.unregister.push(
        (service as PermissionsService).registerAuthorizer(AUTHORIZER, (details) =>
          this.authorize(details),
        ),
      );
    } catch {
      // already registered for this session
    }
  }

  /** Take in an event from the voice process. */
  handle(entry: StreamEntry) {
    if (isEvent(entry, 'permission.answer')) this.waiting.get(entry.id)?.(entry.answer);
  }

  /** Voice was turned off: whoever is waiting for a spoken answer gets none. */
  voiceStopped() {
    for (const answer of [...this.waiting.values()]) answer(undefined);
    this.shown.clear();
  }

  dispose() {
    this.voiceStopped();
    for (const unregister of this.unregister.splice(0)) {
      try {
        unregister();
      } catch {
        // the permission extension is already gone
      }
    }
  }

  /** The permission extension asks us before it asks on screen. */
  private async authorize(details: Request): Promise<Verdict> {
    const id = text(details.requestId);
    // Muted, the user can't answer aloud; off, there is nobody to ask.
    if (!id || !this.voice.isOn() || this.voice.isMuted()) return { kind: 'defer' };
    if (chosen() !== 'answer' || onlyOnScreen(details)) return { kind: 'defer' };
    const what = describe(details);
    this.show(id, { text: `may it ${what}?`, how: 'say yes or no' });
    void this.voice.post('/ask', {
      id,
      answerable: true,
      text: `Ask the user now, in one short sentence, whether the coding session may ${what}. Say what it is in plain words. They answer yes or no, and their answer is recorded for you: when it comes, only acknowledge it.`,
    });
    const answer = await new Promise<'yes' | 'no' | undefined>((resolve) => {
      const timer = setTimeout(() => resolve(undefined), ANSWER_MS);
      this.waiting.set(id, (heard) => {
        clearTimeout(timer);
        resolve(heard);
      });
    });
    this.waiting.delete(id);
    this.over(id);
    if (answer === 'yes') return { kind: 'allow' };
    if (answer === 'no') return { kind: 'deny', reason: 'The user said no, by voice' };
    return { kind: 'defer' }; // to the prompt on screen
  }

  /** The permission extension is showing its prompt: say that it is waiting. */
  private onScreen(request: Request) {
    const id = text(request.requestId);
    if (!id || !this.voice.isOn() || chosen() === 'off') return;
    const what = describe(request);
    this.show(id, { text: `it wants to ${what}`, how: 'answer on screen' });
    void this.voice.post('/ask', {
      id,
      answerable: false,
      text:
        `Tell the user, in one short sentence, that the coding session is waiting for their permission to ${what}, and that they answer it on screen.` +
        // Say how to change that only to someone who tries: it is not news every time.
        (chosen() === 'answer'
          ? ''
          : ' You cannot answer it for them. If they try to answer you aloud, tell them that spoken answers are off, and that they turn them on under Permission questions in /voice settings.'),
    });
  }

  /** A question is no longer waiting, however it ended. */
  private over(id: string) {
    if (!id || !this.shown.delete(id)) return;
    void this.voice.post('/ask/cancel', { id });
    this.voice.showQuestion([...this.shown.values()].at(-1));
  }

  private show(id: string, question: Question) {
    this.shown.set(id, question);
    this.voice.showQuestion(question);
  }
}
