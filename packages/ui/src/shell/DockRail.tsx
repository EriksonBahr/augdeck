import type { JSX } from 'react';
import { fleetCounts } from '../fleet';
import { progressBadgeOf, useDockPanels } from '../panels';
import { Icon, type IconName } from './icons';
import { DOCK_LABELS, DOCK_SIDE, type DockGroup } from './layout';
import { useShellServices } from './services';
import { useShellStore } from './shellStore';

const ICON: Record<DockGroup, IconName> = { sidebar: 'fleet', context: 'context' };

/**
 * The collapsed half of every dock (C6): a dock is either an expanded panel or this rail,
 * never absent. The rail is also the control that switches between the two.
 */
export function DockRail({ dock }: { dock: DockGroup }): JSX.Element {
  const expanded = useShellStore((s) => s.ui[dock]);
  const panels = useDockPanels(dock);
  const sessions = useShellServices().useSessions();
  // Structured progress is summarisable while collapsed; prose is not.
  const badge = progressBadgeOf(panels);
  const count = expanded ? 0 : dock === 'context' ? panels.length : fleetCounts(sessions).needsYou;
  const toggle = useShellStore((s) => s.toggleGroup);
  const label = DOCK_LABELS[dock];

  return (
    <button
      type="button"
      className={`dock-rail dock-rail-${DOCK_SIDE[dock]}`}
      data-testid={`rail-${dock}`}
      data-expanded={expanded}
      aria-expanded={expanded}
      aria-label={label}
      title={label}
      onClick={() => toggle(dock)}
    >
      <span className="dock-rail-icon">
        <Icon name={ICON[dock]} />
      </span>
      {count === 0 ? null : (
        <span className={`dock-rail-count dock-rail-count-${dock}`} data-testid={`rail-count-${dock}`}>
          {count}
        </span>
      )}
      {badge === undefined ? null : <RailBadge text={badge} />}
    </button>
  );
}

/** "7/12" reads as a stacked fraction in a 28 px rail; the text stays `7/12`. */
function RailBadge({ text }: { text: string }): JSX.Element {
  const [done, total] = text.split('/');
  return (
    <span className="dock-rail-badge">
      {total === undefined ? (
        text
      ) : (
        <>
          <span>{done}</span>
          <span className="dock-rail-badge-bar">/</span>
          <span>{total}</span>
        </>
      )}
    </span>
  );
}
