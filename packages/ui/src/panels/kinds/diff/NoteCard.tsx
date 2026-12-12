import type { JSX } from 'react';
import type { Note, ReviewHandlers } from './review';

/** C6 4.2.0: one comment under its line; what was sent keeps its place and loses its buttons. */
export function NoteCard({
  note,
  review,
  where = false,
}: {
  note: Note;
  review: ReviewHandlers;
  /** Listed away from its line: say which line it is on. */
  where?: boolean;
}): JSX.Element {
  const agent = note.by === 'agent';
  const state = note.sent ? 'sent' : note.dismissed ? 'dismissed' : agent ? 'open' : 'pending';
  return (
    <div className="diff-note" data-testid="diff-note" data-by={note.by} data-state={state} data-id={note.id}>
      <div className="diff-note-head">
        <span className="diff-note-who">{agent ? 'Claude' : 'You'}</span>
        {agent && note.severity !== undefined ? (
          <span className={`diff-note-tag diff-note-${note.severity}`}>{note.severity}</span>
        ) : null}
        {note.sent ? <span className="diff-note-tag">sent</span> : agent ? null : <span className="diff-note-tag">pending</span>}
        {where ? (
          <span className="diff-note-where">
            line {note.line}
            {note.side === 'old' ? ' (old)' : ''}
          </span>
        ) : null}
        {note.sent ? null : agent ? (
          <button type="button" className="diff-link diff-note-act" onClick={() => review.dismiss(note.id, !note.dismissed)}>
            {note.dismissed ? 'Restore' : 'Dismiss'}
          </button>
        ) : (
          <button type="button" className="diff-link diff-note-act" onClick={() => review.remove(note.id)}>
            Delete
          </button>
        )}
      </div>
      <div className="diff-note-body">{note.body}</div>
    </div>
  );
}
