import type { JSX } from 'react';
import { useProgressBadge } from '../panels';
import { DOCK_LABELS, DOCK_SIDE, type DockGroup } from './layout';
import { useShellStore } from './shellStore';

/**
 * The collapsed half of every dock (C6): a dock is either an expanded panel or this rail,
 * never absent. The rail is also the control that switches between the two.
 */
export function DockRail({ dock }: { dock: DockGroup }): JSX.Element {
  const expanded = useShellStore((s) => s.ui[dock]);
  // Structured progress is summarisable while collapsed; prose is not.
  const badge = useProgressBadge(dock);
  const toggle = useShellStore((s) => s.toggleGroup);
  const label = DOCK_LABELS[dock];

  return (
    <button
      type="button"
      className={`dock-rail dock-rail-${DOCK_SIDE[dock]}`}
      data-testid={`rail-${dock}`}
      data-expanded={expanded}
      aria-expanded={expanded}
      aria-label={`${expanded ? 'collapse' : 'expand'} ${label}`}
      title={label}
      onClick={() => toggle(dock)}
    >
      <span className="dock-rail-label">{label}</span>
      {badge === undefined ? null : <span className="dock-rail-badge">{badge}</span>}
    </button>
  );
}
