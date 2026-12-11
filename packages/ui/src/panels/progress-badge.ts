import { parsePanelContent, type Panel, type PanelPlacement } from '@augdeck/shared';
import { useAugDeckStore } from '../state/store';
import { progressLabel } from './kinds/ProgressPanel';
import { visiblePanels } from './selectors';

/**
 * A collapsed dock can only summarise what arrived as data. This is why `progress` is a kind
 * and not a drawn bar: "12/20" is derivable, an ASCII bar in markdown is not.
 */
export function progressBadgeOf(panels: readonly Panel[]): string | undefined {
  const running = panels
    .filter((panel) => panel.kind === 'progress')
    .map((panel) => parsePanelContent('progress', panel.content))
    .filter((parsed) => parsed.success)
    .map((parsed) => parsed.data)
    .filter((value) => (value.state ?? 'running') === 'running');

  const first = running[0];
  return first === undefined ? undefined : progressLabel(first);
}

export function useProgressBadge(placement: PanelPlacement): string | undefined {
  const panels = useAugDeckStore((s) => s.panels);
  const focusedSid = useAugDeckStore((s) => s.focusedSid);
  const sessions = useAugDeckStore((s) => s.sessions);
  return progressBadgeOf(visiblePanels(panels, focusedSid, placement, sessions));
}
