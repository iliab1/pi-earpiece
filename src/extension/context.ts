// What each side is told about the other.
//
//   session <- voice: the spoken conversation, when a run starts (Conversation)
//   voice <- session: what it was doing when voice starts (sessionBrief),
//                     and what a run reported when it ends (runOutcome)

// ---- For the session ----
// What was said by voice that the session hasn't been given yet. It goes into the
// session's context when its next run starts, so the session can follow a request
// like "yeah, do that".

const SPEAKERS = { user: 'User', assistant: 'Voice assistant' } as const;

/** Told to the session once each time voice is turned on. */
const INTRO =
  'The user is talking to you through a voice assistant (pi-earpiece). Messages that start with 🎤 were spoken and transcribed, so names and technical terms may be misheard: read them in the light of the project. The voice assistant tells the user aloud what your last message of a run says, so end each run with a short summary in plain words.';

const MAX_CHARS = 3000;
/** How long after a request its own words can still arrive as a turn. */
const ECHO_MS = 5000;

const norm = (s: string) =>
  ` ${s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;

export class Conversation {
  /** One per utterance, so the words of a request can be left out. */
  private lines: { role: keyof typeof SPEAKERS; text: string }[] = [];
  private introduced = false;
  private request = { words: '', at: 0 };
  private now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Voice was turned on: the session is told how this works again. */
  voiceOn() {
    this.introduced = false;
  }

  /** A finished utterance. */
  add(role: string, text: string) {
    if (role !== 'user' && role !== 'assistant') return;
    const said = text.replace(/\s+/g, ' ').trim();
    if (!said) return;
    // The words of a request can arrive as a turn just after the request itself.
    if (role === 'user' && this.now() - this.request.at < ECHO_MS && this.inRequest(said)) return;
    this.lines.push({ role, text: said });
  }

  /** A spoken request is going to the session as a message of its own. */
  requested(text: string) {
    this.request = { words: norm(text), at: this.now() };
    // Don't repeat its words here.
    this.lines = this.lines.filter((l) => l.role !== 'user' || !this.inRequest(l.text));
  }

  /** What the session should be told now; empty if nothing. Clears what it returns. */
  take(): string {
    // What one speaker said in a row reads as one line.
    const said = this.lines
      .map((l, i) =>
        this.lines[i - 1]?.role === l.role ? ` ${l.text}` : `\n${SPEAKERS[l.role]}: ${l.text}`,
      )
      .join('')
      .trim();
    this.lines = [];
    const parts: string[] = [];
    if (!this.introduced && (said || this.request.at)) {
      this.introduced = true;
      parts.push(INTRO);
    }
    if (said)
      parts.push(
        `Said in the voice conversation since your last message (the user's request itself is a separate message):\n${said.length > MAX_CHARS ? `…${said.slice(-MAX_CHARS)}` : said}`,
      );
    return parts.join('\n\n');
  }

  private inRequest(text: string): boolean {
    return this.request.words.includes(norm(text));
  }
}

// ---- For the voice ----
// What to say when a run of the host session ends.

/** The parts of a session message this file reads (Pi and omp agree on them). */
export interface RunMessage {
  role?: string;
  content?: string | { type: string; text?: string }[];
  stopReason?: string;
  errorMessage?: string;
}

/** The voice model takes about 500 tokens per message; leave room for the instruction. */
const SPOKEN_LIMIT = 1000;

/** The text of a session message, without tool calls and images. */
export function messageText(m: RunMessage): string {
  const text =
    typeof m.content === 'string'
      ? m.content
      : (m.content ?? [])
          .filter((c) => c.type === 'text')
          .map((c) => c.text ?? '')
          .join('\n');
  return text.trim();
}

/** What the voice is told about the session when it starts: the project and the last few messages. */
export function sessionBrief(cwd: string, messages: RunMessage[]): string {
  const recent = messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({ who: m.role === 'user' ? 'User' : 'Session', text: messageText(m) }))
    .filter((m) => m.text)
    .slice(-6)
    .map((m) => `${m.who}: ${m.text.length > 250 ? `${m.text.slice(0, 250)}…` : m.text}`);
  const project = cwd.split('/').filter(Boolean).at(-1) ?? cwd;
  return [
    `Background, not to be read aloud: the coding session is open in the project "${project}".`,
    recent.length
      ? `The latest messages in it, before this voice conversation:\n${recent.join('\n')}`
      : 'Nothing has been said in it yet.',
  ].join(' ');
}

/** The text of the last thing the assistant said in a run. */
export function lastAssistantText(messages: RunMessage[] = []): string {
  for (const m of [...messages].reverse()) {
    if (m.role !== 'assistant') continue;
    const text = messageText(m);
    if (text) return text;
  }
  return '';
}

/** The instruction for the voice when a run ends: its last words, or that it failed. Empty if there is nothing to say. */
export function runOutcome(messages: RunMessage[] = []): string {
  const last = [...messages].reverse().find((m) => m.role === 'assistant');
  if (last?.stopReason === 'error') {
    return `Tell the user the coding session hit an error and stopped, and say briefly what it was: ${(last.errorMessage ?? 'unknown error').slice(0, 300)}`;
  }
  const said = lastAssistantText(messages);
  return said
    ? `Tell the user, briefly and in your own words, what the coding session just reported: ${said.slice(0, SPOKEN_LIMIT)}`
    : '';
}
