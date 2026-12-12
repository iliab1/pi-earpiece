import { LAUNCHER_PID_ENV } from '../shared/protocol.ts';

// When the voice process was started by the extension, the launcher's pid arrives in
// LAUNCHER_PID_ENV. If the launcher dies without quitting (crash, kill -9,
// closed window), nobody would stop `lk agent console` and this process. So:
// SIGTERM ourselves (the agent shuts down gracefully and logs session.end), and on
// exit send SIGHUP to `lk`, our parent, which ignores SIGTERM but exits on SIGHUP.
// Order matters: an `lk` stopped first leaves the agent running.

export function watchLauncher(
  pid = Number(process.env[LAUNCHER_PID_ENV]),
  everyMs = 1000,
): (() => void) | undefined {
  if (!pid) return undefined;
  const lk = process.ppid;
  const timer = setInterval(() => {
    if (alive(pid)) return;
    clearInterval(timer);
    console.log(`[watchdog] launcher ${pid} is gone; shutting down`);
    process.once('exit', () => {
      try {
        process.kill(lk, 'SIGHUP');
      } catch {
        // already gone
      }
    });
    process.kill(process.pid, 'SIGTERM');
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}
