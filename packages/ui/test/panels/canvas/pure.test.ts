import { describe, expect, it } from 'vitest';
import {
  clampZoom,
  fit,
  nextStop,
  pan,
  percent,
  wheelPixels,
  wheelZoom,
  zoomAt,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STOPS,
} from '../../../src/panels/kinds/canvas/camera';
import { bounds, GAP, placeBoards } from '../../../src/panels/kinds/canvas/layout';
import { CANVAS_BOARDS_MAX as BOARDS_MAX } from '@augdeck/shared';
import { DEFAULT_H, DEFAULT_W, knobValues, parseDesign } from '../../../src/panels/kinds/canvas/parse';

const FILE = `<!doctype html>
<html data-knob-theme="dark|light">
<title>Checkout</title>
<style>body { margin: 0 }</style>
<template data-board="cart" data-title="Cart" data-w="390" data-h="844" data-knob-state="empty|full">
  <style>h1 { color: red }</style><h1>Cart</h1><script>document.title = 'x'</script>
</template>
<template data-board="pay" data-title="Payment" data-w="390" data-h="844">pay</template>
<template data-board="done">done</template>
<style>p { margin: 0 }</style>
</html>`;

describe('parse · design file → boards', () => {
  it('reads boards, titles, sizes, knobs, shared styles and each board source', () => {
    const design = parseDesign({ html: FILE });
    expect(design.problems).toEqual([]);
    expect(design.knobs).toEqual([{ name: 'theme', options: ['dark', 'light'] }]);
    expect(design.styles).toContain('body { margin: 0 }');
    expect(design.styles).toContain('p { margin: 0 }');
    expect(design.styles).not.toContain('h1');
    expect(design.boards.map((b) => [b.id, b.title, b.w, b.h])).toEqual([
      ['cart', 'Cart', 390, 844],
      ['pay', 'Payment', 390, 844],
      ['done', 'done', DEFAULT_W, DEFAULT_H],
    ]);
    expect(design.boards[0]?.knobs).toEqual([{ name: 'state', options: ['empty', 'full'] }]);
    expect(design.boards[0]?.source).toContain('<h1>Cart</h1>');
    expect(design.boards[0]?.source).toContain('<script>');
    expect(design.boards[0]?.x).toBeNull();
  });

  it('falls back to defaults and lists every value it could not use', () => {
    const design = parseDesign({
      html: `<html data-knob-mode="only" data-zoom="2">
      <template data-board="a" data-w="50" data-h="big" data-x="10" data-colour="red"></template>
      <template data-board="a" data-knob-v="x|y|z|w|v|u|t|s|r"></template>
      <template data-board="not a slug!"></template>`,
    });
    expect(design.boards.map((b) => b.id)).toEqual(['a', 'a-2', 'board-3']);
    expect(design.boards[0]).toMatchObject({ w: DEFAULT_W, h: DEFAULT_H, x: null, y: null });
    expect(design.knobs).toEqual([]);
    expect(design.boards[1]?.knobs).toEqual([]);
    const text = design.problems.join('\n');
    for (const fragment of ['knob "mode"', 'data-zoom', 'data-w "50"', 'data-h "big"', 'data-x and data-y', 'data-colour', 'used twice', 'knob "v"', 'not a slug']) {
      expect(text).toContain(fragment);
    }
  });

  it('caps knobs per scope at 6 and boards at 24', () => {
    const knobs = Array.from({ length: 7 }, (_, i) => `data-knob-k${i}="a|b"`).join(' ');
    const boards = Array.from({ length: BOARDS_MAX + 2 }, (_, i) => `<template data-board="b${i}"></template>`).join('');
    const design = parseDesign({ html: `<html ${knobs}>${boards}` });
    expect(design.knobs).toHaveLength(6);
    expect(design.boards).toHaveLength(BOARDS_MAX);
    expect(design.problems.some((p) => p.includes('over 6 knobs'))).toBe(true);
    expect(design.problems.some((p) => p.includes(`first ${BOARDS_MAX}`))).toBe(true);
  });

  it('never throws, whatever the text', () => {
    for (const text of ['', '<<<>>>', '<template data-board>', '\u0000￿', '<html data-knob-="|">', 'x'.repeat(10_000)]) {
      const design = parseDesign({ html: text });
      expect(Array.isArray(design.problems)).toBe(true);
    }
    expect(parseDesign({ html: '' }).problems[0]).toContain('no board');
  });

  it('a chosen knob value holds while it is an option; otherwise the first option', () => {
    const knobs = [{ name: 'theme', options: ['dark', 'light'] }];
    expect(knobValues(knobs)).toEqual({ theme: 'dark' });
    expect(knobValues(knobs, { theme: 'light' })).toEqual({ theme: 'light' });
    expect(knobValues(knobs, { theme: 'sepia' })).toEqual({ theme: 'dark' });
  });
});

describe('layout · places boards as the file says or left to right', () => {
  const board = (id: string, x: number | null = null, y: number | null = null) => ({ id, w: 100, h: 50, x, y });

  it('three boards without a place: left to right, 80 px apart', () => {
    expect(placeBoards([board('a'), board('b'), board('c')])).toEqual([
      { id: 'a', x: 0, y: 0, w: 100, h: 50 },
      { id: 'b', x: 100 + GAP, y: 0, w: 100, h: 50 },
      { id: 'c', x: 2 * (100 + GAP), y: 0, w: 100, h: 50 },
    ]);
  });

  it('a board with both x and y goes there; the next one follows it on its line', () => {
    const placed = placeBoards([board('a', 500, 300), board('b'), board('c', -10, 0)]);
    expect(placed.map((p) => [p.x, p.y])).toEqual([
      [500, 300],
      [500 + 100 + GAP, 300],
      [-10, 0],
    ]);
  });

  it('bounds cover every board; none is null', () => {
    expect(bounds([])).toBeNull();
    expect(bounds(placeBoards([board('a', 500, 300), board('b', -10, 0)]))).toEqual({ x: -10, y: 0, w: 610, h: 350 });
  });
});

describe('camera · pan, zoom about a point, fit', () => {
  const start = { x: 0, y: 0, zoom: 1 };

  it('pans by the delta', () => {
    expect(pan(start, 10, -5)).toEqual({ x: 10, y: -5, zoom: 1 });
  });

  it('zooming keeps the canvas point under the pointer where it is', () => {
    const camera = { x: 30, y: 40, zoom: 0.5 };
    const next = zoomAt(camera, 2, 200, 100);
    const before = { x: (200 - camera.x) / camera.zoom, y: (100 - camera.y) / camera.zoom };
    expect(before.x * next.zoom + next.x).toBeCloseTo(200);
    expect(before.y * next.zoom + next.y).toBeCloseTo(100);
  });

  it('zoom stays within 0.05..4', () => {
    expect(ZOOM_MIN).toBe(0.05);
    expect(ZOOM_MAX).toBe(4);
    expect(clampZoom(0.001)).toBe(0.05);
    expect(clampZoom(10)).toBe(4);
    expect(zoomAt(start, 100, 0, 0).zoom).toBe(4);
    expect(wheelZoom(start, 100_000, 0, 0).zoom).toBe(0.05);
    expect(wheelZoom(start, -10, 0, 0).zoom).toBeGreaterThan(1);
  });

  it('fit centres the rectangle, shrinking it to the view and never past 100 %', () => {
    const big = fit({ x: 0, y: 0, w: 2000, h: 1000 }, { w: 1096, h: 596 }, 48);
    expect(big.zoom).toBeCloseTo(0.5);
    expect(big.x).toBeCloseTo(1096 / 2 - 1000 * 0.5);
    const small = fit({ x: 100, y: 100, w: 200, h: 100 }, { w: 1000, h: 800 });
    expect(small.zoom).toBe(1);
    expect(small.x + 200 * small.zoom).toBeCloseTo(500);
    expect(small.y + 150 * small.zoom).toBeCloseTo(400);
  });

  it('wheel deltas in lines and pages become pixels', () => {
    expect(wheelPixels(3, 0, 600)).toBe(3);
    expect(wheelPixels(3, 1, 600)).toBe(48);
    expect(wheelPixels(1, 2, 600)).toBe(600);
  });
});

describe('camera · − and + stops', () => {
  it('are F46 stops, from 5 % to 400 %, the zoom limits', () => {
    expect(ZOOM_STOPS).toEqual([5, 10, 25, 33, 50, 67, 75, 100, 125, 150, 200, 300, 400]);
    expect(Math.min(...ZOOM_STOPS) / 100).toBe(ZOOM_MIN);
    expect(Math.max(...ZOOM_STOPS) / 100).toBe(ZOOM_MAX);
  });

  it('from between two stops go to the next one either way', () => {
    expect(nextStop(0.62, 1)).toBe(0.67);
    expect(nextStop(0.62, -1)).toBe(0.5);
    expect(nextStop(0.0712, -1)).toBe(0.05);
    expect(nextStop(3.5, 1)).toBe(4);
  });

  it('from a stop go to its neighbour', () => {
    expect(nextStop(1, 1)).toBe(1.25);
    expect(nextStop(1, -1)).toBe(0.75);
    expect(nextStop(0.33, 1)).toBe(0.5);
    expect(nextStop(0.67, -1)).toBe(0.5);
  });

  it('compare the percentage shown, so a step always changes it', () => {
    expect(percent(0.666)).toBe(67);
    expect(nextStop(0.666, 1)).toBe(0.75);
    expect(nextStop(0.666, -1)).toBe(0.5);
  });

  it('stay put at the ends', () => {
    expect(nextStop(ZOOM_MIN, -1)).toBe(ZOOM_MIN);
    expect(nextStop(ZOOM_MAX, 1)).toBe(ZOOM_MAX);
    expect(nextStop(ZOOM_MIN, 1)).toBe(0.1);
    expect(nextStop(ZOOM_MAX, -1)).toBe(3);
  });
});
