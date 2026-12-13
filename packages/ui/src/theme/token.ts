/** A token's value as `tokens.css` sets it; empty where that stylesheet is not applied (jsdom). */
export function tokenValue(name: `--${string}`): string {
  if (typeof document === 'undefined') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
