import type { JSX } from 'react';
import { actions, panelKey, useAugDeckStore } from '../../../state';
import { reviewCounts, type Note } from './review';

/** C6 4.2.0: shown while the panel has any comment; Send names what `review.send` would send. */
export function ReviewBar({ sid, panelId, notes }: { sid: string; panelId: string; notes: readonly Note[] }): JSX.Element {
  const ask = useAugDeckStore((s) => s.reviewSends.get(panelKey(sid, panelId)));
  const { yours, claude, sendable } = reviewCounts(notes);
  const pending = ask?.status === 'pending';
  return (
    <div className="diff-review-bar" data-testid="diff-review-bar">
      <span className="diff-review-counts">
        {yours} yours, {claude} from Claude
      </span>
      {ask?.status === 'refused' ? (
        <span className="diff-review-refused" role="status" data-testid="diff-review-refused">
          {ask.msg ?? ask.code}
        </span>
      ) : null}
      <button
        type="button"
        className="diff-note-button diff-note-primary"
        disabled={sendable === 0 || pending}
        onClick={() => actions.sendReview(sid, panelId)}
      >
        Send {sendable} to session
      </button>
    </div>
  );
}
