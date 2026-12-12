import { useEffect, useRef } from 'react';
import { ACTION_IDS, type ActionRegistry, type AugDeckAction } from '../keys/actions';
import { useShellStore } from './shellStore';
import { openNewSession } from './useShellActions';
import type { ShellController } from './useShellController';

/**
 * C6: the context menu must not be the only way in. Every group item is registered here with the
 * group in its title, and so is every move of the active session (C6 4.0.0), which is also how the
 * keyboard tests reach them without a right click. Re-registered whenever the group list or the
 * active session's group changes -- these actions name a specific group.
 */
export function useGroupActions(registry: ActionRegistry, controller: ShellController): void {
  const { groups } = controller;
  const activeGid = controller.activeSession?.gid;
  const ownGid = groups.some((group) => group.gid === activeGid) ? activeGid : undefined;
  const latest = useRef(controller);
  latest.current = controller;

  useEffect(() => {
    const moveActive = (gid: string | null): void => {
      const sid = useShellStore.getState().activeSid;
      if (sid !== null) latest.current.setSessionGroup(sid, gid);
    };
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
      if (group.gid !== ownGid) {
        actions.push({
          id: ACTION_IDS.sessionMove(group.gid),
          title: `Move session to ${group.name}`,
          section: 'sessions',
          keywords: ['group', 'folder'],
          run: () => moveActive(group.gid),
        });
      }
    }

    if (ownGid !== undefined) {
      actions.push({
        id: ACTION_IDS.sessionUngroup,
        title: 'Remove session from its group',
        section: 'sessions',
        keywords: ['ungroup', 'loose', 'folder'],
        run: () => moveActive(null),
      });
    }

    return registry.register(...actions);
  }, [registry, groups, ownGid]);
}
