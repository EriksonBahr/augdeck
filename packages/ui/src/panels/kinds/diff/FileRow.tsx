import type { JSX, ReactNode } from 'react';
import { splitPath, squaresOf, STATUS_LETTER, type FileRow } from './model';

export function Counts({ additions, deletions }: { additions: number | null; deletions: number | null }): JSX.Element {
  if (additions === null && deletions === null) return <span className="diff-counts" />;
  return (
    <span className="diff-counts">
      <span className="diff-add">+{additions ?? 0}</span> <span className="diff-del">−{deletions ?? 0}</span>
    </span>
  );
}

/** One collapsed file: status, path with its folder dimmed, counts, and the five squares. */
export function FileRowView({
  row,
  open,
  viewed,
  onOpen,
  onViewed,
  children,
}: {
  row: FileRow;
  open: boolean;
  viewed: boolean;
  onOpen: () => void;
  /** Absent for generated files, which stay out of the review count. */
  onViewed?: () => void;
  children?: ReactNode;
}): JSX.Element {
  const { dir, name } = splitPath(row.path);
  return (
    <li
      className="diff-file"
      data-path={row.path}
      data-status={row.status}
      data-open={open}
      data-viewed={viewed}
    >
      <div className="diff-row">
        <button type="button" className="diff-row-main" aria-expanded={open} aria-label={row.path} onClick={onOpen}>
          <span className={`diff-status diff-status-${row.status}`} title={row.status}>
            {STATUS_LETTER[row.status]}
          </span>
          <span className="diff-path" title={row.oldPath === undefined ? row.path : `${row.oldPath} → ${row.path}`}>
            <span className="diff-dir">{dir}</span>
            {name}
          </span>
          {row.binary ? <span className="diff-counts diff-tag">binary</span> : <Counts additions={row.additions} deletions={row.deletions} />}
          <span className="diff-squares" aria-hidden="true">
            {squaresOf(row.additions, row.deletions).map((kind, i) => (
              <span key={i} className={`diff-square diff-square-${kind}`} />
            ))}
          </span>
        </button>
        {onViewed === undefined ? null : (
          <label className="diff-viewed" title="Viewed">
            <input type="checkbox" checked={viewed} onChange={onViewed} aria-label={`Viewed ${row.path}`} />
          </label>
        )}
      </div>
      {children}
    </li>
  );
}
