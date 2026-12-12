import { create } from 'zustand';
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

export interface ShellUiState {
  activeSid: string | null;
  mru: string[];
  ui: UiFlags;
  /** Flags to restore when zen is switched off. */
  preZen: UiFlags | null;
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
  setUi: (ui: UiFlags) => void;
  toggleGroup: (group: DockGroup) => void;
  toggleZen: () => void;
  /** Expands a collapsed fleet; zen keeps the terminal alone (C6 4.0.0). */
  revealFleet: () => void;
  /** Expands a collapsed context dock, leaving zen: the operator asked for a panel (C6 4.1.0). */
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

/** Client-only view state. Server state stays in the C1 store (`state/store.ts`). */
export const useShellStore = create<ShellUiState>((set) => ({
  activeSid: null,
  mru: [],
  ui: DEFAULT_UI_FLAGS,
  preZen: null,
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

  setUi: (ui) => set({ ui, preZen: null }),

  toggleGroup: (group) =>
    set((s) => {
      const ui: UiFlags = { ...s.ui, zen: false };
      ui[group] = !s.ui[group];
      return { ui, preZen: null };
    }),

  toggleZen: () =>
    set((s) =>
      s.ui.zen
        ? { ui: s.preZen ?? DEFAULT_UI_FLAGS, preZen: null }
        : {
            preZen: s.ui,
            ui: { sidebar: false, context: false, zen: true },
          },
    ),

  revealFleet: () =>
    set((s) => (s.ui.zen || s.ui.sidebar ? {} : { ui: { ...s.ui, sidebar: true }, preZen: null })),

  revealContext: () =>
    set((s) => (s.ui.context && !s.ui.zen ? {} : { ui: { ...s.ui, context: true, zen: false }, preZen: null })),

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
