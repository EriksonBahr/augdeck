import type { GlossaryTerm } from '@augdeck/shared';
import type { IBufferCell, IBufferLine, Terminal } from '@xterm/xterm';
import { blockAround, createMatcher, type Mark, type Row } from './match';
import { cellAt } from './place';
import { openTooltip } from './tooltip';
import './glossary.css';

const REST_MS = 150;

interface DrawnMark extends Mark {
  element: HTMLElement;
}

function readRow(line: IBufferLine | undefined, scratch: IBufferCell): Row {
  let text = '';
  let written = 0;
  const columns: number[] = [];
  for (let x = 0; line !== undefined && x < line.length; x += 1) {
    const cell = line.getCell(x, scratch);
    // The right half of a wide character.
    if (cell === undefined || cell.getWidth() === 0) continue;
    const chars = cell.getChars();
    text += chars || ' ';
    for (let i = 0; i < (chars.length || 1); i += 1) columns.push(x);
    if (chars !== '') written = text.length;
  }
  columns.push(line?.length ?? 0);
  return {
    text: text.slice(0, written),
    columns: columns.slice(0, written + 1),
    wrapped: line?.isWrapped === true,
  };
}

const sameMark = (a: Mark, b: Mark): boolean =>
  a.row === b.row && a.col === b.col && a.width === b.width && a.term === b.term;

/** Marks `terms` in the visible rows of an open terminal, until the returned dispose. */
export function markTerms(term: Terminal, terms: readonly GlossaryTerm[]): () => void {
  const root = term.element;
  const screen = root?.querySelector<HTMLElement>('.xterm-screen');
  if (root === undefined || screen === null || screen === undefined) return () => undefined;

  const findMarks = createMatcher(terms);
  const scratch = term.buffer.active.getNullCell();
  const layer = document.createElement('div');
  layer.className = 'glossary-marks';
  screen.append(layer);

  let rows: Row[] = [];
  let marks: DrawnMark[] = [];
  let hovered: DrawnMark | null = null;
  let resting: ReturnType<typeof setTimeout> | undefined;
  let closeTooltip: (() => void) | null = null;
  let viewportY = term.buffer.active.viewportY;

  const leave = (): void => {
    clearTimeout(resting);
    closeTooltip?.();
    closeTooltip = null;
    hovered = null;
  };

  const draw = (mark: Mark): DrawnMark => {
    const element = document.createElement('div');
    element.className = 'glossary-mark';
    element.dataset['testid'] = 'glossary-mark';
    element.dataset['term'] = mark.term.term;
    element.style.left = `${(mark.col / term.cols) * 100}%`;
    element.style.top = `${(mark.row / term.rows) * 100}%`;
    element.style.width = `${(mark.width / term.cols) * 100}%`;
    element.style.height = `${100 / term.rows}%`;
    layer.append(element);
    return { ...mark, element };
  };

  // xterm renders at most once per animation frame, and reports every row after a scroll or resize.
  const onRender = ({ start, end }: { start: number; end: number }): void => {
    const buffer = term.buffer.active;
    const changed: number[] = [];
    for (let y = start; y <= end; y += 1) {
      const row = readRow(buffer.getLine(buffer.viewportY + y), scratch);
      if (rows[y]?.text === row.text && rows[y].wrapped === row.wrapped) continue;
      rows[y] = row;
      changed.push(y);
    }
    if (changed.length === 0) return;

    const block = blockAround(rows, changed[0], changed[changed.length - 1]);
    const found = findMarks(rows.slice(block.start, block.end + 1)).map((mark) => ({
      ...mark,
      row: mark.row + block.start,
    }));
    const kept: DrawnMark[] = [];
    for (const mark of marks) {
      const outside = mark.row < block.start || mark.row > block.end;
      if (outside || found.some((next) => sameMark(next, mark))) kept.push(mark);
      else mark.element.remove();
    }
    const added = found.filter((next) => !kept.some((mark) => sameMark(next, mark)));
    marks = [...kept, ...added.map(draw)];
    if (hovered !== null && (changed.includes(hovered.row) || !marks.includes(hovered))) leave();
  };

  const onPointer = (event: MouseEvent): void => {
    // A pressed button is a selection being dragged.
    const cell =
      event.buttons === 0
        ? cellAt({ x: event.clientX, y: event.clientY }, screen.getBoundingClientRect(), term)
        : null;
    const mark =
      cell === null
        ? undefined
        : marks.find((m) => m.row === cell.row && cell.col >= m.col && cell.col < m.col + m.width);
    if (mark !== undefined && mark === hovered) return;
    leave();
    if (mark === undefined) return;
    hovered = mark;
    resting = setTimeout(() => {
      closeTooltip = openTooltip(mark.term, mark.element.getBoundingClientRect());
    }, REST_MS);
  };

  const listeners = [
    term.onRender(onRender),
    // Output that arrives while the operator reads further up reports a scroll that moves nothing.
    term.onScroll((y) => {
      if (y !== viewportY) leave();
      viewportY = y;
    }),
    term.onResize(() => {
      leave();
      rows = [];
      marks = [];
      layer.replaceChildren();
    }),
  ];
  root.addEventListener('mousemove', onPointer);
  root.addEventListener('mouseleave', leave);
  // Capture: the terminal and the leader key both stop the keys they take.
  window.addEventListener('keydown', leave, true);
  term.refresh(0, term.rows - 1);

  return () => {
    leave();
    for (const listener of listeners) listener.dispose();
    root.removeEventListener('mousemove', onPointer);
    root.removeEventListener('mouseleave', leave);
    window.removeEventListener('keydown', leave, true);
    layer.remove();
  };
}
