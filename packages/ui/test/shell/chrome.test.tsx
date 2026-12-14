// Must come first: the shell mounts the real xterm, which probes canvas/WebGL on import.
import '../terminal/harness';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Panel } from '@augdeck/shared';
import { applyChrome } from '../../src/shell/chrome';
import { Shell } from '../../src/shell/Shell';
import { ShellServicesProvider } from '../../src/shell/services';
import {
  createFakeServices,
  makeFeedbackItem,
  makeSession,
} from '../../src/shell/__fixtures__/fakeServices';
import { useShellStore } from '../../src/shell/shellStore';
import { panelKey, useAugDeckStore } from '../../src/state';
import { leader, renderShell, resetShell, sessions } from './harness';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAugDeckStore.setState({ panels: new Map(), sessions: new Map(), focusedSid: null });
});

function status(): string {
  return screen.getByTestId('status').textContent ?? '';
}

describe('status bar', () => {
  it('is a row of the shell with the text the status line had', () => {
    const fake = renderShell();
    const bar = screen.getByTestId('statusbar');
    expect(bar.parentElement).toBe(screen.getByTestId('shell'));
    expect(status()).toBe('connected · 3 sessions');
    expect(screen.getByTestId('status').className).toBe('status status-open');

    act(() => {
      fake.setServerVersion('0.8.0');
      fake.setLastError({ code: 'unknown_session', msg: 'unknown session s9' });
      fake.setSessions(sessions(1));
    });
    expect(status()).toBe('connected · 1 session · augdeckd 0.8.0 · error: unknown session s9');

    act(() => fake.setConnection('closed'));
    expect(status()).toBe('disconnected · 1 session · augdeckd 0.8.0 · error: unknown session s9');
    expect(screen.getByTestId('status').className).toBe('status status-closed');
  });

  it('carries the feedback button, which opens the reports', () => {
    const fake = renderShell();
    act(() => fake.setFeedback([makeFeedbackItem({ id: 'aaaa000000000001' })]));
    expect(status()).toBe('connected · 3 sessions · 1 report to file');

    fireEvent.click(within(screen.getByTestId('status')).getByTestId('feedback-count'));
    expect(useShellStore.getState().dialog).toBe('feedback');
  });

  it('hints the leader key the keybindings resolve to', () => {
    resetShell();
    const fake = createFakeServices(sessions(1));
    render(
      <ShellServicesProvider value={fake.services}>
        <Shell keybindingsOverrides={{ leader: 'ctrl+b' }} />
      </ShellServicesProvider>,
    );
    const hint = within(screen.getByTestId('statusbar')).getByText('ctrl+b');
    expect(hint.tagName).toBe('KBD');
  });
});

describe('empty window', () => {
  it('shows over the terminal with no session and leaves when the first arrives', () => {
    const fake = renderShell([]);
    const host = screen.getByTestId('terminal-host');
    const terminal = screen.getByTestId('terminal');
    const empty = within(host).getByTestId('empty-window');
    expect(empty.textContent).toContain('No sessions yet');
    expect(within(empty).getByRole('button', { name: /New session/ }).textContent).toBe('New sessionctrl+space t');

    act(() => fake.setSessions([makeSession({ sid: 's1', name: 'first' })]));
    expect(screen.queryByTestId('empty-window')).toBeNull();
    expect(screen.getByTestId('terminal-host')).toBe(host);
    expect(screen.getByTestId('terminal')).toBe(terminal);

    act(() => fake.setSessions([]));
    expect(screen.getByTestId('empty-window')).toBeTruthy();
    expect(screen.getByTestId('terminal')).toBe(terminal);
  });

  it('opens the new session dialog through the action its key runs, and shows the keys', () => {
    renderShell([]);
    const empty = screen.getByTestId('empty-window');
    expect([...empty.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual([
      'ctrl+space',
      'ctrl+space k',
      'ctrl+space f',
    ]);
    fireEvent.click(within(empty).getByRole('button', { name: /New session/ }));
    expect(useShellStore.getState().dialog).toBe('newSession');
  });
});

describe('title bar', () => {
  it('opens the palette from its button and shows the key the bindings give it', () => {
    resetShell();
    const fake = createFakeServices(sessions(2));
    render(
      <ShellServicesProvider value={fake.services}>
        <Shell keybindingsOverrides={{ bindings: { 'palette.open': 'j' } }} />
      </ShellServicesProvider>,
    );
    const button = screen.getByRole('button', { name: 'command palette' });
    expect(button.textContent).toBe('ctrl+space j');
    fireEvent.click(button);
    expect(useShellStore.getState().dialog).toBe('palette');
  });

  it('opens the new session dialog from its icon button', () => {
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: 'new session' }));
    expect(useShellStore.getState().dialog).toBe('newSession');
  });
});

describe('docks', () => {
  function progress(): Panel {
    return {
      panelId: 'build',
      sid: 's1',
      title: 'build',
      kind: 'progress',
      content: { current: 3, total: 10 },
      placement: 'context',
      pin: false,
      updatedAt: 1,
    };
  }

  it('gives a rail its icon, its name as accessible name, aria-expanded, its badge and its toggle', () => {
    renderShell();
    act(() => {
      useAugDeckStore.setState({
        panels: new Map([[panelKey('s1', 'build'), progress()]]),
        sessions: new Map([['s1', makeSession({ sid: 's1' })]]),
        focusedSid: 's1',
      });
    });
    const rail = screen.getByRole('button', { name: 'Context' });
    expect(rail.dataset['testid']).toBe('rail-context');
    expect(rail.getAttribute('title')).toBe('Context');
    expect(rail.querySelector('svg')).toBeTruthy();
    // The session has a panel, so the dock followed it (C6 5.2.0).
    expect(rail.getAttribute('aria-expanded')).toBe('true');
    expect(rail.querySelector('.dock-rail-badge')?.textContent).toBe('3/10');

    fireEvent.click(rail);
    expect(rail.getAttribute('aria-expanded')).toBe('false');
    expect(rail.querySelector('.dock-rail-badge')?.textContent).toBe('3/10');
    fireEvent.click(rail);
    expect(rail.getAttribute('aria-expanded')).toBe('true');
  });

  it("hides Dockview's tab row on all three groups and never remounts the terminal for it", () => {
    renderShell();
    const host = screen.getByTestId('terminal-host');
    const rows = (): HTMLElement[] => [
      ...document.querySelectorAll<HTMLElement>('.dv-tabs-and-actions-container'),
    ];
    expect(rows()).toHaveLength(3);
    expect(rows().map((row) => row.style.display)).toEqual(['none', 'none', 'none']);

    leader('f');
    leader('i');
    leader('z');
    leader('z');
    expect(useShellStore.getState().ui).toEqual({ sidebar: true, context: true, zen: false });
    expect(rows().map((row) => row.style.display)).toEqual(['none', 'none', 'none']);
    expect(screen.getByTestId('terminal-host')).toBe(host);
  });
});

describe('data-chrome', () => {
  it('follows the query string', () => {
    const root = document.createElement('html');
    applyChrome(root, '?chrome=inset');
    expect(root.dataset['chrome']).toBe('inset');
    applyChrome(root, '');
    expect(root.dataset['chrome']).toBeUndefined();
    applyChrome(root, '?chrome=inset&x=1');
    expect(root.dataset['chrome']).toBe('inset');
    applyChrome(root, '?chrome=native');
    expect(root.hasAttribute('data-chrome')).toBe(false);
  });
});
