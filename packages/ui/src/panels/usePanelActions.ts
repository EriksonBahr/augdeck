import { useEffect } from 'react';
import type { DiffScope } from '@augdeck/shared';
import { ACTION_IDS, type ActionRegistry } from '../keys/actions';
import { useShellStore } from '../shell/shellStore';
import { actions } from '../state';
import { usePanelExpand } from './expand';
import { visibleSid } from './visible';

/** C6 4.1.0 `leader g`: the visible session's diff, shown in the context dock once it arrives. */
function showGitDiff(scope: DiffScope): void {
  const sid = visibleSid();
  if (sid === null) return;
  useShellStore.getState().revealContext();
  actions.requestGitDiff(sid, scope);
}

/** The panels' palette actions and leader keys (C6 4.1.0: `g`, `e`). */
export function usePanelActions(registry: ActionRegistry): void {
  useEffect(
    () =>
      registry.register(
        {
          id: ACTION_IDS.panelExpand,
          title: 'Expand panel',
          keywords: ['zoom', 'fullscreen', 'maximize', 'panel'],
          section: 'panels',
          run: () => usePanelExpand.getState().toggle(),
        },
        {
          id: ACTION_IDS.diffUncommitted,
          title: 'Diff: uncommitted changes',
          keywords: ['git', 'changes', 'review'],
          section: 'panels',
          run: () => showGitDiff('uncommitted'),
        },
        {
          id: ACTION_IDS.diffBranch,
          title: 'Diff: branch changes',
          keywords: ['git', 'changes', 'review', 'merge base'],
          section: 'panels',
          run: () => showGitDiff('branch'),
        },
      ),
    [registry],
  );
}
