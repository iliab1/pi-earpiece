import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeLk } from '../helpers/fake-lk.ts';
import { tempHome } from '../helpers/home.ts';

let lk: typeof import('../../src/extension/lk.ts');
let home: string;
const installed = () => join(home, 'bin', 'lk');

/** A release archive as LiveKit ships it: `lk` and a few other files. */
function release() {
  const dir = mkdtempSync(join(tmpdir(), 'pi-earpiece-release-'));
  writeFileSync(join(dir, 'lk'), '#!/bin/sh\necho "lk version 3.0.1"\n');
  writeFileSync(join(dir, 'LICENSE'), 'Apache');
  execFileSync('tar', ['-czf', join(dir, 'lk.tar.gz'), '-C', dir, 'lk', 'LICENSE']);
  const archive = readFileSync(join(dir, 'lk.tar.gz'));
  return { archive, sha256: createHash('sha256').update(archive).digest('hex') };
}
const serves = (body: Buffer, status = 200) =>
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(new Uint8Array(body), {
        status,
        headers: { 'content-length': String(body.length) },
      }),
  );

beforeEach(async () => {
  ({ home } = tempHome());
  vi.stubEnv('PATH', '/usr/bin:/bin'); // no lk
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
  lk = await import('../../src/extension/lk.ts');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('findLk', () => {
  it('finds none on a machine without it', () => {
    expect(lk.findLk()).toBeUndefined();
  });

  it('finds one on the PATH', () => {
    fakeLk();
    expect(lk.findLk()).toMatch(/pi-earpiece-lk-.*\/lk$/);
  });

  it('prefers the one this extension installed', () => {
    fakeLk();
    mkdirSync(join(home, 'bin'));
    writeFileSync(installed(), '#!/bin/sh\n');
    chmodSync(installed(), 0o755);
    expect(lk.findLk()).toBe(installed());
  });
});

describe('installLk', () => {
  it('puts the lk of a release in ~/.pi-earpiece/bin, runnable, and nothing else', async () => {
    const { archive, sha256 } = release();
    serves(archive);
    await lk.installLk({ url: 'https://example.test/lk.tar.gz', sha256 });
    expect(execFileSync(installed(), { encoding: 'utf8' })).toBe('lk version 3.0.1\n');
    expect(existsSync(join(home, 'bin', 'LICENSE'))).toBe(false);
    expect(existsSync(join(home, 'bin', 'lk.tar.gz'))).toBe(false);
  });

  it('reports how far the download is, from nothing to all of it, then that it is installed', async () => {
    const { archive, sha256 } = release();
    serves(archive);
    const seen: string[] = [];
    await lk.installLk(
      { url: 'https://example.test/lk.tar.gz', sha256 },
      {
        downloading: (done, total) => seen.push(`${done}/${total}`),
        downloaded: () => seen.push('installed'),
      },
    );
    expect(seen[0]).toBe(`0/${archive.length}`);
    expect(seen.slice(-2)).toEqual([`${archive.length}/${archive.length}`, 'installed']);
  });

  it('installs nothing when the download is not the file expected', async () => {
    serves(release().archive);
    await expect(
      lk.installLk({ url: 'https://example.test/lk.tar.gz', sha256: 'a'.repeat(64) }),
    ).rejects.toThrow("isn't the file expected. Nothing was installed.");
    expect(existsSync(installed())).toBe(false);
  });

  it('says how to install it by hand when the download fails', async () => {
    serves(Buffer.from('not found'), 404);
    await expect(
      lk.installLk({ url: 'https://example.test/lk.tar.gz', sha256: '' }),
    ).rejects.toThrow(/Couldn't download LiveKit's lk \(HTTP 404\).*brew install livekit-cli/);
  });

  it('refuses on anything but a Mac', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
    await expect(lk.installLk()).rejects.toThrow('only runs on macOS');
  });
});

describe('ensureLk', () => {
  it('uses the lk that is there without downloading or saying anything', async () => {
    fakeLk();
    const downloading = vi.fn();
    expect(await lk.ensureLk({ downloading })).toMatch(/\/lk$/);
    expect(downloading).not.toHaveBeenCalled();
  });

  it('downloads it when there is none', async () => {
    serves(Buffer.from('x'), 500);
    await expect(lk.ensureLk()).rejects.toThrow(/Couldn't download/);
  });
});
