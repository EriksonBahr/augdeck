import type { JSX } from 'react';
import { FleetSidebar } from '../fleet';
import { PanelHost } from '../panels';
import { TerminalHost } from '../terminal';
import { EmptyWindow } from './EmptyWindow';
import { useShellServices } from './services';
import { useShellStore } from './shellStore';

/** Every pane body lives in its owning feature directory; this file is the only wiring point. */
export function CentralPane(): JSX.Element {
  const sessions = useShellServices().useSessions();
  const activeSid = useShellStore((s) => s.activeSid);
  const session = sessions.find((s) => s.sid === activeSid);

  return (
    <div className="pane pane-central" data-testid="terminal-host" data-sid={session?.sid ?? ''}>
      <TerminalHost sid={session?.sid ?? null} />
      {sessions.length === 0 ? <EmptyWindow /> : null}
    </div>
  );
}

export function SidebarPane(): JSX.Element {
  return (
    <div className="pane pane-sidebar" data-testid="pane-sidebar">
      <FleetSidebar />
    </div>
  );
}

export function ContextPane(): JSX.Element {
  return (
    <div className="pane pane-context" data-testid="pane-context">
      <PanelHost placement="context" />
    </div>
  );
}
