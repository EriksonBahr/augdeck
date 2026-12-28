// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { cellAt, placeTooltip } from '../../src/glossary/place';

describe('F49 · the cell under the pointer', () => {
  const screen = { left: 100, top: 50, width: 800, height: 480 };
  const at = (x: number, y: number) => cellAt({ x, y }, screen, { cols: 80, rows: 24 });

  it('maps a point to its cell', () => {
    expect(at(100, 50)).toEqual({ row: 0, col: 0 });
    expect(at(119, 71)).toEqual({ row: 1, col: 1 });
    expect(at(899, 529)).toEqual({ row: 23, col: 79 });
  });

  it('has none in the padding or without a layout', () => {
    expect([at(99, 60), at(900, 60), at(120, 49), at(120, 530)]).toEqual([null, null, null, null]);
    expect(cellAt({ x: 0, y: 0 }, { left: 0, top: 0, width: 0, height: 0 }, { cols: 80, rows: 24 })).toBeNull();
  });
});

describe('F49 · where the tooltip goes', () => {
  const view = { width: 1000, height: 600 };
  const size = { width: 300, height: 60 };
  const mark = (left: number, top: number) => ({ left, top, width: 50, height: 20 });

  it('sits above the row, and below when there is no room', () => {
    expect(placeTooltip(mark(200, 300), size, view)).toEqual({ left: 200, top: 236 });
    expect(placeTooltip(mark(200, 40), size, view)).toEqual({ left: 200, top: 64 });
  });

  it('stays inside the window', () => {
    expect(placeTooltip(mark(950, 300), size, view)).toEqual({ left: 692, top: 236 });
    expect(placeTooltip(mark(2, 300), size, view).left).toBe(8);
    expect(placeTooltip(mark(2, 40), size, { width: 200, height: 100 })).toEqual({ left: 8, top: 32 });
  });
});
