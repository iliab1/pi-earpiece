import {
  type JobContext,
  type JobProcess,
  ServerOptions,
  cli,
  defineAgent,
  voice,
} from '@livekit/agents';
import * as silero from '@livekit/agents-plugin-silero';
import type { Room } from '@livekit/rtc-node';
import { fileURLToPath } from 'node:url';
import { VOICE_INFO_PATH } from '../shared/paths.ts';
import { getSetting } from '../shared/settings.ts';
import { LiveTranscriptOutput, VoiceAgent } from './agent.ts';
import { startApiServer } from './api-server.ts';
import { loadEnv } from './env.ts';
import { EventLog } from './event-log.ts';
import { HostBridge } from './host-bridge.ts';
import { watchLauncher } from './watchdog.ts';

// The voice process, run as a LiveKit agent worker under `lk agent console`, which
// provides the microphone, speakers and echo cancellation. The extension starts
// it, follows its event stream and answers its requests over the local API.

loadEnv();

/** Silero voice activity detection. Load once per process; it's needed for barge-in. */
export function loadVAD() {
  return silero.VAD.load();
}
export type VAD = Awaited<ReturnType<typeof loadVAD>>;

/** Start the voice agent (GPT-Live) on a LiveKit session. */
export async function startVoiceSession(opts: {
  host: HostBridge;
  log: EventLog;
  vad: VAD;
  room?: Room | undefined;
}) {
  const session = new voice.AgentSession({ vad: opts.vad });
  const agent = new VoiceAgent(opts.host, opts.log);
  await session.start({ agent, ...(opts.room ? { room: opts.room } : {}) });
  // After start: the console replaces the session's outputs while starting.
  session.output.transcription = new LiveTranscriptOutput(opts.log);
  return { session, agent };
}

export default defineAgent({
  // GPT-Live drives its own turns, but the session needs a VAD to cut playback
  // when you talk over it (barge-in). Load it once per process.
  prewarm: async (proc: JobProcess) => {
    proc.userData.vad = await loadVAD();
  },
  entry: async (ctx: JobContext) => {
    const log = new EventLog();
    console.log(`[event-log] ${log.path}`);
    log.log('session.start', {
      model: getSetting('model').value,
      voice: getSetting('voice').value,
    });
    const host = new HostBridge(log);
    const { agent } = await startVoiceSession({
      host,
      log,
      vad: ctx.proc.userData.vad as VAD,
      room: ctx.room,
    });
    await ctx.connect();

    const api = await startApiServer({
      voice: agent,
      host,
      log,
      port: Number(process.env.PI_EARPIECE_PORT ?? 0),
      infoPath: VOICE_INFO_PATH,
    });
    console.log(`[api] http://127.0.0.1:${api.port}`);
    const stopWatchdog = watchLauncher();
    ctx.addShutdownCallback(async () => {
      stopWatchdog?.();
      log.log('session.end');
      await api.close();
      host.dispose();
    });
  },
});

cli.runApp(new ServerOptions({ agent: fileURLToPath(import.meta.url), agentName: 'pi-earpiece' }));
