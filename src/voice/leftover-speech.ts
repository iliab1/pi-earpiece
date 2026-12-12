// Speech the host session never got.
//
// GPT-Live decides when to delegate. It can do so mid-sentence ("…add count to the
// Notes" / "class. Don't run the tests"), or stay silent and not delegate at all.
// The words it didn't pass on are then lost, constraints included. This tracks the
// user's turns since the last delegation and, once the user has been quiet for a
// moment, hands over whatever no delegation covered.
//
// It is also the one place that knows which spoken words have already reached the
// session: `userTurn` reports the part of a turn a delegation carried, and
// `delegated` names the turns a hand-over takes with it. Both travel to the
// extension (`turn.delegated`, `host.request.covers`), so it never has to guess.

/** Timers, replaceable so a recorded session can be replayed on its own clock. */
export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as NodeJS.Timeout),
};

/** Leftover speech is only worth passing on just after a request; small talk stays with the voice. */
export function aroundCodingWork(msSinceDelegation: number): boolean {
  return msSinceDelegation < 60_000;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export class LeftoverSpeech {
  private parts: string[] = [];
  /** Text the last delegation already carried but whose turn hasn't been recorded yet. */
  private covered = '';
  private userSpeaking = false;
  private timer: unknown;
  private timers: Timers;
  private forward: (parts: string[]) => void;
  private quietMs: number;

  /** `forward` receives the utterances no delegation carried, in the order they were said. */
  constructor(
    forward: (parts: string[]) => void,
    opts: { quietMs?: number; timers?: Timers } = {},
  ) {
    this.forward = forward;
    this.quietMs = opts.quietMs ?? 2500;
    this.timers = opts.timers ?? realTimers;
  }

  /**
   * A finished user turn (or part of one). Returns the leading part of it the last
   * delegation already carried, which the host session therefore has.
   */
  userTurn(text: string): string {
    const rest = this.uncovered(text);
    // "Fix the tags" / ", but keep the API": the comma belongs to neither half.
    if (norm(rest)) {
      this.parts.push(rest.replace(/^[^\p{L}\p{N}]+/u, '').trim());
      this.arm();
    }
    return text.slice(0, text.length - rest.length);
  }

  setUserState(state: string) {
    this.userSpeaking = state === 'speaking';
    if (this.userSpeaking) this.timers.clear(this.timer);
    else this.arm();
  }

  /**
   * A delegation was made: it carries every turn so far, plus `pendingTranscript`.
   * Returns the turns collected since the last hand-over, which this one now covers.
   */
  delegated(pendingTranscript: string): string[] {
    this.timers.clear(this.timer);
    const collected = this.parts;
    this.parts = [];
    this.covered = norm(pendingTranscript);
    return collected;
  }

  dispose() {
    this.timers.clear(this.timer);
  }

  private arm() {
    this.timers.clear(this.timer);
    if (!this.parts.length || this.userSpeaking) return;
    this.timer = this.timers.set(() => {
      const parts = this.parts;
      this.parts = [];
      this.forward(parts);
    }, this.quietMs);
  }

  /** Remove the start of a turn that the last delegation already carried as pending text. */
  private uncovered(text: string): string {
    if (!this.covered) return text;
    const covered = this.covered.split(' ');
    this.covered = '';
    const words = [...text.matchAll(/[\p{L}\p{N}]+/gu)];
    if (words.length < covered.length || !covered.every((w, i) => words[i]![0].toLowerCase() === w))
      return text;
    const last = words[covered.length - 1]!;
    return text.slice(last.index + last[0].length);
  }
}
