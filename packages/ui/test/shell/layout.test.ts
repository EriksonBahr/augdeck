import { afterEach, describe, expect, it, vi } from 'vitest';
import { clientDataSchemas } from '@augdeck/shared';
import {
  DEFAULT_UI_FLAGS,
  LAYOUT_SAVE_DEBOUNCE_MS,
  WORKSPACE_LAYOUT_ID,
  buildWorkspaceLayout,
  createDebouncer,
  parseWorkspaceLayout,
} from '../../src/shell/layout';

afterEach(() => vi.restoreAllMocks());

describe('workspace layout', () => {
  it('serializes as C6 requires and validates against the C1 payload', () => {
    const json = buildWorkspaceLayout(
      { grid: { root: {} } },
      { ...DEFAULT_UI_FLAGS, context: true, zen: true },
    );
    expect(json).toEqual({
      dockview: { grid: { root: {} } },
      ui: { sidebar: false, context: true, zen: true },
    });
    expect(
      clientDataSchemas['layout.save'].safeParse({ id: WORKSPACE_LAYOUT_ID, json }).success,
    ).toBe(true);
  });

  it('round-trips and rejects malformed payloads', () => {
    const json = buildWorkspaceLayout(null, DEFAULT_UI_FLAGS);
    expect(parseWorkspaceLayout(json)).toEqual({ dockview: null, ui: DEFAULT_UI_FLAGS });

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(parseWorkspaceLayout({ ui: { sidebar: 'yes' } })).toBeNull();
    expect(warn).toHaveBeenCalled();
  });
});

describe('debouncer', () => {
  it('collapses bursts into a single 1s-delayed call', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const debouncer = createDebouncer(LAYOUT_SAVE_DEBOUNCE_MS);

    debouncer.schedule(run);
    debouncer.schedule(run);
    vi.advanceTimersByTime(LAYOUT_SAVE_DEBOUNCE_MS - 1);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);

    debouncer.schedule(run);
    debouncer.cancel();
    vi.advanceTimersByTime(LAYOUT_SAVE_DEBOUNCE_MS);
    expect(run).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
