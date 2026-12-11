import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useLayoutRestore } from '../../src/shell/useLayoutPersistence';
import { DEFAULT_UI_FLAGS } from '../../src/shell/layout';
import { useShellStore } from '../../src/shell/shellStore';
import { useAugDeckStore } from '../../src/state/store';

const expanded = { sidebar: true, context: true, zen: false };

function seed(layouts: Array<{ id: string; json: unknown }>): void {
  act(() => {
    useShellStore.setState({ ui: DEFAULT_UI_FLAGS });
    useAugDeckStore.setState({ layouts: layouts as never });
  });
}

describe('workspace layout restore', () => {
  afterEach(() => {
    cleanup();
    act(() => useShellStore.setState({ ui: DEFAULT_UI_FLAGS }));
  });

  it('brings the docks back the way the operator left them', () => {
    seed([{ id: 'workspace', json: { dockview: {}, ui: expanded } }]);
    renderHook(() => useLayoutRestore());
    expect(useShellStore.getState().ui).toEqual(expanded);
  });

  it('leaves the defaults alone when nothing was stored', () => {
    seed([]);
    renderHook(() => useLayoutRestore());
    expect(useShellStore.getState().ui).toEqual(DEFAULT_UI_FLAGS);
  });

  it('restores once, so a later hello cannot undo what the operator just did', () => {
    seed([{ id: 'workspace', json: { dockview: {}, ui: expanded } }]);
    const { rerender } = renderHook(() => useLayoutRestore());
    act(() => useShellStore.getState().setUi(DEFAULT_UI_FLAGS));
    act(() => {
      useAugDeckStore.setState({
        layouts: [{ id: 'workspace', json: { dockview: {}, ui: expanded } }] as never,
      });
    });
    rerender();
    expect(useShellStore.getState().ui).toEqual(DEFAULT_UI_FLAGS);
  });

  it('ignores a stored layout that no longer matches the shape', () => {
    seed([{ id: 'workspace', json: { nope: true } }]);
    renderHook(() => useLayoutRestore());
    expect(useShellStore.getState().ui).toEqual(DEFAULT_UI_FLAGS);
  });
});
