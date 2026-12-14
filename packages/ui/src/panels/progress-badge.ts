import { parsePanelContent, type Panel } from '@augdeck/shared';
import { progressLabel } from './kinds/ProgressPanel';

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
