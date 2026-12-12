import { useLayoutEffect, useMemo, useRef, useState, type JSX, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { html } from 'diff2html';
import { ColorSchemeType } from 'diff2html/lib/types';
import { CommentBox } from './CommentBox';
import { indexLines, lineAt, syncSlots } from './lines';
import { firstLines, hasHunks, lineCount, OPEN_LINES, type FileRow } from './model';
import { NoteCard } from './NoteCard';
import { placeNotes, type Note, type ReviewHandlers, type Side } from './review';

export type BodyLayout = 'line-by-line' | 'side-by-side';

const NO_LINES: ReadonlyMap<string, HTMLTableRowElement> = new Map();
const NO_SLOTS: ReadonlyMap<HTMLTableRowElement, HTMLElement> = new Map();

function omittedReason(row: FileRow): string {
  const changed = row.additions === null ? '' : `${(row.additions ?? 0) + (row.deletions ?? 0)} changed lines`;
  if (row.binary) return 'Binary file: no text to show.';
  if (row.generated) return `Generated file${changed === '' ? '' : `: ${changed}`} hidden.`;
  return `Too large to show here${changed === '' ? '' : `: ${changed}`}.`;
}

/**
 * Everything of one file below its row, and only once the row is opened. The one place a file's
 * lines are drawn: hunks are diff2html's, cut at `OPEN_LINES` until the operator asks for the rest.
 * Comments sit in rows of their own under their lines; diff2html's markup is drawn again only
 * when the text or the layout changes, never for a comment.
 */
export function FileBody({
  row,
  layout,
  notes,
  review,
  onShowAnyway,
}: {
  row: FileRow;
  layout: BodyLayout;
  notes: readonly Note[];
  review: ReviewHandlers;
  /** Present when the sender can be asked again for a generated file's text. */
  onShowAnyway?: (path: string) => void;
}): JSX.Element {
  const [whole, setWhole] = useState(false);
  const total = useMemo(() => lineCount(row.unified), [row.unified]);
  const cut = !whole && total > OPEN_LINES;
  const text = cut ? firstLines(row.unified, OPEN_LINES) : row.unified;
  // diff2html escapes every line it draws, so its output is safe to inject. Side by side wraps
  // its lines so that both sides share one table, and a comment row can span them.
  const drawn = useMemo(
    () =>
      row.omitted || !hasHunks(text)
        ? ''
        : html(text, {
            drawFileList: false,
            outputFormat: layout,
            wrapLines: layout === 'side-by-side',
            colorScheme: ColorSchemeType.DARK,
          }),
    [row.omitted, text, layout],
  );

  const htmlRef = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState(NO_LINES);
  const [slots, setSlots] = useState(NO_SLOTS);
  const [box, setBox] = useState<{ side: Side; line: number; row: HTMLTableRowElement } | null>(null);

  useLayoutEffect(() => {
    setLines(htmlRef.current === null ? NO_LINES : indexLines(htmlRef.current));
  }, [drawn]);

  const { placed, rest } = useMemo(() => placeNotes(notes, (anchor) => lines.get(anchor)), [notes, lines]);
  const openBox = box !== null && box.row.isConnected ? box : null;
  const wanted = useMemo(() => {
    const rows = new Set(placed.keys());
    if (openBox !== null) rows.add(openBox.row);
    return rows;
  }, [placed, openBox]);

  useLayoutEffect(() => {
    setSlots((current) => syncSlots(current, wanted));
  }, [wanted]);

  const onNumber = (event: MouseEvent<HTMLDivElement>): void => {
    const at = lineAt(event.target);
    if (at !== null) setBox(at);
  };

  const card = (note: Note, where = false): JSX.Element => (
    <NoteCard key={note.id} note={note} review={review} where={where} />
  );
  const restList =
    rest.length === 0 ? null : (
      <div className="diff-notes diff-notes-rest" data-testid="diff-notes-rest">
        {rest.map((note) => card(note, true))}
      </div>
    );

  if (row.omitted) {
    return (
      <div className="diff-body" data-testid="diff-body">
        <div className="diff-body-note">
          <span>{omittedReason(row)}</span>
          {row.generated && !row.binary && onShowAnyway !== undefined ? (
            <button type="button" className="diff-link" onClick={() => onShowAnyway(row.path)}>
              Show anyway
            </button>
          ) : null}
        </div>
        {restList}
      </div>
    );
  }
  if (drawn === '') {
    const what = row.status === 'renamed' && row.oldPath !== undefined ? `Renamed from ${row.oldPath}` : 'No line changes';
    return (
      <div className="diff-body" data-testid="diff-body">
        <div className="diff-body-note">{row.binary ? 'Binary file: no text to show.' : `${what}.`}</div>
        {restList}
      </div>
    );
  }
  return (
    <div className="diff-body" data-testid="diff-body" data-layout={layout}>
      <div className="panel-diff-html" ref={htmlRef} onClick={onNumber} dangerouslySetInnerHTML={{ __html: drawn }} />
      {[...slots].map(([line, cell]) =>
        createPortal(
          <div className="diff-notes">
            {(placed.get(line) ?? []).map((note) => card(note))}
            {openBox?.row === line ? (
              <CommentBox
                key={`${openBox.side}:${openBox.line}`}
                side={openBox.side}
                line={openBox.line}
                onCancel={() => setBox(null)}
                onComment={(body) => {
                  review.add(row.path, openBox.side, openBox.line, body);
                  setBox(null);
                }}
              />
            ) : null}
          </div>,
          cell,
          cell.dataset['slot'],
        ),
      )}
      {cut ? (
        <button type="button" className="diff-link diff-more" onClick={() => setWhole(true)}>
          Show {total - OPEN_LINES} more lines
        </button>
      ) : null}
      {restList}
    </div>
  );
}
