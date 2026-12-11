import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { DockviewApi } from 'dockview';
import { useAugDeckStore } from '../state/store';
import {
  LAYOUT_SAVE_DEBOUNCE_MS,
  WORKSPACE_LAYOUT_ID,
  buildWorkspaceLayout,
  createDebouncer,
  parseWorkspaceLayout,
  type UiFlags,
} from './layout';
import { useShellServices } from './services';
import { useShellStore } from './shellStore';

/**
 * The other half of the persistence: `hello` carries the stored `workspace` layout, and without
 * this the docks come back on defaults after every restart. Only the flags are restored --
 * replaying the serialised dockview would remount the terminal, which C6 forbids.
 */
export function useLayoutRestore(): void {
  const layouts = useAugDeckStore((s) => s.layouts);
  const setUi = useShellStore((s) => s.setUi);
  const restored = useRef(false);

  useEffect(() => {
    if (restored.current) return;
    const stored = layouts.find((layout) => layout.id === WORKSPACE_LAYOUT_ID);
    if (stored === undefined) return;
    restored.current = true;
    const parsed = parseWorkspaceLayout(stored.json);
    if (parsed !== null) setUi(parsed.ui);
  }, [layouts, setUi]);
}

/** C6: every layout change is persisted as `layout.save { id: "workspace" }`, debounced 1s. */
export function useLayoutPersistence(api: DockviewApi | null): void {
  const services = useShellServices();
  const ui = useShellStore((s) => s.ui);
  const debouncer = useMemo(() => createDebouncer(LAYOUT_SAVE_DEBOUNCE_MS), []);
  const latest = useRef<{ api: DockviewApi | null; ui: UiFlags }>({ api, ui });
  latest.current = { api, ui };

  const save = useCallback(() => {
    const current = latest.current;
    if (current.api === null) return;
    services.send('layout.save', {
      id: WORKSPACE_LAYOUT_ID,
      json: buildWorkspaceLayout(current.api.toJSON(), current.ui),
    });
  }, [services]);

  useEffect(() => {
    if (api !== null) debouncer.schedule(save);
  }, [api, ui, debouncer, save]);

  useEffect(() => {
    if (api === null) return undefined;
    const disposable = api.onDidLayoutChange(() => debouncer.schedule(save));
    return () => disposable.dispose();
  }, [api, debouncer, save]);

  useEffect(() => () => debouncer.cancel(), [debouncer]);
}
