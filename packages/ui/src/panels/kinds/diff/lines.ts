import { anchorOf, type Side } from './review';

/** A slot's identity for React's portal key: rows have none that survives slots moving them. */
let slots = 0;

/** Line-by-line: one number cell holding both numbers. Side by side (wrapped): one per side. */
const UNIFIED_NUMBER = 'td.d2h-code-linenumber';
const SIDE_NUMBER = 'td.d2h-code-side-linenumber';

function numberIn(element: Element | null | undefined): number | null {
  const value = Number.parseInt(element?.textContent?.trim() ?? '', 10);
  return Number.isInteger(value) && value > 0 ? value : null;
}

/** The numbers a diff2html row draws, old side first. */
function numbersOf(row: HTMLTableRowElement): Array<{ side: Side; line: number }> {
  const found: Array<{ side: Side; line: number }> = [];
  const unified = row.querySelector(`:scope > ${UNIFIED_NUMBER}`);
  const old = unified === null ? row.querySelectorAll(`:scope > ${SIDE_NUMBER}`)[0] : unified.querySelector('.line-num1');
  const now = unified === null ? row.querySelectorAll(`:scope > ${SIDE_NUMBER}`)[1] : unified.querySelector('.line-num2');
  const oldLine = numberIn(old);
  const newLine = numberIn(now);
  if (oldLine !== null) found.push({ side: 'old', line: oldLine });
  if (newLine !== null) found.push({ side: 'new', line: newLine });
  return found;
}

/** Each drawn line's row by anchor; a context line answers to both of its numbers. */
export function indexLines(root: HTMLElement): Map<string, HTMLTableRowElement> {
  const lines = new Map<string, HTMLTableRowElement>();
  for (const row of root.querySelectorAll<HTMLTableRowElement>('tr')) {
    for (const { side, line } of numbersOf(row)) lines.set(anchorOf(side, line), row);
  }
  return lines;
}

/** The line a click on a number cell names: the new side unless the row only has the old one. */
export function lineAt(target: EventTarget | null): { side: Side; line: number; row: HTMLTableRowElement } | null {
  if (!(target instanceof Element)) return null;
  const cell = target.closest<HTMLTableCellElement>(`${UNIFIED_NUMBER}, ${SIDE_NUMBER}`);
  const row = cell?.parentElement;
  if (cell === null || !(row instanceof HTMLTableRowElement)) return null;
  if (cell.matches(SIDE_NUMBER)) {
    const side: Side = row.querySelectorAll(`:scope > ${SIDE_NUMBER}`)[0] === cell ? 'old' : 'new';
    const line = numberIn(cell);
    return line === null ? null : { side, line, row };
  }
  const numbers = numbersOf(row);
  const picked = numbers.find((n) => n.side === 'new') ?? numbers[0];
  return picked === undefined ? null : { ...picked, row };
}

/**
 * Keeps one `<tr>` under each wanted row for its notes, spanning every column, and drops the
 * others. Answers `current` itself when nothing changed, so a caller's state can settle.
 */
export function syncSlots(
  current: ReadonlyMap<HTMLTableRowElement, HTMLElement>,
  wanted: ReadonlySet<HTMLTableRowElement>,
): ReadonlyMap<HTMLTableRowElement, HTMLElement> {
  let changed = false;
  const next = new Map<HTMLTableRowElement, HTMLElement>();
  for (const [row, cell] of current) {
    if (wanted.has(row) && row.isConnected && cell.isConnected) next.set(row, cell);
    else {
      cell.parentElement?.remove();
      changed = true;
    }
  }
  for (const row of wanted) {
    if (next.has(row) || !row.isConnected) continue;
    const slot = row.ownerDocument.createElement('tr');
    slot.className = 'diff-note-row';
    const cell = slot.insertCell();
    cell.colSpan = row.cells.length;
    cell.className = 'diff-note-cell';
    slots += 1;
    cell.dataset['slot'] = String(slots);
    row.after(slot);
    next.set(row, cell);
    changed = true;
  }
  return changed ? next : current;
}
