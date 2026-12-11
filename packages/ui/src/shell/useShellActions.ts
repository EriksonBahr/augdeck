import { useEffect, useRef } from 'react';
import { ACTION_IDS, type ActionRegistry, type AugDeckAction } from '../keys/actions';
import { CWD_FIELD_ATTR } from './CwdField';
import { useShellStore } from './shellStore';
import type { ShellController } from './useShellController';

/** Asking again while the dialog is open must not stack it or throw away what was typed. */
export function openNewSession(groupName = ''): void {
  const store = useShellStore.getState();
  if (store.dialog === 'newSession') {
    document.querySelector<HTMLInputElement>(`[${CWD_FIELD_ATTR}]`)?.focus();
    return;
  }
  store.setNewSessionGroup(groupName);
  store.openDialog('newSession');
}

/**
 * Registers the C6 actions the shell owns. Rows it does not own (`s`) stay unregistered
 * until their feature registers them — the engine needs no change.
 */
export function useShellActions(registry: ActionRegistry, controller: ShellController): void {
  const latest = useRef(controller);
  latest.current = controller;

  useEffect(() => {
    const c = (): ShellController => latest.current;
    const tabs: AugDeckAction[] = Array.from({ length: 9 }, (_, i) => ({
      id: ACTION_IDS.gotoTab(i + 1),
      title: `Go to tab ${i + 1}`,
      section: 'tabs',
      run: () => c().gotoIndex(i + 1),
    }));

    return registry.register(
      ...tabs,
      { id: ACTION_IDS.tabNext, title: 'Next tab', run: () => c().step(1) },
      { id: ACTION_IDS.tabPrev, title: 'Previous tab', run: () => c().step(-1) },
      { id: ACTION_IDS.tabAlternate, title: 'Last used tab', run: () => c().alternate() },
      { id: ACTION_IDS.mruNext, title: 'MRU next', run: () => c().cycle(1) },
      { id: ACTION_IDS.mruPrev, title: 'MRU previous', run: () => c().cycle(-1) },
      {
        id: ACTION_IDS.sessionNew,
        title: 'New session',
        keywords: ['create', 'tab'],
        run: () => openNewSession(),
      },
      { id: ACTION_IDS.sessionClose, title: 'Close session', run: () => c().requestClose() },
      {
        id: ACTION_IDS.sessionRecreate,
        title: 'Recreate tab (new claude, resume conversation)',
        keywords: ['recreate', 'recriar', 'reload', 'plugin', 'restart', 'respawn'],
        run: () => c().recreate(),
      },
      { id: ACTION_IDS.sessionRename, title: 'Rename session', run: () => c().requestRename() },
      {
        id: ACTION_IDS.sessionArchive,
        title: 'Archive session',
        keywords: ['archive', 'hide', 'history'],
        run: () => c().archive(),
      },
      {
        id: ACTION_IDS.historyOpen,
        title: 'History…',
        keywords: ['history', 'archived', 'restore', 'old sessions'],
        run: () => useShellStore.getState().openDialog('history'),
      },
      {
        id: ACTION_IDS.feedbackOpen,
        title: 'Feedback reports…',
        keywords: ['feedback', 'reports', 'issue', 'github', 'file'],
        run: () => useShellStore.getState().openDialog('feedback'),
      },
      { id: ACTION_IDS.toggleSidebar, title: 'Toggle fleet sidebar', run: () => c().toggleGroup('sidebar') },
      { id: ACTION_IDS.toggleContext, title: 'Toggle context panel', run: () => c().toggleGroup('context') },
      { id: ACTION_IDS.toggleZen, title: 'Zen mode', run: () => c().toggleZen() },
      { id: ACTION_IDS.focusDecisions, title: 'Focus decisions', run: () => c().focusTaskbar() },
      {
        id: ACTION_IDS.paletteOpen,
        title: 'Command palette',
        run: () => useShellStore.getState().openDialog('palette'),
      },
    );
  }, [registry]);
}
