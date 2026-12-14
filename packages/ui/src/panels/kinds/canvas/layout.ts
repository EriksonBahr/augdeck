export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Placed extends Rect {
  id: string;
}

/** C3 4.3.0: between a board without a place and the one before it. */
export const GAP = 80;

/** A board without both `x` and `y` goes right of the previous one, on its line. */
export function placeBoards(
  boards: ReadonlyArray<{ id: string; w: number; h: number; x: number | null; y: number | null }>,
): Placed[] {
  const placed: Placed[] = [];
  for (const board of boards) {
    const previous = placed.at(-1);
    const at =
      board.x !== null && board.y !== null
        ? { x: board.x, y: board.y }
        : previous === undefined
          ? { x: 0, y: 0 }
          : { x: previous.x + previous.w + GAP, y: previous.y };
    placed.push({ id: board.id, w: board.w, h: board.h, ...at });
  }
  return placed;
}

export function bounds(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.w));
  const bottom = Math.max(...rects.map((r) => r.y + r.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}
