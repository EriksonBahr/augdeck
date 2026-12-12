import { html } from 'diff2html';
import { describe, expect, it } from 'vitest';
import type { PanelContent } from '@augdeck/shared';
import { indexLines, lineAt, syncSlots } from '../../src/panels/kinds/diff/lines';
import { toRows } from '../../src/panels/kinds/diff/model';
import {
  fileCount,
  isSendable,
  notesByFile,
  notesOf,
  placeNotes,
  reviewCounts,
  type Note,
} from '../../src/panels/kinds/diff/review';

const UNIFIED =
  'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,3 +1,3 @@\n ctx\n-old\n+new\n end\n';

const DIFF: PanelContent['diff'] = {
  unified: UNIFIED,
  comments: [
    { id: 'c1', path: 'src/a.ts', line: 2, body: 'why new?', severity: 'question' },
    { id: 'c2', path: 'src/a.ts', line: 2, side: 'old', body: 'old was tested' },
    { id: 'c3', path: 'src/a.ts', line: 1, body: 'kept' },
    { id: 'c4', path: 'gone.ts', line: 7, body: 'not here' },
  ],
  review: {
    drafts: [
      { id: 'd1', path: 'src/a.ts', line: 2, side: 'new', body: 'mine', createdAt: 1 },
      { id: 'd2', path: 'src/a.ts', line: 3, side: 'new', body: 'sent already', createdAt: 2 },
    ],
    dismissed: ['c2'],
    sent: ['d2', 'c3'],
  },
};

function draw(layout: 'line-by-line' | 'side-by-side'): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html(UNIFIED, { drawFileList: false, outputFormat: layout, wrapLines: layout === 'side-by-side' });
  document.body.append(root);
  return root;
}

describe('review notes (C1 "Review", C6 4.2.0)', () => {
  it('reads comments and drafts with their state, by line and the agent first on a line', () => {
    const notes = notesOf(DIFF);
    expect(notes.map((n) => [n.id, n.by, n.side, n.dismissed, n.sent])).toEqual([
      ['c3', 'agent', 'new', false, true],
      ['c1', 'agent', 'new', false, false],
      ['c2', 'agent', 'old', true, false],
      ['d1', 'operator', 'new', false, false],
      ['d2', 'operator', 'new', false, true],
      ['c4', 'agent', 'new', false, false],
    ]);
    expect(notes.filter(isSendable).map((n) => n.id)).toEqual(['c1', 'd1', 'c4']);
  });

  it('counts the bar and a file row the way C6 says', () => {
    const notes = notesOf(DIFF);
    expect(reviewCounts(notes)).toEqual({ yours: 2, claude: 3, sendable: 3 });
    expect(fileCount(notes.filter((n) => n.path === 'src/a.ts'))).toBe(4);
    expect(reviewCounts([])).toEqual({ yours: 0, claude: 0, sendable: 0 });
  });

  it('gives each row its notes, a rename both names, and the rest to "Not in this diff"', () => {
    const renamed = toRows({ files: [{ path: 'src/new.ts', oldPath: 'src/old.ts', unified: '', status: 'renamed' }] });
    const notes: Note[] = [
      { id: 'a', path: 'src/old.ts', line: 1, side: 'old', body: 'x', by: 'agent', dismissed: false, sent: false },
      { id: 'b', path: 'src/new.ts', line: 1, side: 'new', body: 'y', by: 'operator', dismissed: false, sent: false },
      { id: 'c', path: 'z.ts', line: 1, side: 'new', body: 'z', by: 'agent', dismissed: false, sent: false },
      { id: 'd', path: 'b.ts', line: 9, side: 'new', body: 'w', by: 'agent', dismissed: false, sent: false },
    ];
    const { byRow, outside } = notesByFile(notes, renamed);
    expect(byRow.get('src/new.ts')?.map((n) => n.id)).toEqual(['a', 'b']);
    expect(outside.map((n) => n.id)).toEqual(['d', 'c']);
  });

  it('places a note under its drawn line and keeps the others for the end of the file', () => {
    const notes = notesOf(DIFF).filter((n) => n.path === 'src/a.ts');
    const rows = new Map([['new:2', 'row-new-2'], ['old:2', 'row-old-2'], ['new:1', 'row-1']]);
    const { placed, rest } = placeNotes(notes, (anchor) => rows.get(anchor));
    expect([...placed].map(([row, list]) => [row, list.map((n) => n.id)])).toEqual([
      ['row-1', ['c3']],
      ['row-new-2', ['c1', 'd1']],
      ['row-old-2', ['c2']],
    ]);
    expect(rest.map((n) => n.id)).toEqual(['d2']);
  });
});

describe("diff2html's rows (lines.ts)", () => {
  it('indexes both numbers of a context line and one of a changed line, line by line', () => {
    const root = draw('line-by-line');
    const lines = indexLines(root);
    expect([...lines.keys()].sort()).toEqual(['new:1', 'new:2', 'new:3', 'old:1', 'old:2', 'old:3']);
    expect(lines.get('new:1')).toBe(lines.get('old:1'));
    expect(lines.get('old:2')).not.toBe(lines.get('new:2'));
    root.remove();
  });

  it('indexes side by side by column, with one row for a changed pair', () => {
    const root = draw('side-by-side');
    const lines = indexLines(root);
    expect(lines.get('old:2')).toBe(lines.get('new:2'));
    expect(lines.get('new:2')?.cells).toHaveLength(4);
    root.remove();
  });

  it('reads the line a click on a number names, the old side only when the row has no new one', () => {
    const unified = draw('line-by-line');
    const numbers = [...unified.querySelectorAll('td.d2h-code-linenumber')];
    expect(numbers.map((td) => lineAt(td)).map((at) => (at === null ? null : `${at.side}:${at.line}`))).toEqual([
      null,
      'new:1',
      'old:2',
      'new:2',
      'new:3',
    ]);
    expect(lineAt(unified.querySelector('.d2h-code-line-ctn'))).toBeNull();
    unified.remove();

    const side = draw('side-by-side');
    const cells = [...side.querySelectorAll('td.d2h-code-side-linenumber')];
    expect(cells.map((td) => lineAt(td)).map((at) => (at === null ? null : `${at.side}:${at.line}`))).toEqual([
      'old:1',
      'new:1',
      'old:2',
      'new:2',
      'old:3',
      'new:3',
    ]);
    side.remove();
  });

  it('keeps one spanning row under each wanted line, and drops the rest', () => {
    const root = draw('side-by-side');
    const lines = indexLines(root);
    const two = lines.get('new:2') as HTMLTableRowElement;
    const three = lines.get('new:3') as HTMLTableRowElement;
    const first = syncSlots(new Map(), new Set([two, three]));
    expect(first.size).toBe(2);
    expect(two.nextElementSibling?.className).toBe('diff-note-row');
    expect((first.get(two) as HTMLTableCellElement).colSpan).toBe(4);
    expect(syncSlots(first, new Set([two, three]))).toBe(first);

    const second = syncSlots(first, new Set([three]));
    expect([...second.keys()]).toEqual([three]);
    expect(two.nextElementSibling).toBe(three);
    expect(root.querySelectorAll('.diff-note-row')).toHaveLength(1);
    root.remove();
  });
});
