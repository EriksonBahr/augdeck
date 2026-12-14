import { render } from '@testing-library/react';
import { act } from 'react';
import { vi } from 'vitest';
import type { Panel, PanelPlacement } from '@augdeck/shared';
import { PanelHost, usePanelExpand } from '../../src/panels';
import { makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { useShellStore } from '../../src/shell/shellStore';
import { panelKey, useAugDeckStore } from '../../src/state';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export function makePanel(overrides: Partial<Panel> & Pick<Panel, 'panelId' | 'sid'>): Panel {
  return {
    title: overrides.panelId,
    kind: 'markdown',
    content: `# ${overrides.panelId}`,
    placement: 'context',
    pin: false,
    updatedAt: 1_754_150_400_000,
    ...overrides,
  };
}

/** Every panel belongs to a visible session, as it does in a store fed by `hello`. */
export function setPanels(panels: Panel[], focusedSid: string | null): void {
  const sids = new Set([...panels.map((panel) => panel.sid), ...(focusedSid === null ? [] : [focusedSid])]);
  act(() => {
    useAugDeckStore.setState({
      panels: new Map(panels.map((panel) => [panelKey(panel.sid, panel.panelId), panel])),
      sessions: new Map([...sids].map((sid) => [sid, makeSession({ sid })])),
      focusedSid,
    });
  });
}

export function upsert(panel: Panel): void {
  act(() => {
    const { panels: current, sessions: known } = useAugDeckStore.getState();
    const panels = new Map(current);
    panels.set(panelKey(panel.sid, panel.panelId), panel);
    const sessions = known.has(panel.sid)
      ? known
      : new Map(known).set(panel.sid, makeSession({ sid: panel.sid }));
    useAugDeckStore.setState({ panels, sessions });
  });
}

export function resetPanels(): void {
  useAugDeckStore.setState({
    panels: new Map(),
    sessions: new Map(),
    focusedSid: null,
    gitDiffs: new Map(),
    reviewSends: new Map(),
    canvasAsks: new Map(),
  });
  useShellStore.setState({ activeSid: null });
  usePanelExpand.setState({ active: null, expanded: null });
  vi.useRealTimers();
}

export function renderHost(placement: PanelPlacement = 'context') {
  return render(<PanelHost placement={placement} />);
}

export function tabIds(): string[] {
  return [...document.querySelectorAll('.panel-tab')].map(
    (tab) => tab.getAttribute('data-panel-id') ?? '',
  );
}
