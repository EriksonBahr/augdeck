import type { JSX } from 'react';
import type { Pending } from './comments';

/** F46: the comments the viewer holds, numbered as their pins, and the one Send. */
export function PendingList({
  comments,
  titles,
  pending,
  refused,
  onDelete,
  onSend,
}: {
  comments: readonly Pending[];
  titles: ReadonlyMap<string, string>;
  /** A `canvas.send` is waiting for its answer. */
  pending: boolean;
  refused: string | null;
  onDelete: (id: number) => void;
  onSend: () => void;
}): JSX.Element {
  const n = comments.length;
  return (
    <div className="canvas-comments" data-testid="canvas-comments">
      <ol>
        {comments.map(({ id, comment }, index) => (
          <li key={id} data-testid="canvas-comment-item">
            <span className="canvas-pin-number">{index + 1}</span>
            <span className="canvas-comment-where">
              <span className="canvas-comment-board">{titles.get(comment.board) ?? comment.board}</span>
              {comment.target === undefined ? (
                <span>whole board</span>
              ) : (
                <code className="canvas-comment-tag">{comment.target.tag}</code>
              )}
            </span>
            <span className="canvas-comment-body">{comment.body}</span>
            <button type="button" aria-label={`Delete comment ${index + 1}`} onClick={() => onDelete(id)}>
              ×
            </button>
          </li>
        ))}
      </ol>
      <div className="canvas-comments-bar">
        {refused === null ? null : (
          <span className="canvas-refused" role="status" data-testid="canvas-send-refused">
            {refused}
          </span>
        )}
        <button type="button" className="canvas-primary" disabled={pending} onClick={onSend}>
          Send {n} {n === 1 ? 'comment' : 'comments'}
        </button>
      </div>
    </div>
  );
}
