// pi-earpiece: talk to the Pi or omp session you already have open.
//
// This is the extension's entry point. It turns voice on and off and connects the
// pieces in ./extension to the session and to the voice process (./voice), which
// has GPT-Live, the microphone and the speakers:
//
//   you speak     -> `host.request` event           -> a message to the session (requests.ts)
//   anyone talks  -> `turn` and `turn.partial`      -> shown above the prompt (voice-strip.ts)
//   a run starts  -> what was said since the last one goes into its context (context.ts)
//   a run ends    -> POST /announce                 -> the voice tells you (context.ts)
//
// ARCHITECTURE.md has the whole picture. Nothing here or in ./extension and ./shared
// may import a dependency: this code runs inside the host's process, Node for Pi
// and Bun for omp.
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { muteKey, registerVoiceCommand } from './extension/command.ts';
import { Conversation, type RunMessage, runOutcome, sessionBrief } from './extension/context.ts';
import type { LkProgress } from './extension/lk.ts';
import { VoicePermissions } from './extension/permissions.ts';
import { Requests } from './extension/requests.ts';
import { registerSpokenRenderer, spoken } from './extension/session-message.ts';
import { VoiceProcess } from './extension/voice-process.ts';
import { type Paint, VoiceStrip, progressBar } from './extension/voice-strip.ts';
import { type StreamEntry, isEvent } from './shared/protocol.ts';
import { getSetting } from './shared/settings.ts';

/** Our lines above the prompt. */
const KEY = 'earpiece';

/** OpenAI errors that trying again won't fix. */
const HOPELESS =
  /credit_balance_exhausted|insufficient_quota|billing_hard_limit_reached|invalid_api_key|account_deactivated|forbidden|model_not_found/;

export default function piEarpiece(pi: ExtensionAPI) {
  let voice: VoiceProcess | undefined;
  let muted = false;
  let ui: ExtensionContext['ui'] | undefined;
  const conversation = new Conversation();
  const requests = new Requests(pi, conversation);

  /** What is above the prompt while voice is on, or starting. */
  let strip: VoiceStrip | undefined;
  let working = false;
  const paint: Paint = (tone, text) => {
    try {
      return ui?.theme?.fg(tone, text) ?? text;
    } catch {
      return text; // a theme without this colour
    }
  };
  const show = () =>
    ui?.setWidget?.(KEY, strip?.render(paint, process.stdout.columns || undefined));

  const permissions = new VoicePermissions(pi, {
    isOn: () => voice !== undefined,
    isMuted: () => muted,
    post: (path, body) => voice?.post(path, body),
    showQuestion: (question) => {
      strip?.setQuestion(question);
      show();
    },
  });

  const stop = async () => {
    const running = voice;
    voice = undefined;
    permissions.voiceStopped();
    strip = undefined;
    show();
    await running?.stop();
  };

  /** The first /voice on a machine downloads `lk`: show how far it is, in the strip. */
  const lkProgress = (showing: VoiceStrip): LkProgress => {
    let shown = '';
    return {
      downloading: (done, total) => {
        const bar = `downloading LiveKit's lk (once)  ${progressBar(done, total)}`;
        if (bar === shown) return; // a piece too small to move it
        showing.settingUp((shown = bar));
        if (strip === showing) show();
      },
      downloaded: () => {
        showing.settingUp(undefined);
        if (strip === showing) show();
        ui?.notify?.("Downloaded LiveKit's lk, which runs the microphone and speakers.", 'info');
      },
    };
  };

  /** A voice process whose events go to the right piece. */
  const connect = (showing: VoiceStrip) => {
    const reported = new Set<string>(); // it retries, and fails the same way each time
    // A stopped VoiceProcess delivers nothing, so every entry here is from a live one
    // and is answered through the process that raised it.
    const connected = new VoiceProcess((entry: StreamEntry) => {
      if (isEvent(entry, 'host.request'))
        void requests.handle(entry, (path, body) => connected.post(path, body));
      if (isEvent(entry, 'turn')) conversation.add(entry.role, entry.text, entry.delegated);
      permissions.handle(entry);
      if (showing.handle(entry) && strip === showing) show();
      if (isEvent(entry, 'voice.error') && !reported.has(entry.message)) {
        reported.add(entry.message);
        const hopeless = HOPELESS.test(entry.code);
        ui?.notify?.(`${hopeless ? 'Voice stopped' : 'Voice problem'}: ${entry.message}`, 'error');
        if (hopeless) void stop();
      }
    }, lkProgress(showing));
    return connected;
  };

  const start = async (ctx: ExtensionContext) => {
    const showing = (strip = new VoiceStrip(muteKey()));
    const starting = connect(showing);
    show();
    try {
      // A broken settings file would stop the voice process: say so here.
      getSetting('voice');
      getSetting('model');
      await starting.start();
    } catch (err) {
      await starting.stop();
      if (strip === showing) strip = undefined;
      show();
      ui?.notify?.((err as Error).message, 'error');
      return;
    }
    voice = starting;
    muted = false;
    showing.ready();
    showing.setWorking(working);
    conversation.voiceOn();
    try {
      const messages = ctx.sessionManager
        .getBranch()
        .map((e) => (e as { message?: RunMessage }).message)
        .filter((m) => m !== undefined);
      void starting.post('/input', { mode: 'background', text: sessionBrief(ctx.cwd, messages) });
    } catch {
      // no session to describe
    }
    show();
  };

  const setMuted = async (to = !muted) => {
    if (!voice) return void ui?.notify?.('Voice is off. Turn it on with /voice.', 'warning');
    const done = (await voice.post('/voice/mute', { muted: to })) as { ok?: boolean } | undefined;
    if (!done?.ok) return void ui?.notify?.("Couldn't reach the microphone. Try again.", 'warning');
    muted = to;
    strip?.setMuted(to);
    show();
  };

  /** Dialogs go to the screen of whoever called last. */
  const from = (ctx: ExtensionContext) => void (ui = ctx.ui ?? ui);
  registerSpokenRenderer(pi);
  registerVoiceCommand(pi, {
    isOn: () => voice !== undefined,
    start: (ctx) => (from(ctx), start(ctx)),
    stop: async (ctx) => {
      from(ctx);
      await stop();
      ui?.notify?.('Voice off.', 'info');
    },
    setMuted: (ctx, to) => (from(ctx), setMuted(to)),
  });

  pi.on('session_start', (_event, ctx) => {
    from(ctx);
    try {
      permissions.register(ctx.sessionManager.getSessionId());
    } catch {
      // a host without session ids
    }
  });
  pi.on('session_shutdown', () => (permissions.dispose(), stop()));
  // Every run starts knowing what was said by voice since the last one.
  pi.on('before_agent_start', (event) => {
    const prompt = (event as { prompt?: string }).prompt;
    // Something typed: the voice should know about it too.
    if (voice && prompt && !prompt.startsWith('🎤'))
      void voice.post('/input', {
        mode: 'background',
        text: `The user typed this to the coding session: ${prompt.slice(0, 600)}`,
      });
    const said = conversation.take();
    return said ? { message: spoken(said) } : undefined;
  });
  const run = (going: boolean) => {
    working = going;
    strip?.setWorking(going);
    show();
  };
  pi.on('agent_start', () => (run(true), requests.runStarted()));
  pi.on('agent_end', (event) => {
    run(false);
    requests.runEnded();
    const outcome = runOutcome(event.messages);
    if (voice && outcome) void voice.post('/announce', { text: outcome });
  });
}
