import type { JSX, ReactNode } from 'react';

/**
 * Container for the decision chips (F09); collapsed to height 0 while empty (C6).
 *
 * `data-empty` starts true and is owned by the chips from mount on: only they know what counts
 * as a chip, and only their subtree re-renders when an ask arrives. Computing it here would go
 * stale exactly when a chip shows up, collapsing the strip over it.
 */
export function Taskbar({ children }: { children?: ReactNode }): JSX.Element {
  return (
    <div
      className="taskbar"
      data-augdeck-taskbar=""
      data-testid="taskbar"
      data-empty="true"
      tabIndex={-1}
      aria-label="decisions"
    >
      {children}
    </div>
  );
}
