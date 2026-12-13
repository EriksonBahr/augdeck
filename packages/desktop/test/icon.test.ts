import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { dockIcon } from '../src/policy.js';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const iconPng = join(desktop, 'build', 'icon.png');
const iconSvg = readFileSync(join(desktop, 'build', 'icon.svg'), 'utf8');
const faviconSvg = readFileSync(join(desktop, '..', 'ui', 'public', 'favicon.svg'), 'utf8');

type Element = Record<string, string>;

function elements(svg: string): Element[] {
  return [...svg.matchAll(/<(\w+)\s([^>]*?)\/?>/g)].map(([, tag, attrs]) => ({
    tag: tag ?? '',
    ...Object.fromEntries([...(attrs ?? '').matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v])),
  }));
}

/** 8-bit RGBA, non-interlaced: the only layout the icon script writes. */
function decode(png: Buffer): { width: number; height: number; rgba: (x: number, y: number) => number[] } {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const idat: Buffer[] = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw.readUInt8(y * (stride + 1));
    for (let x = 0; x < stride; x += 1) {
      const a = x >= 4 ? out.readUInt8(y * stride + x - 4) : 0;
      const b = y > 0 ? out.readUInt8((y - 1) * stride + x) : 0;
      const c = x >= 4 && y > 0 ? out.readUInt8((y - 1) * stride + x - 4) : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      const predictor = [0, a, b, (a + b) >> 1, paeth][filter] ?? 0;
      out.writeUInt8((raw.readUInt8(y * (stride + 1) + 1 + x) + predictor) & 0xff, y * stride + x);
    }
  }
  return { width, height, rgba: (x, y) => [...out.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)] };
}

function hex(rgba: number[]): string {
  return `#${rgba.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** The mark on its 100 × 100 tile, as F43 draws it. */
const MARK: Element[] = [
  { tag: 'rect', width: '100', height: '100', rx: '22', fill: '#14171c' },
  { tag: 'rect', rx: '21.25', fill: 'none', stroke: '#ffffff', 'stroke-opacity': '0.1', 'stroke-width': '1.5' },
  {
    tag: 'polyline',
    points: '28,73 50,25 72,73',
    stroke: '#f2f3f5',
    'stroke-width': '9.5',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  },
  { tag: 'rect', x: '42', y: '57', width: '16', height: '8.5', rx: '1.5', fill: '#f5a524' },
];

describe('the mark', () => {
  it.each([
    ['icon.svg', iconSvg],
    ['favicon.svg', faviconSvg],
  ])('%s draws the tile, the caret and the cursor with their colours', (_name, svg) => {
    for (const part of MARK) expect(elements(svg)).toContainEqual(expect.objectContaining(part));
  });

  it('icon.svg puts the tile at 824 px, centred on a 1024 px canvas; favicon.svg is the tile full-bleed', () => {
    const [canvas, tile, ...icon] = elements(iconSvg);
    expect(canvas).toMatchObject({ tag: 'svg', width: '1024', height: '1024', viewBox: '0 0 1024 1024' });
    expect(tile).toMatchObject({ tag: 'svg', x: '100', y: '100', width: '824', height: '824', viewBox: '0 0 100 100' });
    const [root, ...favicon] = elements(faviconSvg);
    expect(root).toMatchObject({ tag: 'svg', viewBox: '0 0 100 100' });
    expect(icon).toEqual(favicon);
  });
});

describe('icon.png', () => {
  const png = readFileSync(iconPng);
  /** Tile units to canvas pixels: the tile is 824 px at offset 100. */
  const px = (v: number): number => Math.round(100 + v * 8.24);

  it('is a 1024 × 1024 8-bit RGBA PNG', () => {
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(png.toString('latin1', 12, 16)).toBe('IHDR');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1024, 1024]);
    expect([png.readUInt8(24), png.readUInt8(25), png.readUInt8(28)]).toEqual([8, 6, 0]);
  });

  it('is rendered from icon.svg: transparent around the tile, the mark in its colours', () => {
    const { rgba } = decode(png);
    const tile = (x: number, y: number): string => {
      const pixel = rgba(px(x), px(y));
      return pixel[3] === 255 ? hex(pixel) : `alpha ${String(pixel[3])}`;
    };
    expect(rgba(10, 10)[3]).toBe(0);
    expect(rgba(512, 50)[3]).toBe(0);
    expect(tile(20, 85)).toBe('#14171c');
    expect(tile(39, 49)).toBe('#f2f3f5');
    expect(tile(50, 61.25)).toBe('#f5a524');
  });
});

describe('dockIcon', () => {
  it('points an unpackaged macOS run at the rendered PNG, and nothing else anywhere', () => {
    expect(dockIcon('darwin', false, desktop)).toBe(iconPng);
    expect(existsSync(iconPng)).toBe(true);
    expect(dockIcon('darwin', true, desktop)).toBeNull();
    expect(dockIcon('linux', false, desktop)).toBeNull();
    expect(dockIcon('win32', false, desktop)).toBeNull();
  });
});
