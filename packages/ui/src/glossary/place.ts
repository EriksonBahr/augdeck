export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const EDGE = 8;
const GAP = 4;

export function cellAt(
  point: { x: number; y: number },
  screen: Box,
  grid: { cols: number; rows: number },
): { row: number; col: number } | null {
  const col = Math.floor(((point.x - screen.left) / screen.width) * grid.cols);
  const row = Math.floor(((point.y - screen.top) / screen.height) * grid.rows);
  return col >= 0 && col < grid.cols && row >= 0 && row < grid.rows ? { row, col } : null;
}

/** Above the mark, below when there is no room, and inside the window either way. */
export function placeTooltip(
  mark: Box,
  tooltip: { width: number; height: number },
  view: { width: number; height: number },
): { left: number; top: number } {
  const inside = (value: number, size: number, limit: number): number =>
    Math.max(EDGE, Math.min(value, limit - EDGE - size));
  const above = mark.top - GAP - tooltip.height;
  const below = mark.top + mark.height + GAP;
  return {
    left: inside(mark.left, tooltip.width, view.width),
    top: inside(above >= EDGE ? above : below, tooltip.height, view.height),
  };
}
