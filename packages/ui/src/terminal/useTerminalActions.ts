import { useEffect } from 'react';
import { ACTION_IDS, type ActionRegistry } from '../keys/actions';
import { useTerminalStore } from './terminalStore';

/** C6 `leader+s`: the row the shell leaves unregistered until this feature is mounted. */
export function useTerminalActions(registry: ActionRegistry): void {
  useEffect(
    () =>
      registry.register({
        id: ACTION_IDS.terminalSearch,
        title: 'Search scrollback',
        keywords: ['find', 'terminal', 'grep'],
        section: 'terminal',
        run: () => useTerminalStore.getState().openSearch(),
      }),
    [registry],
  );
}
