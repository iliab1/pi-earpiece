import { execFile } from 'node:child_process';
import { getSetting } from '../shared/settings.ts';
import { findLk } from './lk.ts';

// The microphone and speakers the voice process uses. `lk agent console` owns the
// audio, so it is asked which devices there are, and told which to use when it starts.

export interface AudioDevices {
  input: string[];
  output: string[];
}

/** What `lk agent console` is started with. An empty device name is the system's default. */
export interface AudioChoice {
  input: string;
  output: string;
  echoCancellation: boolean;
}

/** The device names in the table `lk agent console --list-devices` prints. */
export function parseDevices(table: string): AudioDevices {
  const devices: AudioDevices = { input: [], output: [] };
  for (const line of table.split('\n')) {
    //   2    Input    MacBook Pro Microphone                        ✓ input
    const row = /^\s*\d+\s+(Input|Output|Both)\s+(.+?)\s*(?:✓.*)?$/.exec(line);
    if (!row) continue;
    const [, type, name] = row as unknown as [string, string, string];
    if (type !== 'Output') devices.input.push(name);
    if (type !== 'Input') devices.output.push(name);
  }
  return devices;
}

/** The microphones and speakers connected now. Rejects if `lk` can't be run. */
export function listDevices(): Promise<AudioDevices> {
  return new Promise((resolve, reject) => {
    const lk = findLk();
    // The first /voice installs it.
    if (!lk) return reject(new Error('Turn voice on once with /voice to list the audio devices.'));
    execFile(
      lk,
      ['agent', 'console', '--list-devices'],
      { env: { ...process.env, LK_NO_SKILLS_PROMPT: '1' }, timeout: 5000 },
      (err, stdout) => {
        if (err) reject(new Error(`Couldn't list the audio devices: ${err.message.trim()}`));
        else resolve(parseDevices(stdout));
      },
    );
  });
}

/** The saved audio settings. Rejects if a chosen device is not connected, naming it. */
export async function chosenAudio(): Promise<AudioChoice> {
  const input = getSetting('input').value;
  const output = getSetting('output').value;
  if (input || output) {
    const devices = await listDevices();
    if (input && !devices.input.includes(input))
      throw new Error(`The microphone "${input}" isn't connected. Choose one in /voice settings.`);
    if (output && !devices.output.includes(output))
      throw new Error(`The speakers "${output}" aren't connected. Choose them in /voice settings.`);
  }
  return { input, output, echoCancellation: getSetting('echoCancellation').value !== 'off' };
}
