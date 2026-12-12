import { useState, type JSX } from 'react';
import { REVIEW_BODY_MAX } from '@augdeck/shared';
import type { Side } from './review';

/** C6 4.2.0: what a click on a line's number opens under it. The text is the box's alone. */
export function CommentBox({
  side,
  line,
  onComment,
  onCancel,
}: {
  side: Side;
  line: number;
  onComment: (body: string) => void;
  onCancel: () => void;
}): JSX.Element {
  const [text, setText] = useState('');
  const body = text.trim();
  return (
    <div className="diff-note diff-note-box" data-testid="diff-comment-box">
      <div className="diff-note-head">
        <span className="diff-note-who">You</span>
        <span className="diff-note-where">
          line {line}
          {side === 'old' ? ' (old)' : ''}
        </span>
      </div>
      <textarea
        className="diff-note-input"
        aria-label={`Comment on line ${line}`}
        placeholder="Leave a comment"
        maxLength={REVIEW_BODY_MAX}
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
      <div className="diff-note-actions">
        <button type="button" className="diff-note-button" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="diff-note-button diff-note-primary"
          disabled={body === ''}
          onClick={() => onComment(body)}
        >
          Comment
        </button>
      </div>
    </div>
  );
}
