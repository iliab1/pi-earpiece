// A voice process without a voice: what the stand-in `lk` of the end-to-end tests
// runs in place of src/voice/main.ts. It serves the real local API and says it is
// up the way the real one does, so the extension's own start and stop are tested.
import { VOICE_INFO_PATH } from '../../src/shared/paths.ts';
import { startApiServer } from '../../src/voice/api-server.ts';
import { EventLog } from '../../src/voice/event-log.ts';
import { HostBridge } from '../../src/voice/host-bridge.ts';

const log = new EventLog({ write: false });
const api = await startApiServer({
  log,
  host: new HostBridge(log),
  infoPath: VOICE_INFO_PATH,
  voice: {
    injectText: () => true,
    setMuted: () => true,
    announce: () => {},
    ask: () => {},
    cancelAsk: () => {},
  },
});
log.log('session.start', {});

// `lk` stops on `q`, and so does this.
const stop = () => void api.close().then(() => process.exit(0));
process.stdin.on('data', (data) => {
  if (String(data).includes('q')) stop();
});
process.stdin.on('end', stop);
process.on('SIGTERM', stop);
process.on('SIGHUP', stop);
