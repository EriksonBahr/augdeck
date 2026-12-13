// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readTokens } from './tokens';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '../../src');

/** Relative to `src`, with the reason each may hold raw values. */
const EXEMPT: Record<string, string> = {
  'panels/kinds/html/wrapper.ts': "the html frame's built-in stylesheet: C3 counts its bytes",
  'panels/kinds/app/runtime.ts': "the app frame's built-in stylesheet: C3 counts its bytes",
};

const RAW: ReadonlyArray<readonly [string, RegExp]> = [
  ['hex colour', /#[0-9a-f]{3,8}\b/gi],
  ['rgb()', /\brgba?\(/gi],
  ['hsl()', /\bhsla?\(/gi],
  ['font-family', /font-family/gi],
  ['fontFamily literal', /fontFamily\s*:\s*['"`]/g],
];

const FLOOR_PX = 11;

interface Source {
  path: string;
  text: string;
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    return /\.(css|tsx?)$/.test(entry.name) ? [path] : [];
  });
}

const SOURCES: Source[] = walk(SRC).map((path) => ({
  path: relative(SRC, path).split(sep).join('/'),
  text: readFileSync(path, 'utf8'),
}));

const outsideTheme = SOURCES.filter((s) => !s.path.startsWith('theme/') && !(s.path in EXEMPT));
const stylesheets = SOURCES.filter((s) => s.path.endsWith('.css'));

function declarations(text: string, property: RegExp): string[] {
  return [...text.matchAll(property)].map((m) => m[1].trim());
}

/** px for a size the floor can judge; a string when the size is relative or unknown. */
function sizePx(value: string, tokens: Map<string, string>): number | string {
  const named = /^var\((--text-[\w-]+)\)$/.exec(value);
  if (named !== null) {
    const resolved = tokens.get(named[1]);
    return resolved === undefined ? `unknown token ${named[1]}` : sizePx(resolved, tokens);
  }
  const px = /^(\d+(?:\.\d+)?)px$/.exec(value);
  return px === null ? `not a px size: ${value}` : Number(px[1]);
}

describe('F42 · one module owns colour and type', () => {
  it('walks the UI sources it judges', () => {
    expect(outsideTheme.length).toBeGreaterThan(50);
    expect(stylesheets.some((s) => s.path === 'theme/tokens.css')).toBe(true);
  });

  it('no raw colour or font family outside src/theme', () => {
    const offences = outsideTheme.flatMap(({ path, text }) => {
      return RAW.flatMap(([what, pattern]) =>
        [...text.matchAll(pattern)].map((m) => `${path}: ${what} "${m[0]}"`),
      );
    });
    expect(offences).toEqual([]);
  });

  it('a font shorthand outside src/theme names its family only through a token', () => {
    const offences = outsideTheme
      .filter((s) => s.path.endsWith('.css'))
      .flatMap(({ path, text }) =>
        declarations(text, /(?<![\w-])font\s*:\s*([^;}]+)/g)
          .filter((value) => value !== 'inherit' && !value.includes('var(--font-'))
          .map((value) => `${path}: font: ${value}`),
      );
    expect(offences).toEqual([]);
  });

  it(`no font size under ${FLOOR_PX}px, and none relative`, () => {
    const tokens = readTokens();
    const offences = stylesheets.flatMap(({ path, text }) => {
      const sizes = [
        ...declarations(text, /font-size\s*:\s*([^;}]+)/g),
        ...declarations(text, /(?<![\w-])font\s*:\s*([^;}]+)/g)
          .filter((value) => value !== 'inherit')
          .map((value) => value.split(/\s+/).find((part) => /^(\d|var\(--text-)/.test(part)) ?? value)
          .map((size) => size.split('/')[0]),
      ];
      return sizes.flatMap((value) => {
        if (value === 'inherit') return [];
        const px = sizePx(value, tokens);
        if (typeof px === 'string') return [`${path}: ${px}`];
        return px < FLOOR_PX ? [`${path}: ${value}`] : [];
      });
    });
    const inline = outsideTheme
      .filter((s) => !s.path.endsWith('.css'))
      .flatMap(({ path, text }) =>
        [...text.matchAll(/font-size\s*:\s*(\d+(?:\.\d+)?)px/g)]
          .filter((m) => Number(m[1]) < FLOOR_PX)
          .map((m) => `${path}: ${m[0]}`),
      );
    expect([...offences, ...inline]).toEqual([]);
  });
});
