import { useEffect, useRef } from 'react';
import { ACTION_IDS, type ActionRegistry, type AugDeckAction } from '../keys/actions';
import { useShellStore } from './shellStore';
import { openNewSession } from './useShellActions';
import type { ShellController } from './useShellController';

/**
 * C6 2.2.0: the context menu must not be the only way in. Every menu item is registered here with
 * the group in its title, which is also how the keyboard tests reach it without a right click.
 * Re-registered whenever the group list changes -- these actions name a specific group.
 */
export function useGroupActions(registry: ActionRegistry, controller: ShellController): void {
  const { groups } = controller;
  const latest = useRef(controller);
  latest.current = controller;

  useEffect(() => {
    const actions: AugDeckAction[] = [
      {
        id: ACTION_IDS.groupNew,
        title: 'New group',
        section: 'groups',
        keywords: ['folder', 'create'],
        run: () => useShellStore.getState().openDialog('newGroup'),
      },
    ];

    for (const group of groups) {
      actions.push(
        {
          id: ACTION_IDS.groupRename(group.gid),
          title: `Rename group ${group.name}`,
          section: 'groups',
          run: () => useShellStore.getState().setRenamingGroup(group.gid),
        },
        {
          id: ACTION_IDS.groupNewSession(group.gid),
          title: `New session in ${group.name}`,
          section: 'groups',
          run: () => openNewSession(group.name),
        },
        {
          id: ACTION_IDS.groupRemove(group.gid),
          title: `Remove group ${group.name}`,
          section: 'groups',
          run: () => latest.current.requestRemoveGroup(group.gid),
        },
      );
    }

    return registry.register(...actions);
  }, [registry, groups]);
}
