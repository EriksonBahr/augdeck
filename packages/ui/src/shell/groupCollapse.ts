import { create } from 'zustand';

/**
 * C6 2.1.0: collapse belongs to the viewer, not to the fleet. Two viewers may look at the same
 * daemon differently, and that is not divergent state -- so it lives here, never on the wire.
 * Expanded gids are stored, which is what keeps "collapsed is the default" true for a group this
 * viewer has never seen.
 */
const STORAGE_KEY = 'augdeck.tabgroups.expanded';

function storage(): Storage | undefined {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage;
  } catch {
    return undefined;
  }
}

export function readExpanded(): Set<string> {
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (raw === null || raw === undefined) return new Set();
    const parsed: unknown = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeExpanded(gids: ReadonlySet<string>): void {
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify([...gids]));
  } catch {
    // Storage blocked: the strip still opens and closes, it just forgets on reload.
  }
}

export interface GroupCollapseState {
  expanded: Set<string>;
  toggle: (gid: string) => void;
  reload: () => void;
}

export const useGroupCollapse = create<GroupCollapseState>((set, get) => ({
  expanded: readExpanded(),
  toggle: (gid) => {
    const expanded = new Set(get().expanded);
    if (!expanded.delete(gid)) expanded.add(gid);
    writeExpanded(expanded);
    set({ expanded });
  },
  reload: () => set({ expanded: readExpanded() }),
}));
