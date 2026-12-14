export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Placed extends Rect {
  id: string;
  /** The title of the section whose row this board starts. */
  heading?: string;
}

/** C3 4.4.0: between a board without a place and the one before it. */
export const GAP = 80;
/** Between two rows of a folder: room for a section title and a board title, drawn at screen size. */
export const ROW_GAP = 2 * GAP;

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

/**
 * A folder (C3 4.5.0): its own pages in the first row, then a row per section in the order the
 * pages arrive, left to right. A row starts below the tallest board of the row above.
 */
export function placeRows(
  boards: ReadonlyArray<{ id: string; w: number; h: number; section: { name: string; title: string } | null }>,
): Placed[] {
  const rows = new Map<string | null, Array<(typeof boards)[number]>>([[null, []]]);
  for (const board of boards) {
    const name = board.section?.name ?? null;
    const row = rows.get(name);
    if (row === undefined) rows.set(name, [board]);
    else row.push(board);
  }
  const placed: Placed[] = [];
  let y = 0;
  for (const row of rows.values()) {
    if (row.length === 0) continue;
    let x = 0;
    row.forEach((board, index) => {
      const heading = index === 0 ? board.section?.title : undefined;
      placed.push({ id: board.id, x, y, w: board.w, h: board.h, ...(heading === undefined ? {} : { heading }) });
      x += board.w + GAP;
    });
    y += Math.max(...row.map((board) => board.h)) + ROW_GAP;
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
