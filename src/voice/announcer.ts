// Holds spoken announcements until there's a natural pause: the user isn't
// speaking, the agent isn't speaking, and the user has been quiet for a moment.
// Several queued items are merged into one announcement. Questions ("ask")
// need a shorter pause than news ("announce"). An item can carry a key, so it can
// be dropped before it's spoken (e.g. a permission answered by keyboard).
import type { AgentState, UserState, VoiceEvents } from '../shared/protocol.ts';

export interface AnnouncerOptions {
  quietMsAsk?: number;
  quietMsAnnounce?: number;
  afterAgentMs?: number;
  now?: () => number;
  autoTick?: boolean;
  /** Reports queue decisions for the event log. */
  onEvent?: AnnouncerEventSink;
}

export type AnnouncerEvent = 'queued' | 'held' | 'delivered' | 'dropped';
export type AnnouncerEventSink = <K extends AnnouncerEvent>(
  type: K,
  data: VoiceEvents[`announcer.${K}`],
) => void;

interface Item {
  priority: 'ask' | 'announce';
  text: string;
  at: number;
  key?: string | undefined;
}

const EARLIER =
  "This came in before the user's latest request. Say it as earlier news, not as the answer to that request:";

export class Announcer {
  private queue: Item[] = [];
  private userState: UserState = 'listening';
  private agentState: AgentState = 'listening';
  private lastUserSpoke = 0;
  private lastAgentSpoke = 0;
  private timer?: NodeJS.Timeout | undefined;
  private lastHold: string | undefined;
  private readonly o: Required<AnnouncerOptions>;
  private deliver: (text: string) => void;

  constructor(deliver: (text: string) => void, opts: AnnouncerOptions = {}) {
    this.deliver = deliver;
    this.o = {
      quietMsAsk: 1200,
      quietMsAnnounce: 2500,
      afterAgentMs: 800,
      now: Date.now,
      autoTick: true,
      onEvent: () => {},
      ...opts,
    };
  }

  setUserState(s: UserState) {
    if (this.userState === 'speaking' && s !== 'speaking') this.lastUserSpoke = this.o.now();
    if (s === 'speaking') this.lastUserSpoke = this.o.now();
    this.userState = s;
    this.tick();
  }

  setAgentState(s: AgentState) {
    if (this.agentState === 'speaking' && s !== 'speaking') this.lastAgentSpoke = this.o.now();
    this.agentState = s;
    this.tick();
  }

  enqueue(priority: Item['priority'], text: string, key?: string) {
    this.queue.push({ priority, text, at: this.o.now(), key });
    this.o.onEvent('queued', { priority, text, pending: this.queue.length });
    this.tick();
    if (this.queue.length && this.o.autoTick && !this.timer) {
      this.timer = setInterval(() => this.tick(), 250);
      this.timer.unref?.();
    }
  }

  /**
   * The user asked for something new before the queued news was said. It is still
   * told, but as earlier news: said plainly, it sounds like the answer to the new request.
   */
  overtaken() {
    for (const item of this.queue) {
      if (item.priority !== 'announce' || item.text.startsWith(EARLIER)) continue;
      item.text = `${EARLIER} ${item.text}`;
    }
  }

  /** Remove queued items with this key. Returns true if any were dropped. */
  drop(key: string): boolean {
    const before = this.queue.length;
    this.queue = this.queue.filter((i) => i.key !== key);
    if (this.queue.length === before) return false;
    this.o.onEvent('dropped', { key, pending: this.queue.length });
    return true;
  }

  pending(): number {
    return this.queue.length;
  }

  /** Why the queue is being held, or undefined when it's clear to speak. */
  holdReason(): string | undefined {
    const now = this.o.now();
    const quiet = this.queue.some((i) => i.priority === 'ask')
      ? this.o.quietMsAsk
      : this.o.quietMsAnnounce;
    if (this.userState === 'speaking') return 'user speaking';
    if (this.agentState === 'speaking') return 'agent speaking';
    if (now - this.lastUserSpoke < quiet) return 'waiting for a pause';
    if (now - this.lastAgentSpoke < this.o.afterAgentMs) return 'agent just spoke';
    return undefined;
  }

  tick() {
    if (!this.queue.length) return;
    const hold = this.holdReason();
    if (hold) {
      // Log each change of reason once, not every tick.
      if (hold !== this.lastHold)
        this.o.onEvent('held', { reason: hold, pending: this.queue.length });
      this.lastHold = hold;
      return;
    }
    this.lastHold = undefined;
    const items = [
      ...this.queue.filter((i) => i.priority === 'announce'),
      ...this.queue.filter((i) => i.priority === 'ask'),
    ];
    this.queue = [];
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    const text =
      items.length === 1
        ? items[0]!.text
        : `There are ${items.length} updates; cover them together in two or three short sentences, questions last: ` +
          items.map((i, n) => `(${n + 1}) ${i.text}`).join(' ');
    const now = this.o.now();
    this.o.onEvent('delivered', {
      count: items.length,
      priorities: items.map((i) => i.priority),
      waitedMs: Math.max(...items.map((i) => now - i.at)),
      keys: items.flatMap((i) => (i.key ? [i.key] : [])),
      text,
    });
    this.deliver(text);
  }

  dispose() {
    if (this.timer) clearInterval(this.timer);
  }
}
