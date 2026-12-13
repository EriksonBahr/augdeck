import { tokenValue } from './token';

/** mermaid derives its shades from these, so they are values; one it cannot read is left to its own theme. */
export function mermaidThemeVariables(): Record<string, string> {
  const variables: Record<string, string> = {
    background: tokenValue('--bg-surface'),
    primaryTextColor: tokenValue('--text'),
    lineColor: tokenValue('--text-muted'),
    fontFamily: tokenValue('--font-ui'),
  };
  return Object.fromEntries(Object.entries(variables).filter(([, value]) => value !== ''));
}
