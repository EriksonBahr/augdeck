// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { token } from './tokens';

const AA = 4.5;

function rgb(hex: string): [number, number, number] {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (match === null) throw new Error(`not an opaque #rrggbb colour: ${hex}`);
  return [Number.parseInt(match[1], 16), Number.parseInt(match[2], 16), Number.parseInt(match[3], 16)];
}

/** WCAG 2.x relative luminance. */
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(fg: string, bg: string): number {
  const [hi, lo] = [luminance(token(fg)), luminance(token(bg))].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

const PAIRS: ReadonlyArray<readonly [string, string]> = [
  ...['--text', '--text-muted', '--text-subtle'].flatMap((fg) =>
    ['--bg-app', '--bg-surface', '--bg-raised'].map((bg) => [fg, bg] as const),
  ),
  ...['--accent', '--attention', '--success', '--danger'].map((fg) => [fg, '--bg-surface'] as const),
  ['--on-accent', '--accent'],
];

describe('F42 · text tokens read at AA', () => {
  it.each(PAIRS)('%s over %s is 4.5:1 or more', (fg, bg) => {
    const ratio = contrast(fg, bg);
    expect(ratio, `${fg} over ${bg} is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(AA);
  });
});
