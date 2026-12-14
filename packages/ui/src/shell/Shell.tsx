import { useMemo, useState, type JSX } from 'react';
import type { DockviewApi } from 'dockview';
import { createActionRegistry } from '../keys/actions';
import { leaderHints, useActions, useLeader } from '../keys/useLeader';
import { useNotifications } from '../notify';
import { usePanelActions } from '../panels';
import { useTerminalActions } from '../terminal';
import { StripContextMenu } from './ContextMenu';
import {
  ConfirmCloseDialog,
  ConfirmRemoveGroupDialog,
  NewGroupModal,
  NewSessionModal,
} from './dialogs';
import { DockApiProvider } from './dock-context';
import { FeedbackDialog, useFeedbackOpen } from './FeedbackDialog';
import { HistoryDialog } from './HistoryDialog';
import { useGroupActions } from './groupActions';
import { ShellKeysProvider, type ShellKeys } from './keys-context';
import { LeaderOverlay } from './LeaderOverlay';
import { Palette } from './Palette';
import { StatusBar } from './StatusBar';
import { TabStrip } from './TabStrip';
import { WorkspaceGrid } from './WorkspaceGrid';
import { useContextFollow } from './useContextFollow';
import { useKeybindings } from './useKeybindings';
import { useLayoutPersistence, useLayoutRestore } from './useLayoutPersistence';
import { useShellActions } from './useShellActions';
import { useShellController } from './useShellController';
import { useShellStore } from './shellStore';
import './shell.css';

export interface ShellProps {
  keybindingsOverrides?: unknown;
}

export function Shell({ keybindingsOverrides }: ShellProps = {}): JSX.Element {
  const controller = useShellController();
  const registry = useMemo(() => createActionRegistry(), []);
  const keys = useKeybindings(keybindingsOverrides);
  const [dockApi, setDockApi] = useState<DockviewApi | null>(null);

  useShellActions(registry, controller);
  useGroupActions(registry, controller);
  useTerminalActions(registry);
  usePanelActions(registry);
  // Registry, not App: passing it is what puts the sound toggle in the palette.
  useNotifications(registry);
  useLayoutRestore();
  useLayoutPersistence(dockApi);
  useContextFollow();
  useFeedbackOpen();

  const actions = useActions(registry);
  const { open: leaderOpen } = useLeader({ registry, keys });
  const hints = useMemo(() => leaderHints(keys, actions), [keys, actions]);
  const shellKeys = useMemo<ShellKeys>(() => ({ keys, run: (id) => registry.run(id) }), [keys, registry]);
  const dialog = useShellStore((s) => s.dialog);
  const zen = useShellStore((s) => s.ui.zen);

  return (
    <DockApiProvider value={dockApi}>
    <ShellKeysProvider value={shellKeys}>
    <div className="augdeck-shell" data-testid="shell" data-zen={zen}>
      <TabStrip controller={controller} />
      {/* Drawn only under the inset chrome: it drags the window and keeps the terminal off its controls. */}
      {zen ? <div className="zen-bar" aria-hidden="true" /> : null}
      <WorkspaceGrid onApiReady={setDockApi} />
      <StatusBar />
      {leaderOpen ? <LeaderOverlay leader={keys.leader} hints={hints} /> : null}
      {dialog === 'palette' ? (
        <Palette registry={registry} keys={keys} controller={controller} />
      ) : null}
      {dialog === 'newSession' ? <NewSessionModal controller={controller} /> : null}
      {dialog === 'newGroup' ? <NewGroupModal controller={controller} /> : null}
      {dialog === 'history' ? <HistoryDialog controller={controller} /> : null}
      {dialog === 'feedback' ? <FeedbackDialog /> : null}
      <ConfirmCloseDialog controller={controller} />
      <ConfirmRemoveGroupDialog controller={controller} />
      <StripContextMenu controller={controller} />
    </div>
    </ShellKeysProvider>
    </DockApiProvider>
  );
}
