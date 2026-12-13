import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

// The one line of @gotgenes/pi-permission-system's own config that spoken answers
// need: `earpiece` in its `authorizerChain`. That extension takes no yes or no from
// another extension until the user names it there. `/voice settings` offers to add
// the name, and adds it only when the user says so.

/** The name to put in `authorizerChain` for spoken answers. */
export const AUTHORIZER = 'earpiece';

/** The permission extension's config for all projects. It is a Pi extension, so it is under Pi's folder. */
export const permissionConfigPath = () =>
  join(
    process.env.PI_CODING_AGENT_DIR ?? join(homedir(), '.pi', 'agent'),
    'extensions',
    'pi-permission-system',
    'config.json',
  );

/** The config as it is: {} if there is none, undefined if it can't be read as plain JSON (it may have comments). */
function read(): Record<string, unknown> | undefined {
  let text: string;
  try {
    text = readFileSync(permissionConfigPath(), 'utf8');
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? {} : undefined;
  }
  try {
    const config: unknown = JSON.parse(text);
    if (config && typeof config === 'object' && !Array.isArray(config))
      return config as Record<string, unknown>;
  } catch {
    // comments, or broken: not ours to rewrite
  }
  return undefined;
}

const chain = (config: Record<string, unknown>) =>
  Array.isArray(config.authorizerChain) ? (config.authorizerChain as unknown[]) : [];

/** Whether spoken answers are let in; undefined if the config can't be read here. */
export function inChain(): boolean | undefined {
  const config = read();
  return config && chain(config).includes(AUTHORIZER);
}

/**
 * Add `earpiece` to the end of the chain, keeping everything else. False if the
 * file can't be read as plain JSON: then it is left alone, for the user to edit.
 */
export function addToChain(): boolean {
  const config = read();
  if (!config) return false;
  if (chain(config).includes(AUTHORIZER)) return true;
  const path = permissionConfigPath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `${JSON.stringify({ ...config, authorizerChain: [...chain(config), AUTHORIZER] }, null, 2)}\n`,
  );
  return true;
}
