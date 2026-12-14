import { create } from 'zustand';
import { decideContext, type ContextEvent, type ContextInput } from './contextRule';
import { DEFAULT_UI_FLAGS, type DockGroup, type UiFlags } from './layout';
import { dropMru, pushMru } from './mru';

export type ShellDialog =
  | 'none'
  | 'palette'
  | 'newSession'
  | 'newGroup'
  | 'history'
  | 'feedback';

/** Where a session's name is edited: its tab (or its group's tab) or its fleet row (C6 4.0.0). */
export type RenameSurface = 'strip' | 'fleet';

/** What was right-clicked; the menu derives its items from this (C6 4.0.0). */
export type MenuTarget =
  | { kind: 'group'; gid: string }
  | { kind: 'session'; sid: string; surface: RenameSurface }
  | { kind: 'strip' };

export interface ShellMenu {
  target: MenuTarget;
  x: number;
  y: number;
}

/** What the context dock follows (C6 5.2.0): never persisted. */
export type ContextFollow = Omit<ContextInput, 'expanded'>;

export interface ShellUiState {
  activeSid: string | null;
  mru: string[];
  ui: UiFlags;
  /** Flags to restore when zen is switched off. */
  preZen: UiFlags | null;
  follow: ContextFollow;
  dialog: ShellDialog;
  /**
   * Which group the fleet is narrowed to (C6 2.2.0). Deliberately never persisted: coming back
   * from an F5 into a filtered fleet is exactly the "my sessions are gone" scare.
   */
  scopeGid: string | null;
  menu: ShellMenu | null;
  renamingSid: string | null;
  renameSurface: RenameSurface;
  renamingGid: string | null;
  confirmCloseSid: string | null;
  confirmRemoveGid: string | null;
  /** Group name the new-session modal opens with; "new session here" seeds it. */
  newSessionGroup: string;
  createError: string | null;
  /** `session.create` sent, waiting for the daemon's `session.upsert` or `error`. */
  creating: boolean;

  activate: (sid: string) => void;
  forget: (sid: string) => void;
  /** The saved flags; the context dock is the rule's (C6 5.2.0). */
  setUi: (ui: UiFlags) => void;
  /** The visible session and the keys of the panels its context dock holds. */
  followContext: (sid: string | null, panels: readonly string[]) => void;
  /** `context` records the operator's choice for the active session. */
  toggleGroup: (group: DockGroup) => void;
  toggleZen: () => void;
  /** Expands a collapsed fleet; zen keeps the terminal alone (C6 4.0.0). */
  revealFleet: () => void;
  /** Expands a collapsed context dock, leaving zen: the operator asked for a panel (C6 4.1.0). Kept as their choice. */
  revealContext: () => void;
  openDialog: (dialog: ShellDialog) => void;
  closeDialog: () => void;
  setScope: (gid: string | null) => void;
  openMenu: (menu: ShellMenu) => void;
  closeMenu: () => void;
  setRenaming: (sid: string | null, surface?: RenameSurface) => void;
  setRenamingGroup: (gid: string | null) => void;
  setConfirmClose: (sid: string | null) => void;
  setConfirmRemoveGroup: (gid: string | null) => void;
  setNewSessionGroup: (name: string) => void;
  setCreating: (creating: boolean) => void;
  setCreateError: (message: string | null) => void;
}

const FOLLOW: ContextEvent = { kind: 'follow' };

/** The one place the context rule is applied. Zen expands nothing. */
function applyRule(ui: UiFlags, follow: ContextFollow, event: ContextEvent): Pick<ShellUiState, 'ui' | 'follow'> {
  const decision = decideContext({ ...follow, expanded: ui.context }, event);
  const next = decision.choices === follow.choices ? follow : { ...follow, choices: decision.choices };
  if (ui.zen || ui.context === decision.expanded) return { ui, follow: next };
  return { ui: { ...ui, context: decision.expanded }, follow: next };
}

/** Client-only view state. Server state stays in the C1 store (`state/store.ts`). */
export const useShellStore = create<ShellUiState>((set) => ({
  activeSid: null,
  mru: [],
  ui: DEFAULT_UI_FLAGS,
  preZen: null,
  follow: { sid: null, panels: [], choices: new Map() },
  dialog: 'none',
  scopeGid: null,
  menu: null,
  renamingSid: null,
  renameSurface: 'strip',
  renamingGid: null,
  confirmCloseSid: null,
  confirmRemoveGid: null,
  newSessionGroup: '',
  createError: null,
  creating: false,

  activate: (sid) => set((s) => ({ activeSid: sid, mru: pushMru(s.mru, sid) })),

  forget: (sid) =>
    set((s) => ({
      mru: dropMru(s.mru, sid),
      activeSid: s.activeSid === sid ? null : s.activeSid,
      renamingSid: s.renamingSid === sid ? null : s.renamingSid,
      confirmCloseSid: s.confirmCloseSid === sid ? null : s.confirmCloseSid,
    })),

  setUi: (ui) => set((s) => ({ ...applyRule(ui, s.follow, FOLLOW), preZen: null })),

  followContext: (sid, panels) => set((s) => applyRule(s.ui, { ...s.follow, sid, panels }, FOLLOW)),

  toggleGroup: (group) =>
    set((s) => {
      const ui: UiFlags = { ...s.ui, zen: false };
      ui[group] = !s.ui[group];
      const event: ContextEvent = group === 'context' ? { kind: 'toggle', expanded: ui.context } : FOLLOW;
      return { ...applyRule(ui, s.follow, event), preZen: null };
    }),

  toggleZen: () =>
    set((s) =>
      s.ui.zen
        ? { ...applyRule(s.preZen ?? DEFAULT_UI_FLAGS, s.follow, FOLLOW), preZen: null }
        : {
            preZen: s.ui,
            ui: { sidebar: false, context: false, zen: true },
          },
    ),

  revealFleet: () =>
    set((s) => (s.ui.zen || s.ui.sidebar ? {} : { ui: { ...s.ui, sidebar: true }, preZen: null })),

  revealContext: () =>
    set((s) =>
      s.ui.context && !s.ui.zen
        ? {}
        : {
            ...applyRule({ ...s.ui, context: true, zen: false }, s.follow, { kind: 'toggle', expanded: true }),
            preZen: null,
          },
    ),

  openDialog: (dialog) => set({ dialog, createError: null, creating: false }),
  closeDialog: () => set({ dialog: 'none', creating: false }),
  setScope: (gid) => set({ scopeGid: gid }),
  openMenu: (menu) => set({ menu }),
  closeMenu: () => set({ menu: null }),
  setRenaming: (sid, surface = 'strip') => set({ renamingSid: sid, renameSurface: surface }),
  setRenamingGroup: (gid) => set({ renamingGid: gid }),
  setConfirmClose: (sid) => set({ confirmCloseSid: sid }),
  setConfirmRemoveGroup: (gid) => set({ confirmRemoveGid: gid }),
  setNewSessionGroup: (name) => set({ newSessionGroup: name }),
  setCreating: (creating) => set({ creating }),
  setCreateError: (message) => set({ createError: message, creating: false }),
}));
