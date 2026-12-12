/** Action ids are the stable contract between the leader/palette engine and features. */
export const ACTION_IDS = {
  gotoTab: (n: number) => `tab.goto.${n}`,
  tabNext: 'tab.next',
  tabPrev: 'tab.prev',
  tabAlternate: 'tab.alternate',
  mruNext: 'tab.mru.next',
  mruPrev: 'tab.mru.prev',
  sessionNew: 'session.new',
  sessionClose: 'session.close',
  sessionRename: 'session.rename',
  sessionRecreate: 'session.recreate',
  sessionArchive: 'session.archive',
  sessionMove: (gid: string) => `session.move.${gid}`,
  sessionUngroup: 'session.ungroup',
  historyOpen: 'history.open',
  feedbackOpen: 'feedback.open',
  toggleSidebar: 'toggle.sidebar',
  toggleContext: 'toggle.context',
  toggleZen: 'toggle.zen',
  focusDecisions: 'focus.decisions',
  paletteOpen: 'palette.open',
  terminalSearch: 'terminal.search',
  panelExpand: 'panel.expand',
  diffUncommitted: 'diff.uncommitted',
  diffBranch: 'diff.branch',
  groupNew: 'group.new',
  groupRename: (gid: string) => `group.rename.${gid}`,
  groupNewSession: (gid: string) => `group.session.${gid}`,
  groupRemove: (gid: string) => `group.remove.${gid}`,
} as const;

export interface AugDeckAction {
  id: string;
  title: string;
  run: () => void;
  /** Extra fuzzy-match text for the palette. */
  keywords?: string[];
  section?: string;
}

export interface ActionRegistry {
  register: (...actions: AugDeckAction[]) => () => void;
  get: (id: string) => AugDeckAction | undefined;
  list: () => readonly AugDeckAction[];
  run: (id: string) => boolean;
  subscribe: (listener: () => void) => () => void;
}

export function createActionRegistry(initial: AugDeckAction[] = []): ActionRegistry {
  const actions = new Map<string, AugDeckAction>();
  const listeners = new Set<() => void>();
  let snapshot: readonly AugDeckAction[] = [];

  const emit = (): void => {
    snapshot = [...actions.values()];
    for (const listener of listeners) listener();
  };

  const register: ActionRegistry['register'] = (...incoming) => {
    for (const action of incoming) actions.set(action.id, action);
    emit();
    return () => {
      for (const action of incoming) {
        if (actions.get(action.id) === action) actions.delete(action.id);
      }
      emit();
    };
  };

  register(...initial);

  return {
    register,
    get: (id) => actions.get(id),
    list: () => snapshot,
    run: (id) => {
      const action = actions.get(id);
      if (action === undefined) return false;
      action.run();
      return true;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
