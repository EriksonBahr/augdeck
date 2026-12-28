import type { GlossaryTerm } from '@augdeck/shared';

export interface Row {
  /** Up to the last cell written to; a space the program printed counts as written. */
  text: string;
  /** The cell column of each UTF-16 unit of `text`, then the column where the text ends. */
  columns: readonly number[];
  /** A soft wrap: the row above continues here with nothing in between. */
  wrapped: boolean;
}

export interface Mark {
  row: number;
  col: number;
  width: number;
  term: GlossaryTerm;
}

const WORD = '[\\p{L}\\p{M}\\p{N}]';

const isBlank = (row: Row | undefined): boolean => row === undefined || row.text.trim() === '';

/** The rows whose marks can differ once `first` to `last` changed: no label crosses a blank row. */
export function blockAround(
  rows: readonly (Row | undefined)[],
  first: number,
  last: number,
): { start: number; end: number } {
  let start = first;
  let end = last;
  while (start > 0 && !isBlank(rows[start - 1])) start -= 1;
  while (end < rows.length - 1 && !isBlank(rows[end + 1])) end += 1;
  return { start, end };
}

/** Where a row's text landed in the joined one: `joined` is the offset of `text[from]`. */
interface Part {
  row: number;
  joined: number;
  from: number;
  to: number;
}

function join(rows: readonly Row[]): { text: string; parts: Part[] } {
  let text = '';
  const parts: Part[] = [];
  rows.forEach((row, index) => {
    if (isBlank(row)) {
      text += '\n';
      return;
    }
    if (!row.wrapped) text += ' ';
    const from = row.wrapped ? 0 : row.text.length - row.text.trimStart().length;
    const to = rows[index + 1]?.wrapped === true ? row.text.length : row.text.trimEnd().length;
    parts.push({ row: index, joined: text.length, from, to });
    text += row.text.slice(from, to);
  });
  return { text, parts };
}

/** Marks for whole labels, without case; on overlap the longest term keeps the text. */
export function createMatcher(terms: readonly GlossaryTerm[]): (rows: readonly Row[]) => Mark[] {
  const patterns = [...terms]
    .sort((a, b) => b.term.length - a.term.length)
    .map((term) => {
      const literal = term.term.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
      return { term, pattern: new RegExp(`(?<!${WORD})${literal}(?!${WORD})`, 'giu') };
    });

  return (rows) => {
    const { text, parts } = join(rows);
    const taken: Array<{ start: number; end: number }> = [];
    const marks: Mark[] = [];
    for (const { term, pattern } of patterns) {
      for (const match of text.matchAll(pattern)) {
        const start = match.index;
        const end = start + match[0].length;
        if (taken.some((other) => start < other.end && other.start < end)) continue;
        taken.push({ start, end });
        for (const part of parts) {
          const offset = part.from - part.joined;
          const from = Math.max(start + offset, part.from);
          const to = Math.min(end + offset, part.to);
          if (from >= to) continue;
          const { columns } = rows[part.row];
          marks.push({ row: part.row, col: columns[from], width: columns[to] - columns[from], term });
        }
      }
    }
    return marks;
  };
}
