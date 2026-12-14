import { useLayoutEffect } from 'react';
import { useDockPanels, useVisibleSid } from '../panels';
import { panelKey } from '../state';
import { useShellStore } from './shellStore';

const SEPARATOR = '\n';

/**
 * Feeds the context rule (C6 5.2.0) what the dock would show. Before paint, so a session switch
 * and its dock change land in the same frame. Panel updates that keep their ids do not re-run it.
 */
export function useContextFollow(): void {
  const sid = useVisibleSid();
  const panels = useDockPanels('context');
  const keys = panels.map((panel) => panelKey(panel.sid, panel.panelId)).join(SEPARATOR);

  useLayoutEffect(() => {
    useShellStore.getState().followContext(sid, keys === '' ? [] : keys.split(SEPARATOR));
  }, [sid, keys]);
}
