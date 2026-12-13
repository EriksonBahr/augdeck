import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** jsdom applies no stylesheet a module imports: tests read `tokens.css` as text. */
export const TOKENS_CSS = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../src/theme/tokens.css'),
  'utf8',
);

export function readTokens(): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const match of TOKENS_CSS.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    tokens.set(match[1], match[2].trim());
  }
  return tokens;
}

export function token(name: string): string {
  const value = readTokens().get(name);
  if (value === undefined) throw new Error(`tokens.css has no ${name}`);
  return value;
}

/** Applies `tokens.css` to a jsdom document, so code that reads computed tokens sees the real values. */
export function applyTokens(doc: Document): () => void {
  const style = doc.createElement('style');
  style.textContent = TOKENS_CSS;
  doc.head.append(style);
  return () => style.remove();
}
