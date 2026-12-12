import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { LAUNCHER_PID_ENV } from '../../src/shared/protocol.ts';

const WATCHDOG = fileURLToPath(new URL('../../src/voice/watchdog.ts', import.meta.url));
const children: ChildProcess[] = [];

afterEach(() => children.forEach((c) => c.kill('SIGKILL')));

// Real processes, because the watchdog signals its own process and its parent:
// `lk` here is a stand-in parent that, like the real one, only starts the voice process.
it('watchdog: stops the voice process and lk when Pi or omp dies', async () => {
  const host = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  children.push(host);
  const voiceProcess = `
    import { watchLauncher } from ${JSON.stringify(WATCHDOG)};
    setTimeout(() => process.exit(1), 10_000); // so a failing test leaves nothing behind
    process.on('SIGTERM', () => process.exit(0));
    console.log(watchLauncher(undefined, 50) ? 'watching' : 'not watching');
  `;
  const lk = spawn(
    process.execPath,
    [
      '-e',
      `require('node:child_process').spawn(process.execPath, ['--input-type=module', '-e', process.argv[1]], { stdio: 'inherit' });
       setInterval(() => {}, 1000);`,
      voiceProcess,
    ],
    {
      env: { ...process.env, [LAUNCHER_PID_ENV]: String(host.pid) },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  children.push(lk);
  // Both `lk` and the voice process hold this pipe, so `close` means both are gone.
  const closed = once(lk, 'close');
  const [first] = (await once(lk.stdout, 'data')) as [Buffer];
  expect(first.toString().trim()).toBe('watching');

  host.kill('SIGKILL');
  expect(await closed).toEqual([null, 'SIGHUP']);
});
