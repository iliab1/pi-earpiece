import type { StreamEntry } from '../shared/protocol.ts';

// The spoken conversation, as the few lines shown above the prompt while voice is on.

const LABELS = { user: '🎤 You:', assistant: '🔊 Voice:' } as const;
type Role = keyof typeof LABELS;

const MAX_LINES = 4;
/** A long line keeps its end, where the new words are. */
const MAX_CHARS = 240;

interface Line {
  role: Role;
  /** Finished utterances. */
  text: string;
  /** The utterance still being spoken, as heard so far. */
  live: string;
}

export class Transcript {
  private lines: Line[] = [];

  /** Take in an event from the voice process. Returns true if what is shown changed. */
  add(entry: StreamEntry): boolean {
    if (entry.type !== 'turn' && entry.type !== 'turn.partial') return false;
    const { role, text } = entry as StreamEntry & { role: string; text: string };
    if (!(role in LABELS) || !text.trim()) return false;

    // One pause splits what someone says into several turns: keep them on one line.
    // The two can also talk at once, so an unfinished line isn't always the last one.
    const last = this.lines.at(-1);
    let line = this.lines.find((l) => l.role === role && l.live);
    if (!line && last?.role === role) line = last;
    if (!line) {
      line = { role: role as Role, text: '', live: '' };
      this.lines = [...this.lines, line].slice(-MAX_LINES);
    }
    if (entry.type === 'turn') {
      line.text += text;
      line.live = '';
    } else line.live = text;
    return true;
  }

  render(): string[] {
    return this.lines.map(({ role, text, live }) => {
      const said = (text + live).replace(/\s+/g, ' ').trim();
      return `${LABELS[role]} ${said.length > MAX_CHARS ? `…${said.slice(-MAX_CHARS)}` : said}`;
    });
  }
}
