import type { JSX } from 'react';
import { useAugDeckStore } from '../state';

const REFUSALS: Record<string, string> = {
  not_a_repo: 'this folder is not in a git repository',
  no_base: 'no default branch to compare with',
  git_failed: 'git failed',
  unknown_session: 'the session is gone',
};

/** C6 4.1.0: a refused `git.diff` is said in the dock and changes no panel. */
export function GitDiffNotice({ sid, hasDiff }: { sid: string | null; hasDiff: boolean }): JSX.Element | null {
  const ask = useAugDeckStore((s) => (sid === null ? undefined : s.gitDiffs.get(sid)));
  if (sid === null || ask === undefined) return null;
  if (ask.status === 'pending' && !hasDiff) {
    return (
      <p className="panel-notice" role="status" data-status="pending">
        Reading the diff…
      </p>
    );
  }
  if (ask.status !== 'refused') return null;
  return (
    <p className="panel-notice" role="alert" data-status="refused" data-code={ask.code}>
      <span>No diff: {REFUSALS[ask.code ?? ''] ?? ask.code}.</span>
      {ask.msg === undefined ? null : <span className="panel-notice-detail">{ask.msg}</span>}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => useAugDeckStore.getState().noteGitDiff(sid, null)}
      >
        ×
      </button>
    </p>
  );
}
