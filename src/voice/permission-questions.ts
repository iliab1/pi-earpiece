// Permission questions the user can answer aloud.
//
// The coding session wants to do something that needs the user's leave ("run git
// push"). The voice asks; what the user says next is read here, by plain matching
// and not by a model: a clear yes or no is the answer, anything else is not, and
// the question then goes to the screen. A wrong "yes" could run something
// destructive, so "yes" has to be said plainly and "no" wins when both are heard.

export type Answer = 'yes' | 'no';

const YES = [
  'yes',
  'yeah',
  'yep',
  'yup',
  'sure',
  'ok',
  'okay',
  'allow',
  'allowed',
  'approve',
  'approved',
  'go ahead',
  'do it',
  'go for it',
  'that is fine',
  "that's fine",
  'fine',
  'please do',
];
const NO = [
  'no',
  'nope',
  'nah',
  "don't",
  'do not',
  'deny',
  'denied',
  'stop',
  'cancel',
  'wait',
  'not now',
  'never',
  'reject',
];
/** Words that may stand around a yes without changing it. */
const FILLER = [
  'please',
  'thanks',
  'thank you',
  'can you',
  'could you',
  'you can',
  'the request',
  'the command',
  'just',
  'it',
  'that',
  'this',
  'um',
  'uh',
  'oh',
  'well',
];
/** A yes is a short answer; a sentence is something else. */
const MAX_YES_WORDS = 6;

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const has = (said: string, phrase: string) => ` ${said} `.includes(` ${phrase} `);

/** What the user answered, if they answered: "no" if any no was said, "yes" only for a short, plain yes. */
export function classify(text: string): Answer | undefined {
  const said = words(text);
  if (!said) return undefined;
  if (NO.some((phrase) => has(said, phrase))) return 'no';
  if (said.split(' ').length > MAX_YES_WORDS) return undefined;
  // Every word has to belong to a yes: "yes but only the tests" is not a plain yes.
  let rest = ` ${said} `;
  let agreed = false;
  for (const phrase of [...YES].sort((a, b) => b.length - a.length))
    if (rest.includes(` ${phrase} `)) {
      rest = rest.replaceAll(` ${phrase} `, '  ');
      agreed = true;
    }
  for (const phrase of FILLER) rest = rest.replaceAll(` ${phrase} `, '  ');
  return agreed && !rest.trim() ? 'yes' : undefined;
}

/** Within this long, the same words again are the same words arriving a second way. */
const REPEAT_MS = 3000;

export class PermissionQuestions {
  /** Questions the voice has asked aloud and nobody has answered, oldest first. */
  private open: string[] = [];
  /** The last answer, so the same words arriving a second way are not read again. */
  private last: { id: string; answer: Answer; said: string; at: number } | undefined;
  /** Whether another question was asked aloud after that answer. */
  private askedSince = false;
  private now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** The voice has started asking this question aloud: an answer counts from now on. */
  asked(id: string) {
    if (this.open.includes(id)) return;
    this.open.push(id);
    this.askedSince = true;
  }

  /** The question was answered another way, or given up on. */
  close(id: string) {
    this.open = this.open.filter((open) => open !== id);
  }

  /**
   * The user said something. If it answers the question that was asked first, that
   * question is closed and returned. `fresh` is false when these same words were
   * already read a moment ago: they reach the voice process twice, as the words
   * GPT-Live hands over and as the finished turn.
   */
  heard(text: string): { id: string; answer: Answer; fresh: boolean } | undefined {
    const said = words(text);
    // The second arrival comes within a second or so. After that, the same word said
    // once a new question has been asked is the answer to that one: "yep", then "yep".
    const since = this.last && this.last.said === said ? this.now() - this.last.at : Infinity;
    if (this.last && (since < REPEAT_MS || (since < 10_000 && !this.askedSince)))
      return { id: this.last.id, answer: this.last.answer, fresh: false };
    const id = this.open[0];
    const answer = id === undefined ? undefined : classify(text);
    if (id === undefined || !answer) return undefined;
    this.close(id);
    this.last = { id, answer, said, at: this.now() };
    this.askedSince = false;
    return { id, answer, fresh: true };
  }
}
