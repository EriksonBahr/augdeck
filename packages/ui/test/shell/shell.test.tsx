import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEADER_WINDOW_MS } from '@augdeck/shared';
import { makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { useShellStore } from '../../src/shell/shellStore';
import { panelKey, useAugDeckStore } from '../../src/state';
import { advance, leader, press, renderShell, sessions } from './harness';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  act(() => useAugDeckStore.setState({ panels: new Map(), focusedSid: null }));
});

describe('shell keybindings', () => {
  it('focuses the first session and follows leader+1/2/3', () => {
    const { sentOf } = renderShell();
    expect(useShellStore.getState().activeSid).toBe('s1');

    leader('3');
    expect(useShellStore.getState().activeSid).toBe('s3');
    leader('2');
    expect(useShellStore.getState().activeSid).toBe('s2');

    expect(sentOf('session.focus')).toEqual([{ sid: 's1' }, { sid: 's3' }, { sid: 's2' }]);
  });

  it('walks creation order with n/p and alternates with space', () => {
    renderShell();
    leader('n');
    expect(useShellStore.getState().activeSid).toBe('s2');
    leader('p');
    expect(useShellStore.getState().activeSid).toBe('s1');
    leader('p');
    expect(useShellStore.getState().activeSid).toBe('s3');

    leader('space');
    expect(useShellStore.getState().activeSid).toBe('s1');
    leader('space');
    expect(useShellStore.getState().activeSid).toBe('s3');
  });

  it('cycles the MRU with ctrl+tab', () => {
    renderShell();
    leader('2');
    leader('3');
    expect(useShellStore.getState().mru).toEqual(['s3', 's2', 's1']);

    press({ key: 'Tab', ctrlKey: true });
    expect(useShellStore.getState().activeSid).toBe('s2');
    press({ key: 'Tab', ctrlKey: true, shiftKey: true });
    expect(useShellStore.getState().activeSid).toBe('s3');
  });

  it('toggles the docks and zen, and zen restores the previous flags', () => {
    renderShell();
    leader('f');
    expect(useShellStore.getState().ui.sidebar).toBe(true);
    leader('i');
    expect(useShellStore.getState().ui).toEqual({
      sidebar: true,
      context: true,
      zen: false,
    });

    leader('f');
    leader('z');
    expect(useShellStore.getState().ui.zen).toBe(true);
    expect(screen.getByTestId('shell').dataset['zen']).toBe('true');
    leader('z');
    expect(useShellStore.getState().ui).toEqual({
      sidebar: false,
      context: true,
      zen: false,
    });
  });

  it('gives every dock a collapsed rail that expands it', () => {
    renderShell();
    const rail = screen.getByTestId('rail-context');
    expect(rail.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByTestId('rail-sidebar')).toBeTruthy();

    fireEvent.click(rail);
    expect(useShellStore.getState().ui.context).toBe(true);
    expect(screen.getByTestId('rail-context').getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(screen.getByTestId('rail-context'));
    expect(useShellStore.getState().ui.context).toBe(false);
  });

  it('persists every layout change as layout.save after 1s', async () => {
    vi.useFakeTimers();
    try {
      const { sentOf } = renderShell();
      leader('f');
      expect(sentOf('layout.save')).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1000);

      const saves = sentOf('layout.save');
      expect(saves.length).toBeGreaterThan(0);
      const last = saves[saves.length - 1];
      expect(last?.id).toBe('workspace');
      expect(last?.json['ui']).toEqual({
        sidebar: true,
        context: false,
        zen: false,
      });
      expect(last?.json['dockview']).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the leader overlay and drops it on esc and on timeout', () => {
    vi.useFakeTimers();
    try {
      renderShell();
      expect(screen.queryByTestId('leader-overlay')).toBeNull();

      press({ key: ' ', ctrlKey: true });
      expect(screen.getByTestId('leader-overlay').textContent).toContain('Zen mode');

      press({ key: 'Escape' });
      expect(screen.queryByTestId('leader-overlay')).toBeNull();

      press({ key: ' ', ctrlKey: true });
      expect(screen.getByTestId('leader-overlay')).toBeTruthy();
      advance(LEADER_WINDOW_MS);
      expect(screen.queryByTestId('leader-overlay')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('never leaks the leader chord to the focused content', () => {
    renderShell();
    const host = screen.getByTestId('terminal-host');
    const seen = vi.fn();
    host.addEventListener('keydown', seen, true);

    press({ key: ' ', ctrlKey: true }, host);
    press({ key: 'z' }, host);

    expect(seen).not.toHaveBeenCalled();
    expect(useShellStore.getState().ui.zen).toBe(true);
  });

  it('never remounts the terminal host while layouts change', () => {
    renderShell();
    const host = screen.getByTestId('terminal-host');
    leader('z');
    leader('z');
    leader('i');
    leader('f');
    expect(useShellStore.getState().ui).toEqual({ sidebar: true, context: true, zen: false });
    expect(screen.getByTestId('terminal-host')).toBe(host);

    // The context dock also changes by itself, following the active session's panels (C6 5.2.0).
    act(() => {
      useAugDeckStore.setState({
        panels: new Map([
          [
            panelKey('s2', 'notes'),
            { sid: 's2', panelId: 'notes', title: 'Notes', kind: 'markdown', content: '#', placement: 'context', pin: false, updatedAt: 1 },
          ],
        ]),
      });
    });
    leader('3');
    expect(useShellStore.getState().ui.context).toBe(false);
    expect(screen.getByTestId('terminal-host')).toBe(host);
    leader('2');
    expect(useShellStore.getState().ui.context).toBe(true);
    expect(screen.getByTestId('terminal-host')).toBe(host);
  });
});

describe('command palette', () => {
  it('opens with leader+k, finds a session by fuzzy and switches to it', async () => {
    renderShell([
      ...sessions(2),
      makeSession({ sid: 's9', name: 'refactor-parser', createdAt: 9 }),
    ]);
    leader('k');

    fireEvent.change(screen.getByPlaceholderText('sessions and actions…'), {
      target: { value: 'rfcpars' },
    });
    const palette = within(screen.getByTestId('palette'));
    await waitFor(() => expect(palette.getByText('refactor-parser')).toBeTruthy());
    expect(palette.queryByText('sess-1')).toBeNull();

    fireEvent.click(palette.getByText('refactor-parser'));
    expect(useShellStore.getState().activeSid).toBe('s9');
    expect(screen.queryByTestId('palette')).toBeNull();
  });

  it('runs the new-session action from the palette', async () => {
    renderShell();
    press({ key: 'k', metaKey: true });

    fireEvent.change(screen.getByPlaceholderText('sessions and actions…'), {
      target: { value: 'new sess' },
    });
    const palette = within(screen.getByTestId('palette'));
    await waitFor(() => expect(palette.getByText('New session')).toBeTruthy());
    fireEvent.click(palette.getByText('New session'));

    expect(screen.getByTestId('new-session-modal')).toBeTruthy();
  });
});
