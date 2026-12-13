import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { API_KEY_ENV, apiKeySource, saveApiKey } from '../shared/settings.ts';
import { type SettingName, getSetting, saveSetting } from '../shared/settings.ts';
import { listDevices } from './audio-devices.ts';
import { AUTHORIZER, addToChain, inChain, permissionConfigPath } from './permission-config.ts';

// The `/voice settings` menu, built from the host's own dialogs so it works in Pi and omp.

const LABELS: Record<SettingName, string> = {
  voice: 'Voice',
  model: 'Model',
  input: 'Microphone',
  output: 'Speakers',
  echoCancellation: 'Echo cancellation',
  muteKey: 'Mute key',
  permissions: 'Permission questions',
};
const OTHER = 'Other…';
/** A device setting with no name saved. */
const SYSTEM_DEFAULT = 'system default';

/** Names the API takes, with what to show next to them. */
const CHOICES: Record<
  'voice' | 'model' | 'echoCancellation' | 'muteKey' | 'permissions',
  [name: string, about: string][]
> = {
  // https://developers.openai.com/api/docs/guides/live-conversations.md#voice-options
  // (marin is the API's default; cedar comes from LiveKit's list of GPT-Live voices.)
  voice: [
    ['marin', 'default'],
    ['cedar', ''],
    ['gleam', 'English, North American, feminine'],
    ['meridian', 'English, North American, masculine'],
    ['delta', 'English, Southern U.S., feminine'],
    ['cinder', 'English, Southern U.S., masculine'],
    ['halo', 'English, British, feminine'],
    ['vesper', 'English, British, masculine'],
    ['willow', 'English, Irish, feminine'],
    ['stone', 'English, Irish, masculine'],
    ['pearl', 'English, Australian, feminine'],
    ['quartz', 'English, Australian, feminine'],
    ['ripple', 'English, Australian, masculine'],
    ['beacon', 'English, Filipino, masculine'],
    ['calandria', 'Spanish, Argentine, feminine'],
    ['compas', 'Spanish, Argentine, masculine'],
    ['hornero', 'Spanish, Argentine, masculine'],
    ['luciernaga', 'Spanish, Mexican, feminine'],
    ['destello', 'Spanish, Mexican, masculine'],
    ['bossa', 'Portuguese, Brazilian, feminine'],
    ['tempo', 'Portuguese, Brazilian, masculine'],
    ['nuri', 'German, feminine'],
    ['juni', 'German, feminine'],
    ['flitz', 'German, masculine'],
    ['brise', 'French, feminine'],
    ['sillage', 'French, masculine'],
    ['nira', 'Hindi, feminine'],
    ['harema', 'Japanese, feminine'],
    ['shida', 'Japanese, masculine'],
    ['noeul', 'Korean, feminine'],
  ],
  model: [
    ['gpt-live-1.1', 'default'],
    ['gpt-live-1', 'older'],
  ],
  echoCancellation: [
    ['on', 'default'],
    ['off', 'only with headphones: otherwise the voice hears itself'],
  ],
  muteKey: [
    ['alt+s', 'default; Option+S on a Mac'],
    ['alt+m', ''],
    ['ctrl+]', 'if Option does not act as Alt in your terminal'],
    ['f8', ''],
  ],
  // For Pi with @gotgenes/pi-permission-system; without it nothing asks.
  permissions: [
    ['say', 'default; the voice says the session is waiting, you answer on screen'],
    ['answer', 'the voice asks, and you say yes or no'],
    ['off', 'not spoken'],
  ],
};

type UI = ExtensionContext['ui'];

/** These apply as soon as they are saved; the others when the voice process next starts. */
const AT_ONCE: readonly SettingName[] = ['permissions', 'muteKey'];

/**
 * Show the menu until the user leaves it. Resolves with what changed: nothing,
 * something that applies by itself (`saved`), or something the voice process only
 * reads when it starts (`restart`).
 */
export async function settingsMenu(ui: UI): Promise<false | 'saved' | 'restart'> {
  let changed: false | 'saved' | 'restart' = false;
  for (;;) {
    const rows = (Object.keys(LABELS) as SettingName[]).map((name) => {
      const { value, env } = getSetting(name);
      const row = `${LABELS[name]}: ${value || SYSTEM_DEFAULT}${env ? ` (set by ${env})` : ''}`;
      return { name, value, env, row };
    });
    const source = apiKeySource();
    const keyRow = `OpenAI API key: ${source === 'env' ? `set by ${API_KEY_ENV}` : source ? 'saved' : 'not set'}`;
    const picked = await ui.select('Voice settings', [...rows.map((r) => r.row), keyRow, 'Done']);
    if (picked === keyRow) {
      if (source === 'env')
        ui.notify(`The key is set by ${API_KEY_ENV}. Unset it to add one here.`);
      else if (await enterKey(ui)) changed = 'restart';
      continue;
    }
    const setting = rows.find((r) => r.row === picked);
    if (!setting) return changed;
    if (setting.env) {
      ui.notify(`${LABELS[setting.name]} is set by ${setting.env}. Unset it to choose here.`);
      continue;
    }
    const value = await choose(ui, setting.name, setting.value);
    if (value === undefined || value === setting.value) continue;
    saveSetting(setting.name, value);
    if (!AT_ONCE.includes(setting.name)) changed = 'restart';
    else changed ||= 'saved';
    if (setting.name === 'muteKey')
      ui.notify(`${value} mutes and unmutes once you restart Pi or omp.`);
    if (setting.name === 'permissions' && value === 'answer') await letAnswersIn(ui);
  }
}

/**
 * Spoken answers count only once the permission extension's own config names
 * `earpiece`. Offer to add it; that file is the user's, so nothing is written unasked.
 */
async function letAnswersIn(ui: UI) {
  const path = permissionConfigPath();
  const line = `"authorizerChain": ["${AUTHORIZER}"]`;
  const listed = inChain();
  if (listed) return;
  const ADD = `Add it to ${path}`;
  if (
    listed === false &&
    (await ui.select(`A spoken yes or no counts once pi-permission-system's config has ${line}`, [
      ADD,
      'I will add it myself',
    ])) === ADD &&
    addToChain()
  )
    return ui.notify(`Added. The voice now asks, and you say yes or no.`);
  ui.notify(`Until ${path} has ${line}, you answer on screen.`);
}

async function enterKey(ui: UI): Promise<boolean> {
  // `secret` hides the typing in omp. Pi has no such option and ignores it.
  const key = (await ui.input('OpenAI API key', 'sk-...', { secret: true } as object))?.trim();
  if (!key) return false;
  try {
    saveApiKey(key);
    return true;
  } catch (err) {
    ui.notify((err as Error).message, 'error');
    return false;
  }
}

/** The value picked for a setting, or undefined if the user backed out. */
async function choose(ui: UI, name: SettingName, current: string): Promise<string | undefined> {
  if (name === 'input' || name === 'output') return chooseDevice(ui, name, current);
  const rows = CHOICES[name].map(([value, about]) => ({
    value,
    row: `${value}${about && ` (${about})`}${value === current ? ' ✓' : ''}`,
  }));
  // Voices and models can be newer than this list. The other two have no other values.
  const other = name === 'echoCancellation' || name === 'permissions' ? [] : [OTHER];
  const picked = await ui.select(LABELS[name], [...rows.map((r) => r.row), ...other]);
  if (picked === OTHER && name === 'muteKey') return typedKey(ui, current);
  if (picked === OTHER)
    return (await ui.input(`${LABELS[name]} name`, current))?.trim() || undefined;
  return rows.find((r) => r.row === picked)?.value;
}

/** A key as the host names keys: modifiers joined with +, then one key. */
const KEY =
  /^((ctrl|alt|shift)\+)*([a-z0-9]|f\d{1,2}|[[\];',./\\`=-]|space|enter|tab|escape|up|down|left|right)$/;

async function typedKey(ui: UI, current: string): Promise<string | undefined> {
  const typed = (await ui.input('Mute key, like alt+m, ctrl+shift+m or f8', current))
    ?.trim()
    .toLowerCase()
    .replace(/\s*\+\s*/g, '+');
  if (!typed) return undefined;
  if (KEY.test(typed)) return typed;
  ui.notify(`"${typed}" isn't a key. Write it like alt+m, ctrl+shift+m or f8.`, 'error');
  return undefined;
}

/** A device that is connected now, or '' for the system's default. */
async function chooseDevice(
  ui: UI,
  name: 'input' | 'output',
  current: string,
): Promise<string | undefined> {
  let names: string[];
  try {
    names = (await listDevices())[name];
  } catch (err) {
    ui.notify((err as Error).message, 'error');
    return undefined;
  }
  // The one saved may be unplugged: show it, so it is clear what is set.
  const gone = current && !names.includes(current) ? [current] : [];
  const rows = [
    { value: '', row: SYSTEM_DEFAULT },
    ...names.map((value) => ({ value, row: value })),
    ...gone.map((value) => ({ value, row: `${value} (not connected)` })),
  ].map((r) => ({ value: r.value, row: `${r.row}${r.value === current ? ' ✓' : ''}` }));
  const picked = await ui.select(
    LABELS[name],
    rows.map((r) => r.row),
  );
  return rows.find((r) => r.row === picked)?.value;
}
