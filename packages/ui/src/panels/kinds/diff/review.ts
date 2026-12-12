import type { DiffComment, PanelContent } from '@augdeck/shared';
import type { FileRow } from './model';

export type Side = 'new' | 'old';

/** An agent comment (C3 `comments`) or one of the operator's drafts, as the panel shows it. */
export interface Note {
  id: string;
  path: string;
  line: number;
  side: Side;
  body: string;
  by: 'agent' | 'operator';
  severity?: DiffComment['severity'];
  dismissed: boolean;
  sent: boolean;
}

/** What a click on a line's number edits: drafts and dismissed ids, whole (C1 `review.save`). */
export interface ReviewHandlers {
  add: (path: string, side: Side, line: number, body: string) => void;
  remove: (id: string) => void;
  dismiss: (id: string, dismissed: boolean) => void;
}

export const anchorOf = (side: Side, line: number): string => `${side}:${line}`;

/** By line; on one line the agent's first, as `review.send` orders them. */
function byLine(a: Note, b: Note): number {
  return a.line - b.line || Number(b.by === 'agent') - Number(a.by === 'agent');
}

export function notesOf(diff: PanelContent['diff']): Note[] {
  const sent = new Set(diff.review?.sent ?? []);
  const dismissed = new Set(diff.review?.dismissed ?? []);
  const agent = (diff.comments ?? []).map(
    (c): Note => ({
      id: c.id,
      path: c.path,
      line: c.line,
      side: c.side ?? 'new',
      body: c.body,
      by: 'agent',
      ...(c.severity === undefined ? {} : { severity: c.severity }),
      dismissed: dismissed.has(c.id),
      sent: sent.has(c.id),
    }),
  );
  const drafts = (diff.review?.drafts ?? []).map(
    (d): Note => ({
      id: d.id,
      path: d.path,
      line: d.line,
      side: d.side,
      body: d.body,
      by: 'operator',
      dismissed: false,
      sent: sent.has(d.id),
    }),
  );
  return [...agent, ...drafts].sort(byLine);
}

/** C1 "Review": what `review.send` would send. */
export const isSendable = (note: Note): boolean => !note.dismissed && !note.sent;

/** The bar: `N yours, M from Claude` and K for **Send K to session** (C6). */
export function reviewCounts(notes: readonly Note[]): { yours: number; claude: number; sendable: number } {
  let yours = 0;
  let claude = 0;
  let sendable = 0;
  for (const note of notes) {
    if (note.by === 'operator') yours += 1;
    else if (!note.dismissed) claude += 1;
    if (isSendable(note)) sendable += 1;
  }
  return { yours, claude, sendable };
}

/** A file row's badge: what it carries that is not dismissed. */
export const fileCount = (notes: readonly Note[]): number => notes.filter((note) => !note.dismissed).length;

/**
 * Each row's notes, a rename answering to both of its names, and the notes on files the diff
 * does not have, in path order.
 */
export function notesByFile(
  notes: readonly Note[],
  rows: readonly FileRow[],
): { byRow: Map<string, Note[]>; outside: Note[] } {
  const owner = new Map<string, string>();
  for (const row of rows) {
    owner.set(row.path, row.path);
    if (row.oldPath !== undefined && !owner.has(row.oldPath)) owner.set(row.oldPath, row.path);
  }
  const byRow = new Map<string, Note[]>();
  const outside: Note[] = [];
  for (const note of notes) {
    const path = owner.get(note.path);
    if (path === undefined) outside.push(note);
    else byRow.set(path, [...(byRow.get(path) ?? []), note]);
  }
  outside.sort((a, b) => a.path.localeCompare(b.path) || byLine(a, b));
  return { byRow, outside };
}

/** Splits a file's notes into those under a drawn line and the rest, listed at the file's end. */
export function placeNotes<R>(
  notes: readonly Note[],
  rowOf: (anchor: string) => R | undefined,
): { placed: Map<R, Note[]>; rest: Note[] } {
  const placed = new Map<R, Note[]>();
  const rest: Note[] = [];
  for (const note of notes) {
    const row = rowOf(anchorOf(note.side, note.line));
    if (row === undefined) rest.push(note);
    else placed.set(row, [...(placed.get(row) ?? []), note]);
  }
  return { placed, rest };
}
