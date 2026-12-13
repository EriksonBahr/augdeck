import { useCallback, useEffect, useRef, type JSX } from 'react';
import { DockviewReact, type DockviewApi, type DockviewReadyEvent } from 'dockview';
import 'dockview/dist/styles/dockview.css';
import { DockRail } from './DockRail';
import { DOCK_EXPANDED_SIZE, DOCK_GROUPS, type UiFlags } from './layout';
import { CentralPane, ContextPane, SidebarPane } from './panes';
import { useShellStore } from './shellStore';

const components = {
  central: CentralPane,
  sidebar: SidebarPane,
  context: ContextPane,
};

/** Each dock draws its own header and the terminal has none (C6 5.1.0). */
export function buildDefaultGrid(api: DockviewApi): void {
  api.addPanel({ id: 'central', component: 'central', title: 'Terminal' });
  api.addPanel({
    id: 'sidebar',
    component: 'sidebar',
    title: 'Fleet',
    position: { direction: 'left' },
    initialWidth: 260,
  });
  api.addPanel({
    id: 'context',
    component: 'context',
    title: 'Context',
    position: { direction: 'right' },
    initialWidth: 320,
  });
  // A property of the live group: hiding the header neither rebuilds nor remounts it.
  for (const group of api.groups) group.header.hidden = true;
  api.getPanel('central')?.api.setActive();
}

/** Groups are hidden, never removed: the central TerminalHost is never remounted (C6). */
export function applyVisibility(api: DockviewApi, ui: UiFlags, previous?: UiFlags): void {
  for (const group of DOCK_GROUPS) {
    const panel = api.getPanel(group);
    if (!panel) continue;
    const expanded = ui[group] && !ui.zen;
    panel.group.api.setVisible(expanded);
    const wasExpanded = previous === undefined ? false : previous[group] && !previous.zen;
    if (expanded && !wasExpanded) panel.group.api.setSize(DOCK_EXPANDED_SIZE[group]);
  }
}

export interface WorkspaceGridProps {
  onApiReady?: (api: DockviewApi) => void;
}

export function WorkspaceGrid({ onApiReady }: WorkspaceGridProps): JSX.Element {
  const apiRef = useRef<DockviewApi | null>(null);
  const ui = useShellStore((s) => s.ui);
  const uiRef = useRef(ui);
  uiRef.current = ui;

  const onReady = useCallback(
    (event: DockviewReadyEvent) => {
      apiRef.current = event.api;
      buildDefaultGrid(event.api);
      applyVisibility(event.api, uiRef.current);
      onApiReady?.(event.api);
    },
    [onApiReady],
  );

  const previousUi = useRef<UiFlags | undefined>(undefined);
  useEffect(() => {
    if (apiRef.current !== null) applyVisibility(apiRef.current, ui, previousUi.current);
    previousUi.current = ui;
  }, [ui]);

  return (
    <div className="workspace-area" data-testid="workspace-area" data-zen={ui.zen}>
      {ui.zen ? null : <DockRail dock="sidebar" />}
      <div className="workspace-grid" data-testid="workspace-grid">
        <DockviewReact
          className="dockview-theme-dark"
          components={components}
          onReady={onReady}
          disableFloatingGroups
          disableDnd
          singleTabMode="fullwidth"
          hideBorders
        />
      </div>
      {ui.zen ? null : <DockRail dock="context" />}
    </div>
  );
}
