import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { API_KEY_ENV, apiKeySource, saveApiKey } from '../shared/settings.ts';
import { type SettingName, getSetting, saveSetting } from '../shared/settings.ts';

// The `/voice settings` menu, built from the host's own dialogs so it works in Pi and omp.

const LABELS: Record<SettingName, string> = { voice: 'Voice', model: 'Model' };
const OTHER = 'Other…';

/** Names the API takes, with what to show next to them. */
const CHOICES: Record<SettingName, [name: string, about: string][]> = {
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
};

type UI = ExtensionContext['ui'];

/** Show the menu until the user leaves it. Resolves with true if anything changed. */
export async function settingsMenu(ui: UI): Promise<boolean> {
  let changed = false;
  for (;;) {
    const rows = (Object.keys(LABELS) as SettingName[]).map((name) => {
      const { value, env } = getSetting(name);
      return { name, value, env, row: `${LABELS[name]}: ${value}${env ? ` (set by ${env})` : ''}` };
    });
    const source = apiKeySource();
    const keyRow = `OpenAI API key: ${source === 'env' ? `set by ${API_KEY_ENV}` : source ? 'saved' : 'not set'}`;
    const picked = await ui.select('Voice settings', [...rows.map((r) => r.row), keyRow, 'Done']);
    if (picked === keyRow) {
      if (source === 'env')
        ui.notify(`The key is set by ${API_KEY_ENV}. Unset it to add one here.`);
      else if (await enterKey(ui)) changed = true;
      continue;
    }
    const setting = rows.find((r) => r.row === picked);
    if (!setting) return changed;
    if (setting.env) {
      ui.notify(`${LABELS[setting.name]} is set by ${setting.env}. Unset it to choose here.`);
      continue;
    }
    const value = await choose(ui, setting.name, setting.value);
    if (!value || value === setting.value) continue;
    saveSetting(setting.name, value);
    changed = true;
  }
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

async function choose(ui: UI, name: SettingName, current: string): Promise<string | undefined> {
  const rows = CHOICES[name].map(([value, about]) => ({
    value,
    row: `${value}${about && ` (${about})`}${value === current ? ' ✓' : ''}`,
  }));
  const picked = await ui.select(LABELS[name], [...rows.map((r) => r.row), OTHER]);
  if (picked === OTHER) return (await ui.input(`${LABELS[name]} name`, current))?.trim();
  return rows.find((r) => r.row === picked)?.value;
}
