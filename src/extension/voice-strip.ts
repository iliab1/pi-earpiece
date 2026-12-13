import type { StreamEntry } from '../shared/protocol.ts';
import { isEvent } from '../shared/protocol.ts';
import { Transcript } from './transcript.ts';

// The strip above the prompt while voice is on: one line that says what the voice is
// doing right now, then the last thing each side said.
//
//   ● listening   alt+s mute · /voice off
//   you    have a look at how the watchdog shuts down
//   voice  On it.

/** Colours of the host's theme that both Pi and omp have. */
export type Tone = 'accent' | 'muted' | 'dim' | 'error' | 'success' | 'warning';
/** Colours a piece of text. Without a theme, the text is returned as it is. */
export type Paint = (tone: Tone, text: string) => string;

const plain: Paint = (_tone, text) => text;
const LABELS = { user: 'you  ', assistant: 'voice' } as const;

/** `████████░░░░░░░░  52%  20 of 38 MB`, or just the megabytes when the total isn't known. */
export function progressBar(done: number, total: number, width = 20): string {
  const mb = (bytes: number) => Math.round(bytes / 1_000_000);
  if (total <= 0) return `${mb(done)} MB`;
  const part = Math.min(1, done / total);
  const filled = Math.round(part * width);
  return `${'█'.repeat(filled)}${'░'.repeat(width - filled)}  ${Math.round(part * 100)}%  ${mb(done)} of ${mb(total)} MB`;
}

export class VoiceStrip {
  private transcript = new Transcript();
  private started = false;
  private setup: string | undefined;
  private question: { text: string; how: string } | undefined;
  private muted = false;
  private working = false;
  private userSpeaking = false;
  private voiceSpeaking = false;
  private muteKey: string;

  constructor(muteKey = 'alt+s') {
    this.muteKey = muteKey;
  }

  /** What is taking time before voice can start, such as a download; undefined when it is over. */
  settingUp(what: string | undefined) {
    this.setup = what;
  }

  /** A permission question that is waiting for the user; undefined when none is. */
  setQuestion(question: { text: string; how: string } | undefined) {
    this.question = question;
  }

  /** The voice process is up and listening. */
  ready() {
    this.started = true;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
  }

  /** The session is, or is no longer, in the middle of a run. */
  setWorking(working: boolean) {
    this.working = working;
  }

  /** Take in an event from the voice process. Returns true if what is shown changed. */
  handle(entry: StreamEntry): boolean {
    if (isEvent(entry, 'user.state')) return this.set('userSpeaking', entry.to === 'speaking');
    if (isEvent(entry, 'agent.state')) return this.set('voiceSpeaking', entry.to === 'speaking');
    if (isEvent(entry, 'voice.muted')) return this.set('muted', entry.muted);
    return this.transcript.add(entry);
  }

  /** The lines to show, `width` columns wide at most. */
  render(paint: Paint = plain, width = 100): string[] {
    const [tone, dot, state, hint] = this.state();
    const said = this.transcript.said();
    return [
      `${paint(tone, `${dot} ${state}`)}   ${paint('dim', hint)}`,
      ...said.map(({ role, text }, i) => {
        // A long line keeps its end, where the new words are.
        const room = Math.max(20, width - LABELS[role].length - 4);
        const words = text.length > room ? `…${text.slice(1 - room)}` : text;
        const latest = i === said.length - 1;
        return `${paint(role === 'user' ? 'accent' : 'muted', LABELS[role])}  ${latest ? words : paint('dim', words)}`;
      }),
    ];
  }

  private state(): [Tone, string, string, string] {
    const off = '/voice off';
    if (!this.started) return ['muted', '○', this.setup ?? 'voice starting…', ''];
    // The session is held up until the user answers: that comes before everything else.
    if (this.question) return ['warning', '●', this.question.text, this.question.how];
    if (this.muted) return ['error', '●', 'muted', `${this.muteKey} to talk · ${off}`];
    const hint = `${this.muteKey} mute · ${off}`;
    if (this.userSpeaking) return ['success', '●', 'hearing you', hint];
    if (this.voiceSpeaking) return ['accent', '●', 'speaking', hint];
    if (this.working) return ['warning', '●', 'session working', hint];
    return ['success', '●', 'listening', hint];
  }

  private set(what: 'muted' | 'userSpeaking' | 'voiceSpeaking', to: boolean): boolean {
    const changed = this[what] !== to;
    this[what] = to;
    return changed;
  }
}
