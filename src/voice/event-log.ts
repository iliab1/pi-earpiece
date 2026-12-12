import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { STATE_DIR } from '../shared/paths.ts';
import { type EventType, TRANSIENT_TYPES, type VoiceEvents } from '../shared/protocol.ts';

// Structured record of one voice session: one JSON object per line.
// Every layer reports here (turns, delegations, orchestrator tool calls, job
// events, announcer decisions), so a voice test can be analysed from one file,
// and the same stream feeds the local API (and so the TUI).
//
// Line shape: { t: ISO time, ms: since session start, type, ...data }
// Event types and their data are listed in events.ts. Transient events (live
// transcript, job output) go to subscribers only, not to the file.

export type LogListener = (entry: LogEntry) => void;

export interface LogEntry {
  t: string;
  ms: number;
  type: string;
  [key: string]: unknown;
}

export interface EventLogOptions {
  /** Directory for the log files. Default: sessions/ in the state directory. */
  dir?: string;
  /** Exact file to write (overrides dir). */
  path?: string;
  /** Set false to keep entries in memory only (tests). */
  write?: boolean;
  now?: () => number;
}

export class EventLog {
  readonly path: string | undefined;
  readonly entries: LogEntry[] = [];
  private readonly start: number;
  private readonly now: () => number;
  private listeners: LogListener[] = [];

  constructor(opts: EventLogOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.start = this.now();
    if (opts.path) {
      this.path = opts.path;
    } else if (opts.write !== false) {
      const dir = opts.dir ?? join(STATE_DIR, 'sessions');
      mkdirSync(dir, { recursive: true });
      const stamp = new Date(this.start).toISOString().replace(/[:.]/g, '-');
      this.path = join(dir, `${stamp}.jsonl`);
    }
  }

  log<K extends EventType>(
    type: K,
    ...data: Partial<VoiceEvents[K]> extends VoiceEvents[K] ? [VoiceEvents[K]?] : [VoiceEvents[K]]
  ): LogEntry {
    const now = this.now();
    const entry: LogEntry = {
      t: new Date(now).toISOString(),
      ms: now - this.start,
      type,
      ...data[0],
    };
    if (TRANSIENT_TYPES.has(type)) {
      for (const l of this.listeners) l(entry);
      return entry;
    }
    this.entries.push(entry);
    if (this.entries.length > 5000) this.entries.shift();
    if (this.path) {
      try {
        appendFileSync(this.path, JSON.stringify(entry) + '\n');
      } catch (err) {
        console.error('[event-log] write failed', err);
      }
    }
    for (const l of this.listeners) l(entry);
    return entry;
  }

  /** Subscribe to entries as they're logged. Returns an unsubscribe function. */
  subscribe(listener: LogListener): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }
}
