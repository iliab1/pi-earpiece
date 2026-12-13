import { dedent, voice } from '@livekit/agents';
import * as openai from '@livekit/agents-plugin-openai';
import type { InputMode } from '../shared/protocol.ts';
import { getSetting } from '../shared/settings.ts';
import { Announcer } from './announcer.ts';
import type { EventLog } from './event-log.ts';
import type { HostBridge } from './host-bridge.ts';
import { LeftoverSpeech } from './leftover-speech.ts';
import { PermissionQuestions } from './permission-questions.ts';
import { withoutNoise } from './spoken-words.ts';

// GPT-Live in client delegation mode. The voice model handles the conversation;
// anything about coding work is delegated, and we pass the user's words to the
// host harness's session (host-bridge.ts). News from that session reaches the
// user through the Announcer, which waits for a natural pause.

const PERSONA = dedent`
  You are earpiece, the voice of a coding session a software engineer has open in their terminal.
  Talk like a sharp, relaxed colleague sitting next to them: short, natural, conversational replies.
  It's fine to use backchannels ("mm-hm", "yeah") and to let them think out loud without jumping in.

  The coding session does the actual work: it reads and changes code, runs commands and answers questions about the project.
  Delegate every request about that work: doing something, changing or stopping what it is doing, or asking what it found.
  Saying "on it" starts nothing: the work only begins when you hand the request over, so hand it over first.
  While it's being handled, give one very short acknowledgement ("on it"). Never say how something went unless you were told: you can't see the session's work yourself.
  When you're told what the session reported, say it in one or two short sentences in your own words: the outcome, not the details, which they can read on screen. Then let them decide what's next.
  Don't read out code, file paths or raw commands unless asked; describe them in plain words.
  Answer greetings, small talk, and general programming questions yourself without delegating.

  Sometimes the session needs the user's permission before it does something. You never give or refuse it yourself.
  When you're told to ask them, ask, and their spoken yes or no is recorded for the session; then just acknowledge it.
  When you're told a question is waiting on screen, say so; they answer it there.
  If they want to approve something and no question is waiting (it was already refused, or it timed out), delegate a request to try it again. Don't put the question yourself: wait until you're told to ask.

  They may also type or paste text (errors, file paths, code) while talking. It reaches you as context.
  Don't read pastes aloud or comment on them unprompted; use them when they refer to "this" or ask about it.
`;

/** What GPT-Live is told when words it kept to itself started nothing in the session. */
export const notHandedOver = (text: string) =>
  `You did not hand this to the coding session, so it has not seen it and no work has started: "${text}". ` +
  'If it asks for coding work, hand it over now. Until you have handed something over and been told the outcome, do not say it is being done or how it went.';

export class VoiceAgent extends voice.Agent {
  private host: HostBridge;
  private log: EventLog;
  // Bumped each time GPT-Live reconnects. A delegation from before a reconnect can
  // no longer be answered by id (the plugin drops it), so its reply goes out as news.
  private generation = 0;
  // Words GPT-Live heard but didn't delegate. The extension passes them on only
  // while the session is working, so small talk stays with the voice.
  private leftover = new LeftoverSpeech((parts) => void this.forwardLeftover(parts));
  private announcer = new Announcer(
    (text) => {
      console.log(`[announce] ${text.slice(0, 160)}`);
      this.live()?.appendCommentary(text);
    },
    {
      onEvent: (type, data) => {
        this.log.log(`announcer.${type}`, data);
        // A permission question is being said: a yes or no counts from now on.
        if (type !== 'delivered') return;
        for (const id of (data as { keys: string[] }).keys)
          if (this.answerable.has(id)) {
            this.questions.asked(id);
            this.log.log('permission.asked', { id });
          }
      },
    },
  );
  // Permission questions the user may answer aloud (permission-questions.ts).
  private questions = new PermissionQuestions();
  private answerable = new Set<string>();

  muted = false;

  constructor(host: HostBridge, log: EventLog) {
    super({
      instructions: PERSONA,
      llm: new openai.realtime.GPTLiveModel({
        model: getSetting('model').value,
        voice: getSetting('voice').value,
        delegation: 'client',
      }),
    });
    this.host = host;
    this.log = log;
  }

  private live(): openai.realtime.GPTLiveSession | undefined {
    const s = this.duplexSession;
    return s instanceof openai.realtime.GPTLiveSession ? s : undefined;
  }

  /**
   * Text the user typed or pasted while talking.
   *   context  -> silent context; the model uses it when they refer to it
   *   ask      -> the model responds to it aloud now
   *   instruct -> a standing rule for the rest of the session
   *   background -> what the coding session is doing, said by the extension
   * Returns false if the voice session isn't ready.
   */
  injectText(mode: InputMode, text: string): boolean {
    const live = this.live();
    if (!live) return false;
    if (mode === 'context')
      live.appendThinking(`The user typed/pasted (don't read it aloud unless asked):\n${text}`);
    else if (mode === 'background') live.appendThinking(text);
    else if (mode === 'ask')
      live.appendCommentary(`The user typed this; respond to it now: ${text}`);
    else live.appendInstructions(text);
    return true;
  }

  /** Mute or unmute the microphone. It can still finish what it's saying. False if the voice session isn't ready. */
  setMuted(muted: boolean): boolean {
    const live = this.live();
    if (!live) return false;
    if (muted) live.muteInput();
    else live.unmuteInput();
    this.muted = muted;
    this.log.log('voice.muted', { muted });
    return true;
  }

  /** Say something to the user at the next pause. */
  announce(text: string): void {
    this.announcer.enqueue('announce', text);
  }

  /** Ask a permission question at the next pause; questions need a shorter pause than news. */
  ask(id: string, text: string, answerable: boolean): void {
    if (answerable) this.answerable.add(id);
    this.announcer.enqueue('ask', text, id);
  }

  /** A permission question was answered another way. */
  cancelAsk(id: string): void {
    this.answerable.delete(id);
    this.questions.close(id);
    this.announcer.drop(id);
  }

  /**
   * The user's words, if they answer a permission question that was asked aloud.
   * The answer is reported once; true means the words were an answer, and so are
   * not a request, a follow-up or part of the conversation the session gets.
   */
  private answersQuestion(text: string): boolean {
    if (this.muted) return false;
    const answered = this.questions.heard(text);
    if (!answered) return false;
    if (answered.fresh) {
      this.answerable.delete(answered.id);
      console.log(`[permission] ${answered.id}: ${answered.answer}`);
      this.log.log('permission.answer', { id: answered.id, answer: answered.answer });
    }
    return true;
  }

  override async onEnter(): Promise<void> {
    const live = this.live();
    if (!live) throw new Error('Expected GPTLiveSession');

    live.on('delegation_created', (d: openai.realtime.GPTLiveDelegation) => void this.delegate(d));
    // The plugin reconnects inside the same session object, so these listeners survive.
    live.on('session_reconnected', () => {
      this.generation++;
      console.log(`[gpt-live] reconnected (${this.generation})`);
      this.log.log('voice.reconnected', { count: this.generation });
    });

    // The session's own error event drops OpenAI's explanation.
    live.on('openai_server_event_received', (e) => {
      if (e.type !== 'error') return;
      const { code, type, message } = e.error ?? {};
      this.log.log('voice.error', {
        code: code ?? type ?? '',
        message: message ?? 'Unknown error from OpenAI.',
      });
    });

    // Speaking state drives the announcer's "wait for a pause" gate.
    this.session.on(voice.AgentSessionEventTypes.UserStateChanged, (e) => {
      this.log.log('user.state', { from: e.oldState, to: e.newState });
      this.announcer.setUserState(e.newState);
      this.leftover.setUserState(e.newState);
    });
    this.session.on(voice.AgentSessionEventTypes.AgentStateChanged, (e) => {
      this.log.log('agent.state', { from: e.oldState, to: e.newState });
      this.announcer.setAgentState(e.newState);
    });
    this.session.on(voice.AgentSessionEventTypes.UserInputTranscribed, (e) => {
      const text = withoutNoise(e.transcript);
      if (!e.isFinal && text.trim()) this.log.log('turn.partial', { role: 'user', text });
    });
    this.session.on(voice.AgentSessionEventTypes.ConversationItemAdded, (e) => {
      if (e.item.type !== 'message') return;
      const item = e.item;
      // A cry or a cough is in the transcript as "[cry]": not something the user said.
      // The voice's own "[chuckle]" is not words either.
      const text = withoutNoise(item.textContent ?? '');
      if (!text.trim()) return;
      // A yes or no to a permission question is for the extension alone.
      const answer = item.role === 'user' && this.answersQuestion(text);
      // The part of it a delegation already carried: the host session has those words
      // as a request of its own, so the extension leaves them out of the conversation.
      const delegated = item.role === 'user' && !answer ? this.leftover.userTurn(text) : '';
      this.log.log('turn', {
        role: item.role,
        text,
        interrupted: item.interrupted,
        ...(delegated ? { delegated } : {}),
      });
    });
    this.session.on(voice.AgentSessionEventTypes.Error, (e) => {
      // The event wraps the real Error: { type, label, error, recoverable }.
      const err = e.error as {
        type?: string;
        label?: string;
        error?: unknown;
        recoverable?: boolean;
      };
      const inner =
        err.error instanceof Error ? err.error.message : JSON.stringify(err.error ?? err);
      this.log.log('error', {
        source: 'session',
        kind: err.type,
        label: err.label,
        recoverable: err.recoverable,
        message: inner,
      });
    });
  }

  override async onExit(): Promise<void> {
    this.announcer.dispose();
    this.leftover.dispose();
  }

  /** Offer the extension what the user said but GPT-Live never delegated, without saying anything. */
  private async forwardLeftover(parts: string[]) {
    const text = parts.join(' ');
    console.log(`[leftover] "${text}"`);
    this.log.log('delegation.leftover', { text });
    const reply = await this.host.handleSpeech(text, 'continued', parts);
    // The session is idle and did not take these words: nothing is being done about
    // them. GPT-Live sometimes says "on it" without handing over, and then makes up
    // a result. Tell it, silently, where things stand.
    if (!reply) this.live()?.appendThinking(notHandedOver(text));
  }

  private async delegate(d: openai.realtime.GPTLiveDelegation) {
    // GPT-Live can delegate mid-sentence: send the turns since the last hand-over too.
    const pending = withoutNoise(d.pendingTranscript);
    // GPT-Live may hand over the user's yes or no as if it were a request.
    if (this.answersQuestion(pending)) {
      this.log.log('delegation.start', { id: d.id, pendingTranscript: d.pendingTranscript });
      this.live()?.appendCommentary('Their answer was recorded. Only acknowledge it, briefly.', {
        delegationId: d.id,
      });
      return;
    }
    const earlier = this.leftover.delegated(pending);
    const said = [...earlier, pending]
      .map((s) => s.trim())
      .filter(Boolean)
      .join(' ');
    const t0 = Date.now();
    const generation = this.generation;
    // Answer the delegation by id, or, if the voice connection was replaced meanwhile,
    // as an announcement at the next pause.
    const answer = (text: string) => {
      if (generation === this.generation)
        this.live()?.appendCommentary(text, { delegationId: d.id });
      else {
        this.log.log('delegation.orphaned', { id: d.id });
        this.announcer.enqueue('announce', `About what the user asked a moment ago: ${text}`);
      }
    };
    this.log.log('delegation.start', { id: d.id, pendingTranscript: d.pendingTranscript });
    // Handed over a sound and no words: there is nothing to ask the session.
    if (!said) return answer("That wasn't a request: nothing was passed to the session.");
    // News still waiting to be said is now older than what the user just asked.
    this.announcer.overtaken();
    console.log(`[delegation] ${d.id}: "${said}"`);
    try {
      const reply = await this.host.handleSpeech(said, 'request', earlier);
      this.log.log('delegation.end', { id: d.id, ms: Date.now() - t0, reply });
      answer(reply || 'Done.');
    } catch (err) {
      this.log.log('delegation.error', {
        id: d.id,
        ms: Date.now() - t0,
        message: (err as Error).message,
      });
      answer("Sorry, that didn't go through on my side.");
    }
  }
}

/**
 * Receives the agent's words while it speaks and reports them as live transcript
 * (`turn.partial`), at most every `everyMs`. The final text still arrives as a
 * normal `turn` when the utterance ends.
 *
 * Implements LiveKit's TextOutput interface (captureText / flush / attach hooks).
 * The base class isn't exported by @livekit/agents, so session.ts casts it.
 */
export class LiveTranscriptOutput {
  private text = '';
  private lastSent = 0;
  private log: EventLog;
  private everyMs: number;

  constructor(log: EventLog, everyMs = 150) {
    this.log = log;
    this.everyMs = everyMs;
  }

  async captureText(chunk: string | { text: string }): Promise<void> {
    this.text += typeof chunk === 'string' ? chunk : chunk.text;
    const now = Date.now();
    const text = withoutNoise(this.text);
    if (now - this.lastSent < this.everyMs || !text.trim()) return;
    this.lastSent = now;
    this.log.log('turn.partial', { role: 'assistant', text });
  }

  flush(): void {
    this.text = '';
    this.lastSent = 0;
  }

  onAttached(): void {}
  onDetached(): void {}
}
