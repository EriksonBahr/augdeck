import { useMemo } from 'react';
import type { Panel, PanelPlacement } from '@augdeck/shared';
import { useAugDeckStore } from '../state/store';
import { useVisibleSid } from './visible';

/** `sidebar` has no host of its own (that pane belongs to the fleet), so it rides in `context`. */
export function hostsPlacement(host: PanelPlacement, placement: PanelPlacement): boolean {
  return placement === host || (host === 'context' && placement === 'sidebar');
}

/**
 * Panels of the focused session plus pinned ones from every visible session, in store insertion
 * order: an upsert keeps its slot, so a tab never jumps while Claude updates it. An archived
 * session (F33) keeps its panels in the store for the restore, and `live` is what hides them.
 */
export function visiblePanels(
  panels: Map<string, Panel>,
  sid: string | null,
  host: PanelPlacement,
  live: { has(sid: string): boolean },
): Panel[] {
  const visible: Panel[] = [];
  for (const panel of panels.values()) {
    if (!hostsPlacement(host, panel.placement)) continue;
    if (panel.sid === sid || (panel.pin && live.has(panel.sid))) visible.push(panel);
  }
  // The curated `tasks` board wins over the ambient TodoWrite mirror: same information, and the
  // one the model chose to keep is the one it maintains.
  const curated = new Set(visible.filter((p) => p.panelId === 'tasks').map((p) => p.sid));
  return visible.filter((p) => !(p.panelId === 'todos' && curated.has(p.sid)));
}

/** What a dock shows for the visible session. */
export function useDockPanels(placement: PanelPlacement): Panel[] {
  const panels = useAugDeckStore((s) => s.panels);
  const sessions = useAugDeckStore((s) => s.sessions);
  const sid = useVisibleSid();
  return useMemo(() => visiblePanels(panels, sid, placement, sessions), [panels, sid, placement, sessions]);
}
