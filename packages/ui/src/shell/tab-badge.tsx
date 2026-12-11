import type { JSX } from 'react';
import type { Session, SessionState } from '@augdeck/shared';
// Styles live under `fleet/`, the directory F07 owns on the UI side.
import '../fleet/fleet.css';

/** C4 visual map. `starting` shares the working glyph without its animation. */
const GLYPH: Record<SessionState, string> = {
  starting: '⋯',
  working: '⋯',
  needs_you: '●',
  idle: '',
  parked: '⏸',
  dead: '✕',
};

/**
 * Seam owned by F07: the C4 visual mapping (⋯ working, ● needs_you, unread dot, ⏸ parked,
 * ✕ dead, compacting sublabel). `TabStrip` renders it and nothing else touches state.
 */
export function TabBadge({ session }: { session: Session }): JSX.Element {
  return (
    <>
      <span className="tab-state" data-state={session.state} aria-hidden="true">
        {GLYPH[session.state]}
      </span>
      {session.flags.bgTasks > 0 ? (
        <span
          className="tab-bg"
          title={`${session.flags.bgTasks} running in background`}
          aria-label={`${session.flags.bgTasks} background tasks`}
        >
          {session.flags.bgTasks}
        </span>
      ) : null}
      {session.flags.unread ? <span className="tab-unread" aria-label="unread" /> : null}
      {session.flags.compacting ? <span className="tab-sublabel">compacting…</span> : null}
    </>
  );
}
