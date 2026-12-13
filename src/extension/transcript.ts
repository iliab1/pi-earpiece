import type { StreamEntry } from '../shared/protocol.ts';

// The spoken conversation, as the last thing each side said. voice-strip.ts shows it.

const ROLES = ['user', 'assistant'] as const;
type Role = (typeof ROLES)[number];

const MAX_LINES = 2;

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
    if (!ROLES.includes(role as Role) || !text.trim()) return false;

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

  /** Who said what, oldest first. */
  said(): { role: Role; text: string }[] {
    return this.lines.map(({ role, text, live }) => ({
      role,
      text: (text + live).replace(/\s+/g, ' ').trim(),
    }));
  }
}
