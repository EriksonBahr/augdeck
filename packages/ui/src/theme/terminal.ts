import type { ITheme } from '@xterm/xterm';
import { tokenValue } from './token';

export const TERMINAL_FONT_SIZE = 13;

/** Values, not variables: xterm paints them itself. Background and foreground are `--bg-terminal` and `--text`. */
export const TERMINAL_THEME: ITheme = {
  background: '#0b0d10',
  foreground: '#e7e9ee',
  cursor: '#e7e9ee',
  cursorAccent: '#0b0d10',
  selectionBackground: '#8c9eff4d',
  black: '#484f58',
  red: '#ff7b72',
  green: '#3fb950',
  yellow: '#d29922',
  blue: '#8c9eff',
  magenta: '#bc8cff',
  cyan: '#39c5cf',
  white: '#b1bac4',
  brightBlack: '#6e7681',
  brightRed: '#ffa198',
  brightGreen: '#56d364',
  brightYellow: '#e3b341',
  brightBlue: '#aab6ff',
  brightMagenta: '#d2a8ff',
  brightCyan: '#56d4dd',
  brightWhite: '#f0f6fc',
};

/**
 * Null when the `--font-mono` face can already draw at TERMINAL_FONT_SIZE, or there is no face to
 * wait for; otherwise settles, never rejecting, once it can. `document.fonts.ready` is no substitute:
 * it resolves before a face nobody has asked for is loaded.
 */
export function whenTerminalFontReady(): Promise<void> | null {
  const fonts: FontFaceSet | undefined = typeof document === 'undefined' ? undefined : document.fonts;
  const family = tokenValue('--font-mono');
  if (fonts === undefined || family === '') return null;
  const font = `${TERMINAL_FONT_SIZE}px ${family}`;
  if (fonts.check(font)) return null;
  return fonts.load(font).then(
    () => undefined,
    () => undefined,
  );
}
