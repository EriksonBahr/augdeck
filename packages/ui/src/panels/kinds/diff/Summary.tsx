import type { JSX } from 'react';
import type { DiffSource } from '@augdeck/shared';
import { actions, useAugDeckStore } from '../../../state';
import { relativeTime, useNow } from '../../time';
import { Counts } from './FileRow';
import { plural, type Totals } from './model';

/** Scope and refresh: only for a diff git wrote, since only that one can be asked for again. */
function GitControls({ sid, source, updatedAt }: { sid: string; source: DiffSource; updatedAt?: number }): JSX.Element {
  const pending = useAugDeckStore((s) => s.gitDiffs.get(sid)?.status === 'pending');
  const now = useNow();
  return (
    <span className="diff-git">
      <span className="diff-scope" role="group" aria-label="Diff scope">
        {(['uncommitted', 'branch'] as const).map((scope) => (
          <button
            key={scope}
            type="button"
            aria-pressed={source.scope === scope}
            onClick={() => actions.requestGitDiff(sid, scope)}
          >
            {scope === 'uncommitted' ? 'Uncommitted' : 'Branch'}
          </button>
        ))}
      </span>
      <button
        type="button"
        className="diff-refresh"
        aria-label="Refresh diff"
        disabled={pending}
        onClick={() => actions.requestGitDiff(sid, source.scope)}
      >
        ↻ {pending ? 'reading…' : updatedAt === undefined ? '' : relativeTime(updatedAt, now)}
      </button>
    </span>
  );
}

export function SummaryBar({
  sid,
  totals,
  viewed,
  source,
  updatedAt,
}: {
  sid: string;
  totals: Totals;
  viewed: number;
  source?: DiffSource;
  updatedAt?: number;
}): JSX.Element {
  return (
    <div className="diff-bar">
      <span className="diff-summary" data-testid="diff-summary">
        {plural(totals.files, 'file')} <Counts additions={totals.additions} deletions={totals.deletions} />
      </span>
      {source?.scope === 'branch' && source.base !== undefined ? <span className="diff-base">vs {source.base}</span> : null}
      <span className="diff-viewed-count" data-testid="diff-viewed-count">
        {viewed} of {totals.files} viewed
      </span>
      {source === undefined ? null : (
        <GitControls sid={sid} source={source} {...(updatedAt === undefined ? {} : { updatedAt })} />
      )}
    </div>
  );
}
