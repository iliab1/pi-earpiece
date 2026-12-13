// What the extension and the voice process agree on: the voice process's local API
// (127.0.0.1 only; the extension is its client) and the events it reports.
//
//   GET  /health            -> { ok: true }                 (no token needed)
//   GET  /events?after=<n>  -> server-sent events, one StreamEvent per message
//   POST /input             { text, mode? }   (mode: context | ask | instruct | background)
//                           -> { ok, mode, chars, truncated }
//   POST /voice/mute        { muted } -> { ok, muted }
//   POST /announce          { text } -> { ok }               said at the next pause
//   POST /host/reply        { id, reply } -> { ok }          answers a `host.request` event
//   POST /ask               { id, text, answerable } -> { ok }   a permission question, asked at the next pause;
//                           if answerable, a spoken yes or no comes back as a `permission.answer` event
//   POST /ask/cancel        { id } -> { ok }                 the question was answered another way
//
// Every call except /health needs `Authorization: Bearer <token>`. The voice process writes
// its port and token to VOICE_INFO_PATH (mode 600) while it runs and removes it on close.

/** Environment variable that carries the host's pid to the voice process, which shuts down when that process dies. */
export const LAUNCHER_PID_ENV = 'PI_EARPIECE_LAUNCHER_PID';

export interface VoiceInfo {
  port: number;
  token: string;
  pid: number;
  startedAt: string;
  sessionLog?: string | undefined;
}

/** One entry of the voice process's event log, as streamed on /events. */
export interface StreamEntry {
  t: string;
  ms: number;
  type: string;
  [key: string]: unknown;
}

export interface StreamEvent {
  seq: number;
  entry: StreamEntry;
}

// ---- Events ----
// Every event the voice process reports, by type. Its event log file and the
// /events stream both carry these.

export type UserState = 'speaking' | 'listening' | 'away';
export type AgentState = 'initializing' | 'idle' | 'listening' | 'thinking' | 'speaking';

/** How text reaches the voice model: something the user typed (silent context), a question to answer aloud, a standing rule, or background about the session. */
export type InputMode = 'context' | 'ask' | 'instruct' | 'background';

export interface VoiceEvents {
  'session.start': { model?: string; voice?: string };
  'session.end': { reason?: string };

  // Voice
  'user.state': { from: UserState; to: UserState };
  'agent.state': { from: AgentState; to: AgentState };
  /** A finished utterance. `delegated` is the leading part of it the voice already handed to the session. */
  turn: { role: string; text: string; interrupted: boolean; delegated?: string | undefined };
  /** Live transcript while someone is still speaking. Not written to the log file. */
  'turn.partial': { role: 'user' | 'assistant'; text: string };
  'input.typed': { mode: InputMode; text: string; truncated: boolean };
  'voice.reconnected': { count: number };
  /** OpenAI refused something, in its own words. */
  'voice.error': { code: string; message: string };
  /** Microphone muted or unmuted (reported by whoever controls the mic). */
  'voice.muted': { muted: boolean };

  // Hand-overs to the host session
  /** GPT-Live asked for coding work: the words it had not yet shown as a turn. */
  'delegation.start': { id: string; pendingTranscript: string };
  'delegation.end': { id: string; ms: number; reply: string };
  'delegation.error': { id: string; ms: number; message: string };
  'delegation.orphaned': { id: string };
  /** Words no delegation carried, passed to the host session by us. */
  'delegation.leftover': { text: string };
  /** The user's words for the host session; the extension answers with POST /host/reply. */
  'host.request': {
    id: string;
    /** `request`: GPT-Live asked for work. `continued`: more words about the same request. */
    kind: 'request' | 'continued';
    text: string;
    /** The finished utterances these words came from, verbatim, so the extension can leave them out of the conversation it passes on. */
    covers: string[];
  };

  // Permission questions
  /** The voice has started asking a permission question aloud. */
  'permission.asked': { id: string };
  /** The user answered an answerable permission question aloud. */
  'permission.answer': { id: string; answer: 'yes' | 'no' };

  // Announcer
  'announcer.queued': { priority: 'ask' | 'announce'; text: string; pending: number };
  'announcer.held': { reason: string; pending: number };
  'announcer.delivered': {
    count: number;
    priorities: string[];
    waitedMs: number;
    text: string;
    /** The keys of the items said, for those that have one. */
    keys: string[];
  };
  'announcer.dropped': { key: string; pending: number };

  error: {
    source: string;
    kind?: string | undefined;
    label?: string | undefined;
    recoverable?: boolean | undefined;
    message: string;
  };
}

export type EventType = keyof VoiceEvents;

/** Event types that are only streamed live, never written to the log file. */
export const TRANSIENT_TYPES: ReadonlySet<string> = new Set(['turn.partial']);

/** The user's words for the coding session (a `host.request` event). */
export type HostRequest = VoiceEvents['host.request'];

/** True if a streamed entry is the given event; narrows it to that event's fields. */
export function isEvent<K extends EventType>(
  entry: StreamEntry,
  type: K,
): entry is StreamEntry & VoiceEvents[K] {
  return entry.type === type;
}
