import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, chmodSync, constants, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { LK_PATH, STATE_DIR } from '../shared/paths.ts';

// `lk`, LiveKit's command-line tool, runs the voice process and owns the microphone
// and the speakers. It is not an npm package, so the first `/voice` downloads the
// official release into ~/.pi-earpiece/bin, unless `lk` is already installed.

/** A file to download, and the SHA-256 it must have. */
export interface Release {
  url: string;
  sha256: string;
}

const VERSION = '3.0.1';
const BASE = `https://github.com/livekit/livekit-cli/releases/download/v${VERSION}`;
/** From the release's checksums.txt. A download that differs is not installed. */
const RELEASES: Record<string, Release> = {
  arm64: {
    url: `${BASE}/lk_${VERSION}_darwin_arm64.tar.gz`,
    sha256: '9bd073aac69e9d1008a3c1511732ea9ab932047ff29df07e62984c278fc80c73',
  },
  x64: {
    url: `${BASE}/lk_${VERSION}_darwin_amd64.tar.gz`,
    sha256: 'a8e8d0a4418831cdbab69375cf91c6be7de7490b5dfb1bf042ef00b57a32b775',
  },
};

const runnable = (path: string) => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** The `lk` to run: the one this extension installed, else one on the PATH, else none. */
export function findLk(): string | undefined {
  if (runnable(LK_PATH)) return LK_PATH;
  return (process.env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .map((dir) => join(dir, 'lk'))
    .find(runnable);
}

/** Download `release` and put its `lk` at LK_PATH. Rejects, installing nothing, if it isn't the file expected. */
export async function installLk(release: Release | undefined = RELEASES[process.arch]) {
  if (process.platform !== 'darwin' || !release)
    throw new Error('pi-earpiece only runs on macOS for now.');
  let archive: Buffer;
  try {
    const response = await fetch(release.url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    archive = Buffer.from(await response.arrayBuffer());
  } catch (err) {
    throw new Error(
      `Couldn't download LiveKit's lk (${(err as Error).message}). Check the connection, or install it yourself: brew install livekit-cli`,
    );
  }
  if (createHash('sha256').update(archive).digest('hex') !== release.sha256)
    throw new Error("The download of LiveKit's lk isn't the file expected. Nothing was installed.");
  const dir = join(STATE_DIR, 'bin');
  const tarball = join(dir, 'lk.tar.gz');
  mkdirSync(dir, { recursive: true });
  writeFileSync(tarball, archive);
  try {
    await new Promise<void>((resolve, reject) =>
      execFile('tar', ['-xzf', tarball, '-C', dir, 'lk'], (err) => {
        if (err) reject(new Error(`Couldn't unpack LiveKit's lk: ${err.message.trim()}`));
        else resolve();
      }),
    );
    chmodSync(LK_PATH, 0o755);
  } finally {
    rmSync(tarball, { force: true });
  }
}

/** The `lk` to run, downloaded first if there is none. `notify` is told before a download starts. */
export async function ensureLk(notify: (text: string) => void = () => {}): Promise<string> {
  const found = findLk();
  if (found) return found;
  notify("Downloading LiveKit's lk, which runs the microphone and speakers (about 40 MB, once)…");
  await installLk();
  return LK_PATH;
}
