// What each side is told about the other.
//
//   session <- voice: the spoken conversation, when a run starts (Conversation)
//   voice <- session: what it was doing when voice starts (sessionBrief),
//                     and what a run reported when it ends (runOutcome)

// ---- For the session ----
// What was said by voice that the session hasn't been given yet. It goes into the
// session's context when its next run starts, so the session can follow a request
// like "yeah, do that".
//
// Words the voice already handed over as a request are left out, so they are not in
// the session's context twice. Which words those are is not guessed here: the voice
// process keeps that record and names them (`turn.delegated`, `host.request.covers`).

const SPEAKERS = { user: 'User', assistant: 'Voice assistant' } as const;

/** Told to the session once each time voice is turned on. */
const INTRO =
  'The user is talking to you through a voice assistant (pi-earpiece). Messages that start with 🎤 were spoken and transcribed, so names and technical terms may be misheard: read them in the light of the project. The voice assistant tells the user aloud what your last message of a run says, so end each run with a short summary in plain words. 🎤 marks what the user said: never start a message of your own with it.';

const MAX_CHARS = 3000;

/** Heads what was said, in the message for the session. */
const SAID =
  "Said in the voice conversation since your last message (the user's request itself is a separate message):";

/** One utterance as it is compared and stored: whitespace is the only difference allowed. */
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

/** What is left of an utterance after a hand-over cut it mid-sentence: the punctuation at the cut belongs to neither half. */
const afterCut = (s: string) => s.replace(/^[^\p{L}\p{N}]+/u, '');

export class Conversation {
  /** One per utterance, so the words of a request can be left out. */
  private lines: { role: keyof typeof SPEAKERS; text: string }[] = [];
  private introduced = false;
  private requests = false;

  /** Voice was turned on: the session is told how this works again. */
  voiceOn() {
    this.introduced = false;
  }

  /**
   * A finished utterance. `delegated` is the leading part of it the voice already
   * handed to the session as a request, which is therefore left out here.
   */
  add(role: string, text: string, delegated?: string) {
    if (role !== 'user' && role !== 'assistant') return;
    // A turn can start with the full stop of the one before it.
    let said = afterCut(flat(text));
    const carried = delegated ? flat(delegated) : '';
    // A hand-over can come mid-sentence: what follows it is all that is left to tell.
    if (carried && said.startsWith(carried)) said = afterCut(said.slice(carried.length));
    if (!said) return;
    this.lines.push({ role, text: said });
  }

  /** A spoken request is going to the session as a message of its own, carrying these utterances. */
  requested(covers: readonly string[] = []) {
    this.requests = true;
    // Don't repeat its words here: for each utterance it carried, the latest one that reads the same.
    for (const cover of covers) {
      const carried = afterCut(flat(cover));
      const at = this.lines.map((l) => l.role === 'user' && l.text === carried).lastIndexOf(true);
      if (at >= 0) this.lines.splice(at, 1);
    }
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
    if (!this.introduced && (said || this.requests)) {
      this.introduced = true;
      parts.push(INTRO);
    }
    if (said)
      parts.push(`${SAID}\n${said.length > MAX_CHARS ? `…${said.slice(-MAX_CHARS)}` : said}`);
    return parts.join('\n\n');
  }
}

/** What was said, out of a message `take` made: for showing it without the explanation. */
export function spokenLines(message: string): { who: 'you' | 'voice'; text: string }[] {
  const at = message.indexOf(SAID);
  if (at < 0) return [];
  return message
    .slice(at + SAID.length)
    .split('\n')
    .flatMap((line) => {
      const said = /^(…?)(User|Voice assistant): (.*)$/.exec(line);
      // A line cut at the limit starts mid-sentence, with nobody named.
      if (!said) return line.trim() ? [{ who: 'voice' as const, text: line.trim() }] : [];
      return [{ who: said[2] === 'User' ? ('you' as const) : ('voice' as const), text: said[3]! }];
    });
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

/** How long the voice may talk about a run: the user can read the rest on screen. */
const SHORT =
  'In one or two short sentences and in your own words, giving the outcome and leaving out the details (they are on the screen, which you need not mention)';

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
    return `${SHORT}, tell the user the coding session hit an error and stopped, and what the error was: ${(last.errorMessage ?? 'unknown error').slice(0, 300)}`;
  }
  // Everything it wrote in the run, not only its last words: more speech can reach a
  // run after the work is done, and its answer to that would hide what the work was.
  const texts = messages
    .filter((m) => m.role === 'assistant')
    // 🎤 marks what the user said; the session sometimes copies it onto its own messages.
    .map((m) =>
      messageText(m)
        .replace(/^(🎤\s*)+/u, '')
        .trim(),
    )
    .filter(Boolean);
  if (!texts.length) return '';
  const said = texts.join('\n\n');
  const end = ending(said, SPOKEN_LIMIT);
  const reported =
    texts.length > 1
      ? 'reported in the messages of this run (what it did matters more than its last remark)'
      : 'just reported';
  return `${SHORT}, tell the user what the coding session ${reported}${
    end === said
      ? ''
      : ' (this is the end of a longer message; say nothing about the part you were not given)'
  }: ${end}`;
}

/**
 * The last `limit` characters of a message, starting where a paragraph, a line or a
 * sentence starts if one does early enough. A run's last message ends with its
 * conclusion, so the end is the part worth saying.
 */
function ending(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const tail = text.slice(-limit);
  for (const boundary of [/\n\s*\n/, /\n/, /[.!?]\s/, /\s/]) {
    const at = boundary.exec(tail);
    if (at && at.index < limit / 2) return tail.slice(at.index + at[0].length).trimStart();
  }
  return tail;
}
