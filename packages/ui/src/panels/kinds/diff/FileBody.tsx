import { useMemo, useState, type JSX } from 'react';
import { html } from 'diff2html';
import { ColorSchemeType } from 'diff2html/lib/types';
import { firstLines, hasHunks, lineCount, OPEN_LINES, type FileRow } from './model';

export type BodyLayout = 'line-by-line' | 'side-by-side';

function omittedReason(row: FileRow): string {
  const changed = row.additions === null ? '' : `${(row.additions ?? 0) + (row.deletions ?? 0)} changed lines`;
  if (row.binary) return 'Binary file: no text to show.';
  if (row.generated) return `Generated file${changed === '' ? '' : `: ${changed}`} hidden.`;
  return `Too large to show here${changed === '' ? '' : `: ${changed}`}.`;
}

/**
 * Everything of one file below its row, and only once the row is opened. The one place a file's
 * lines are drawn: hunks are diff2html's, cut at `OPEN_LINES` until the operator asks for the rest.
 */
export function FileBody({
  row,
  layout,
  onShowAnyway,
}: {
  row: FileRow;
  layout: BodyLayout;
  /** Present when the sender can be asked again for a generated file's text. */
  onShowAnyway?: (path: string) => void;
}): JSX.Element {
  const [whole, setWhole] = useState(false);
  const total = useMemo(() => lineCount(row.unified), [row.unified]);
  const cut = !whole && total > OPEN_LINES;
  const text = cut ? firstLines(row.unified, OPEN_LINES) : row.unified;
  // diff2html escapes every line it draws, so its output is safe to inject.
  const drawn = useMemo(
    () =>
      row.omitted || !hasHunks(text)
        ? ''
        : html(text, { drawFileList: false, outputFormat: layout, colorScheme: ColorSchemeType.DARK }),
    [row.omitted, text, layout],
  );

  if (row.omitted) {
    return (
      <div className="diff-body diff-body-note" data-testid="diff-body">
        <span>{omittedReason(row)}</span>
        {row.generated && !row.binary && onShowAnyway !== undefined ? (
          <button type="button" className="diff-link" onClick={() => onShowAnyway(row.path)}>
            Show anyway
          </button>
        ) : null}
      </div>
    );
  }
  if (drawn === '') {
    const what = row.status === 'renamed' && row.oldPath !== undefined ? `Renamed from ${row.oldPath}` : 'No line changes';
    return (
      <div className="diff-body diff-body-note" data-testid="diff-body">
        {row.binary ? 'Binary file: no text to show.' : `${what}.`}
      </div>
    );
  }
  return (
    <div className="diff-body" data-testid="diff-body" data-layout={layout}>
      <div className="panel-diff-html" dangerouslySetInnerHTML={{ __html: drawn }} />
      {cut ? (
        <button type="button" className="diff-link diff-more" onClick={() => setWhole(true)}>
          Show {total - OPEN_LINES} more lines
        </button>
      ) : null}
    </div>
  );
}
