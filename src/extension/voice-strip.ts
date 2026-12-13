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

export class VoiceStrip {
  private transcript = new Transcript();
  private started = false;
  private muted = false;
  private working = false;
  private userSpeaking = false;
  private voiceSpeaking = false;
  private muteKey: string;

  constructor(muteKey = 'alt+s') {
    this.muteKey = muteKey;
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
    if (!this.started) return ['muted', '○', 'voice starting…', ''];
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
