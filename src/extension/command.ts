import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { SETTINGS, getSetting } from '../shared/settings.ts';
import { settingsMenu } from './settings-menu.ts';

// The `/voice` command and the mute key: what the user can type or press.
// What those do to the voice process is in ../index.ts.

/** What the host suggests after `/voice `. */
const OPTIONS = [
  { value: 'on', label: 'on', description: 'Turn voice on' },
  { value: 'off', label: 'off', description: 'Turn voice off' },
  { value: 'mute', label: 'mute', description: 'Stop listening; it can still talk' },
  { value: 'unmute', label: 'unmute', description: 'Listen again' },
  {
    value: 'settings',
    label: 'settings',
    description: 'Voice, model, audio devices, mute key, permission questions and OpenAI API key',
  },
];

// The host takes shortcuts when it loads the extension, so a key chosen in
// `/voice settings` works from the next start of Pi or omp.
let registered: string = SETTINGS.muteKey.fallback;
/** The key that mutes and unmutes the microphone in this run of the host. */
export const muteKey = () => registered;

/** What the command and the key can do. Each takes the context of the call, for its dialogs. */
export interface VoiceControls {
  isOn(): boolean;
  start(ctx: ExtensionContext): Promise<void>;
  stop(ctx: ExtensionContext): Promise<void>;
  /** Mute, unmute, or (with no value) switch. */
  setMuted(ctx: ExtensionContext, muted?: boolean): Promise<void>;
}

export function registerVoiceCommand(pi: ExtensionAPI, voice: VoiceControls) {
  try {
    registered = getSetting('muteKey').value;
  } catch {
    // a broken settings file: /voice says so, and the usual key still works
  }
  pi.registerShortcut?.(registered as never, {
    description: 'Mute or unmute the voice microphone',
    handler: (ctx) => voice.setMuted(ctx),
  });

  pi.registerCommand('voice', {
    description:
      'Talk to this session by voice: /voice (on or off), /voice mute, /voice unmute, /voice settings',
    getArgumentCompletions: (typed) => {
      const matches = OPTIONS.filter((o) => o.value.startsWith(typed.trimStart().toLowerCase()));
      return matches.length ? matches : null;
    },
    handler: async (args, ctx) => {
      const arg = args.trim().toLowerCase();
      if (arg === 'mute' || arg === 'unmute')
        return void (await voice.setMuted(ctx, arg === 'mute'));
      if (arg === 'settings') {
        let changed: Awaited<ReturnType<typeof settingsMenu>>;
        try {
          changed = await settingsMenu(ctx.ui);
        } catch (err) {
          return ctx.ui.notify((err as Error).message, 'error');
        }
        if (!changed) return;
        return ctx.ui.notify(
          voice.isOn() && changed === 'restart'
            ? 'Saved. Turn voice off and on with /voice to use it.'
            : 'Saved.',
          'info',
        );
      }
      if (arg && arg !== 'on' && arg !== 'off')
        return ctx.ui.notify(
          'Use /voice, /voice mute, /voice unmute or /voice settings.',
          'warning',
        );
      if (voice.isOn() && arg !== 'on') await voice.stop(ctx);
      else if (!voice.isOn() && arg !== 'off') await voice.start(ctx);
    },
  });
}
