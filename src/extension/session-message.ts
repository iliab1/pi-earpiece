import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { spokenLines } from './context.ts';
import type { Paint } from './voice-strip.ts';

// The spoken conversation as a message in the session. The model gets all of it; on
// screen it is one quiet line, and the conversation itself when the user expands it.

const TYPE = 'earpiece';

/** How the spoken conversation is stored in the session. */
export const spoken = (content: string) => ({ customType: TYPE, content, display: true });

/** Break `text` into lines of `width` columns, at spaces where there are any. */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = '';
    }
    line = line ? `${line} ${word}` : word;
    for (; line.length > width; line = line.slice(width)) lines.push(line.slice(0, width));
  }
  return line ? [...lines, line] : lines;
}

/** The lines of the message as shown: a summary, or what was said when expanded. */
export function spokenView(content: string, expanded: boolean, width: number, paint: Paint) {
  const said = spokenLines(content);
  const indent = '  ';
  if (!said.length) return [paint('dim', `${indent}voice  the session was told how voice works`)];
  const count = `${said.length} ${said.length === 1 ? 'line' : 'lines'}`;
  const summary = paint(
    'dim',
    `${indent}voice  ${count} of the conversation shared with the session`,
  );
  if (!expanded) return [summary];
  return [
    summary,
    ...said.flatMap(({ who, text }) =>
      wrap(text, Math.max(20, width - 11)).map(
        (line, i) =>
          `${indent}  ${paint(who === 'you' ? 'accent' : 'muted', i ? '     ' : who.padEnd(5))}  ${line}`,
      ),
    ),
  ];
}

/** Show our messages our way. Hosts without message renderers show them their own way. */
export function registerSpokenRenderer(pi: ExtensionAPI) {
  (pi as Partial<ExtensionAPI>).registerMessageRenderer?.(TYPE, (message, options, theme) => {
    const paint: Paint = (tone, text) => {
      try {
        return theme.fg(tone, text);
      } catch {
        return text; // a theme without this colour
      }
    };
    const content = typeof message.content === 'string' ? message.content : '';
    return {
      render: (width: number) => spokenView(content, options.expanded, width, paint),
      invalidate: () => {},
    };
  });
}
