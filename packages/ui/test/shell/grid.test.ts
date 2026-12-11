// Must come first: WorkspaceGrid pulls in the panes, and with them the real xterm.
import '../terminal/harness';
import { describe, expect, it } from 'vitest';
import type { DockviewApi } from 'dockview';
import { applyVisibility } from '../../src/shell/WorkspaceGrid';
import { DEFAULT_UI_FLAGS } from '../../src/shell/layout';

function fakeApi(): {
  api: DockviewApi;
  visible: Record<string, boolean>;
  sized: Record<string, unknown>;
} {
  const visible: Record<string, boolean> = {};
  const sized: Record<string, unknown> = {};
  const api = {
    getPanel: (id: string) => ({
      group: {
        api: {
          setVisible: (value: boolean) => (visible[id] = value),
          setSize: (value: unknown) => (sized[id] = value),
        },
      },
    }),
  } as unknown as DockviewApi;
  return { api, visible, sized };
}

describe('dock visibility', () => {
  it('mirrors the ui flags onto the fixed groups', () => {
    const { api, visible } = fakeApi();
    applyVisibility(api, { ...DEFAULT_UI_FLAGS, sidebar: true, context: true });
    expect(visible).toEqual({ sidebar: true, context: true });
  });

  it('starts with every dock collapsed so the terminal owns the screen', () => {
    const { api, visible, sized } = fakeApi();
    applyVisibility(api, DEFAULT_UI_FLAGS);
    expect(visible).toEqual({ sidebar: false, context: false });
    expect(sized).toEqual({});
  });

  it('sizes a dock on expand instead of letting dockview halve the terminal', () => {
    const { api, sized } = fakeApi();
    applyVisibility(api, { ...DEFAULT_UI_FLAGS, context: true }, DEFAULT_UI_FLAGS);
    expect(sized).toEqual({ context: { width: 380 } });

    const again = fakeApi();
    applyVisibility(
      again.api,
      { ...DEFAULT_UI_FLAGS, context: true },
      { ...DEFAULT_UI_FLAGS, context: true },
    );
    expect(again.sized).toEqual({});
  });

  it('collapses every dock in zen mode', () => {
    const { api, visible } = fakeApi();
    applyVisibility(api, { sidebar: true, context: true, zen: true });
    expect(visible).toEqual({ sidebar: false, context: false });
  });
});
