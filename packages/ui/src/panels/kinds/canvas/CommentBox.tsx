import { useState, type JSX } from 'react';
import { CANVAS_BODY_MAX } from '@augdeck/shared';
import type { Target } from './comments';

/** F45: what a pick opens. Whatever the board named is shown as text. */
export function CommentBox({
  title,
  target,
  onComment,
  onCancel,
}: {
  title: string;
  target: Target | null;
  onComment: (body: string) => void;
  onCancel: () => void;
}): JSX.Element {
  const [text, setText] = useState('');
  const body = text.trim();
  return (
    <div className="canvas-comment-box" data-testid="canvas-comment-box">
      <div className="canvas-comment-where">
        <span className="canvas-comment-board">{title}</span>
        {target === null ? (
          <span>whole board</span>
        ) : (
          <>
            <code className="canvas-comment-tag">{target.tag}</code>
            {target.text === undefined || target.text === '' ? null : <span>"{target.text}"</span>}
          </>
        )}
      </div>
      <textarea
        aria-label="Comment"
        placeholder="What should change?"
        maxLength={CANVAS_BODY_MAX}
        rows={3}
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          // The expanded panel closes on an Escape nothing else took.
          event.preventDefault();
          onCancel();
        }}
      />
      <div className="canvas-comment-actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="canvas-primary" disabled={body === ''} onClick={() => onComment(body)}>
          Add comment
        </button>
      </div>
    </div>
  );
}
