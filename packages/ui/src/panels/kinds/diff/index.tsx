import { useMemo, useState, useSyncExternalStore, type JSX } from 'react';
import 'diff2html/bundles/css/diff2html.min.css';
import { parsePanelContent, type PanelContent } from '@augdeck/shared';
import { actions } from '../../../state';
import { InvalidContent } from '../InvalidContent';
import type { PanelKindProps } from '../types';
import { FileBody } from './FileBody';
import { Counts, FileRowView } from './FileRow';
import { groupRows, plural, toRows, totalsOf, type FileRow } from './model';
import { SummaryBar } from './Summary';
import { useViewed, viewedMark } from './viewed';
import './diff.css';

/** C6 4.1.0: from this width an expanded diff puts its files beside the chosen one. */
const COLUMNS_MIN_PX = 900;
/** Rows drawn before the operator asks for more: a summary stays cheap whatever the diff. */
const ROWS_FIRST = 200;

function subscribeResize(notify: () => void): () => void {
  window.addEventListener('resize', notify);
  return () => window.removeEventListener('resize', notify);
}

function useWideWindow(): boolean {
  return useSyncExternalStore(subscribeResize, () => window.innerWidth >= COLUMNS_MIN_PX);
}

function DiffView({
  diff,
  sid,
  panelId,
  expanded,
  updatedAt,
}: {
  diff: PanelContent['diff'];
  sid: string;
  panelId: string;
  expanded: boolean;
  updatedAt?: number;
}): JSX.Element {
  const panel = `${sid}/${panelId}`;
  const rows = useMemo(() => toRows(diff), [diff]);
  const { files, generated } = useMemo(() => groupRows(rows), [rows]);
  const totals = useMemo(() => totalsOf(files), [files]);
  const generatedTotals = useMemo(() => totalsOf(generated), [generated]);
  const source = 'files' in diff ? diff.source : undefined;
  const marks = useViewed((s) => s.marks.get(panel));
  const toggleMark = useViewed((s) => s.toggle);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [generatedOpen, setGeneratedOpen] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [rowLimit, setRowLimit] = useState(ROWS_FIRST);
  const columns = useWideWindow() && expanded;

  const isViewed = (row: FileRow): boolean => marks?.has(viewedMark(row.path, row.fingerprint)) === true;
  const viewedCount = files.filter(isViewed).length;
  const showAnyway =
    source === undefined ? undefined : (path: string) => actions.requestGitDiff(sid, source.scope, [path]);

  const chosenRow = columns
    ? (rows.find((row) => row.path === chosen) ?? files.find((row) => !isViewed(row)) ?? rows[0])
    : undefined;

  const toggleOpen = (path: string): void =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const markViewed = (row: FileRow): void => {
    const marking = !isViewed(row);
    toggleMark(panel, viewedMark(row.path, row.fingerprint));
    if (!marking) return;
    setOpen((current) => {
      const next = new Set(current);
      next.delete(row.path);
      return next;
    });
    if (columns && chosenRow?.path === row.path) {
      const after = files.slice(files.indexOf(row) + 1).find((f) => !isViewed(f));
      if (after !== undefined) setChosen(after.path);
    }
  };

  const rowFor = (row: FileRow, reviewable: boolean): JSX.Element => {
    const isOpen = columns ? chosenRow?.path === row.path : open.has(row.path);
    return (
      <FileRowView
        key={row.path}
        row={row}
        open={isOpen}
        viewed={isViewed(row)}
        onOpen={() => (columns ? setChosen(row.path) : toggleOpen(row.path))}
        {...(reviewable ? { onViewed: () => markViewed(row) } : {})}
      >
        {isOpen && !columns ? (
          <FileBody row={row} layout="line-by-line" {...(showAnyway === undefined ? {} : { onShowAnyway: showAnyway })} />
        ) : null}
      </FileRowView>
    );
  };

  const list = (
    <ul className="diff-files">
      {files.slice(0, rowLimit).map((row) => rowFor(row, true))}
      {files.length > rowLimit ? (
        <li className="diff-more-files">
          <button type="button" className="diff-link" onClick={() => setRowLimit(files.length)}>
            Show {plural(files.length - rowLimit, 'more file')}
          </button>
        </li>
      ) : null}
      {generated.length === 0 ? null : (
        <li className="diff-generated" data-testid="diff-generated">
          <button
            type="button"
            className="diff-row-main"
            aria-expanded={generatedOpen}
            onClick={() => setGeneratedOpen(!generatedOpen)}
          >
            <span className="diff-caret">{generatedOpen ? '▾' : '▸'}</span>
            <span className="diff-path">{plural(generated.length, 'generated file')}</span>
            <Counts additions={generatedTotals.additions} deletions={generatedTotals.deletions} />
          </button>
          {generatedOpen ? <ul className="diff-files">{generated.map((row) => rowFor(row, false))}</ul> : null}
        </li>
      )}
    </ul>
  );

  return (
    <div className="panel-diff" data-testid="panel-diff" data-layout={columns ? 'columns' : 'list'}>
      <SummaryBar
        sid={sid}
        totals={totals}
        viewed={viewedCount}
        {...(source === undefined ? {} : { source })}
        {...(updatedAt === undefined ? {} : { updatedAt })}
      />
      {rows.length === 0 ? (
        <p className="panel-note">No changes.</p>
      ) : columns ? (
        <div className="diff-columns">
          <div className="diff-list">{list}</div>
          <div className="diff-chosen">
            {chosenRow === undefined ? null : (
              <FileBody
                key={chosenRow.path}
                row={chosenRow}
                layout="side-by-side"
                {...(showAnyway === undefined ? {} : { onShowAnyway: showAnyway })}
              />
            )}
          </div>
        </div>
      ) : (
        list
      )}
    </div>
  );
}

/** C3 4.1.0 / C6 4.1.0: a summary first; a file's lines are drawn only once it is opened. */
export function DiffPanel({ content, panelId, sid, expanded = false, updatedAt }: PanelKindProps): JSX.Element {
  const parsed = useMemo(() => parsePanelContent('diff', content), [content]);
  if (!parsed.success) return <InvalidContent kind="diff" error={parsed.error} />;
  return (
    <DiffView
      diff={parsed.data}
      sid={sid}
      panelId={panelId}
      expanded={expanded}
      {...(updatedAt === undefined ? {} : { updatedAt })}
    />
  );
}
