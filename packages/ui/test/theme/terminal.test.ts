import { afterEach, describe, expect, it } from 'vitest';
import {
  mermaidThemeVariables,
  TERMINAL_FONT_SIZE,
  TERMINAL_THEME,
  tokenValue,
  whenTerminalFontReady,
} from '../../src/theme';
import { applyTokens, token } from './tokens';

let removeTokens: (() => void) | null = null;

afterEach(() => {
  removeTokens?.();
  removeTokens = null;
});

describe('F42 · values for what cannot read a variable', () => {
  it('the terminal paints on --bg-terminal with --text, at 13px', () => {
    expect(TERMINAL_THEME.background).toBe(token('--bg-terminal'));
    expect(TERMINAL_THEME.foreground).toBe(token('--text'));
    expect(TERMINAL_FONT_SIZE).toBe(13);
  });

  it("the terminal's blues are the accent's", () => {
    expect(TERMINAL_THEME.blue).toBe(token('--accent'));
    expect(TERMINAL_THEME.brightBlue).toBe('#aab6ff');
  });

  it('tokens are read from the applied stylesheet', () => {
    expect(tokenValue('--attention')).toBe('');
    removeTokens = applyTokens(document);
    expect(tokenValue('--attention')).toBe(token('--attention'));
  });

  it('mermaid gets the surface, the text and the UI face, and nothing it cannot read', () => {
    expect(mermaidThemeVariables()).toEqual({});
    removeTokens = applyTokens(document);
    expect(mermaidThemeVariables()).toEqual({
      background: token('--bg-surface'),
      primaryTextColor: token('--text'),
      lineColor: token('--text-muted'),
      fontFamily: expect.stringContaining('Inter Variable'),
    });
  });

  it('a page without a font set has no face to wait for', () => {
    removeTokens = applyTokens(document);
    expect(whenTerminalFontReady()).toBeNull();
  });
});
