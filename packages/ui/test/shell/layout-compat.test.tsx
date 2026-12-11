// Must come first: it stubs the browser APIs dockview probes in jsdom.
import '../terminal/harness';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DockviewReact, type DockviewApi, type SerializedDockview } from 'dockview';
import { DEFAULT_UI_FLAGS, type UiFlags } from '../../src/shell/layout';
import { useShellStore } from '../../src/shell/shellStore';
import { useLayoutRestore } from '../../src/shell/useLayoutPersistence';
import { useAugDeckStore } from '../../src/state/store';

interface SavedWorkspace {
  dockview: SerializedDockview;
  ui: UiFlags;
}

/** `workspace` rows that dockview 3.2.0 persisted from a real browser, docks collapsed and open. */
const SAVED = JSON.parse(
  readFileSync(join(import.meta.dirname, 'fixtures/dockview-3.2.0-workspace.json'), 'utf8'),
) as Record<'collapsed' | 'expanded', SavedWorkspace>;

const VARIANTS = Object.entries(SAVED) as Array<[keyof typeof SAVED, SavedWorkspace]>;

afterEach(() => {
  cleanup();
  act(() => {
    useShellStore.setState({ ui: DEFAULT_UI_FLAGS });
    useAugDeckStore.setState({ layouts: [] });
  });
});

describe('layouts saved by dockview 3.2.0', () => {
  for (const [name, saved] of VARIANTS) {
    it(`restores the dock flags of the ${name} workspace`, () => {
      act(() => {
        useShellStore.setState({ ui: { ...DEFAULT_UI_FLAGS, zen: true } });
        useAugDeckStore.setState({ layouts: [{ id: 'workspace', json: { ...saved } }] });
      });
      renderHook(() => useLayoutRestore());
      expect(useShellStore.getState().ui).toEqual(saved.ui);
    });
  }

  for (const [name, saved] of VARIANTS) {
    it(`loads the ${name} grid into the current dockview`, () => {
      let api: DockviewApi | null = null;
      const pane = () => <div />;
      render(
        <DockviewReact
          components={{ central: pane, sidebar: pane, context: pane }}
          onReady={(event) => {
            api = event.api;
          }}
        />,
      );
      const loaded = api as DockviewApi | null;
      if (loaded === null) throw new Error('dockview never became ready');

      act(() => loaded.fromJSON(saved.dockview));

      expect(loaded.panels.map((panel) => panel.id).sort()).toEqual(['central', 'context', 'sidebar']);
      for (const dock of ['sidebar', 'context'] as const) {
        expect(loaded.getPanel(dock)?.group.api.isVisible).toBe(saved.ui[dock]);
      }
      expect(loaded.getPanel('central')?.group.api.isVisible).toBe(true);
    });
  }
});
