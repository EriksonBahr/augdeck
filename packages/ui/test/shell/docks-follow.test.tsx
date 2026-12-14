import { cleanup, fireEvent, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Panel } from '@augdeck/shared';
import { makeSession } from '../../src/shell/__fixtures__/fakeServices';
import type { DockGroup } from '../../src/shell/layout';
import { useShellStore } from '../../src/shell/shellStore';
import { panelKey, useAugDeckStore } from '../../src/state';
import { leader, renderShell, sessions } from './harness';

function panel(overrides: Partial<Panel> & Pick<Panel, 'panelId'>): Panel {
  return {
    sid: 's1',
    title: overrides.panelId,
    kind: 'markdown',
    content: '# notes',
    placement: 'context',
    pin: false,
    updatedAt: 1,
    ...overrides,
  };
}

function progress(current: number, sid = 's1'): Panel {
  return panel({ panelId: 'build', sid, title: 'Build', kind: 'progress', content: { current, total: 10 } });
}

const NOTES = panel({ panelId: 'notes', title: 'Notes' });

function setPanels(panels: Panel[]): void {
  act(() => {
    useAugDeckStore.setState({ panels: new Map(panels.map((p) => [panelKey(p.sid, p.panelId), p])) });
  });
}

function rail(dock: DockGroup): HTMLElement {
  return screen.getByTestId(`rail-${dock}`);
}

function expanded(dock: DockGroup): boolean {
  return rail(dock).getAttribute('aria-expanded') === 'true';
}

function count(dock: DockGroup): string | null {
  return screen.queryByTestId(`rail-count-${dock}`)?.textContent ?? null;
}

/** C6: the central TerminalHost is the same node across every layout change. */
function terminal(): HTMLElement {
  return screen.getByTestId('terminal-host');
}

function expectSameTerminal(before: HTMLElement): void {
  expect(screen.getByTestId('terminal-host')).toBe(before);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  act(() => useAugDeckStore.setState({ panels: new Map(), focusedSid: null, layouts: [] }));
});

describe('the context dock follows the active session (F45, C6 5.2.0)', () => {
  it('expands for a session with a panel and collapses for one without', () => {
    renderShell(sessions(2));
    const before = terminal();
    expect(expanded('context')).toBe(false);

    setPanels([NOTES]);
    expect(expanded('context')).toBe(true);
    expectSameTerminal(before);

    leader('2');
    expect(expanded('context')).toBe(false);
    expectSameTerminal(before);

    leader('1');
    expect(expanded('context')).toBe(true);
    expectSameTerminal(before);
  });

  it('keeps a collapse by the operator through a panel update and opens on a new panel', () => {
    renderShell(sessions(1));
    setPanels([progress(3)]);
    const before = terminal();

    fireEvent.click(rail('context'));
    expect(expanded('context')).toBe(false);

    setPanels([progress(4)]);
    expect(expanded('context')).toBe(false);
    expect(rail('context').querySelector('.dock-rail-badge')?.textContent).toBe('4/10');
    expectSameTerminal(before);

    setPanels([progress(4), NOTES]);
    expect(expanded('context')).toBe(true);
    expect(screen.getByTestId('panel-body').dataset['panelId']).toBe('notes');
    expectSameTerminal(before);
  });

  it('expands nothing in zen, and leaving zen shows the panels', () => {
    renderShell(sessions(1));
    const before = terminal();
    leader('z');
    setPanels([NOTES]);
    expect(useShellStore.getState().ui).toEqual({ sidebar: false, context: false, zen: true });
    expectSameTerminal(before);

    leader('z');
    expect(expanded('context')).toBe(true);
    expectSameTerminal(before);
  });

  it('decides on load from the panels, not from the saved flag', () => {
    renderShell(sessions(1));
    const before = terminal();
    act(() => {
      useAugDeckStore.setState({
        layouts: [{ id: 'workspace', json: { dockview: {}, ui: { sidebar: true, context: true, zen: false } } }],
      });
    });
    expect(useShellStore.getState().ui).toEqual({ sidebar: true, context: false, zen: false });

    setPanels([NOTES]);
    expect(expanded('context')).toBe(true);
    expectSameTerminal(before);
  });
});

describe('a collapsed rail counts what is behind it (C6 5.2.0)', () => {
  it('counts the active session panels on the context rail, above the progress badge', () => {
    renderShell(sessions(2));
    expect(count('context')).toBeNull();

    setPanels([NOTES, progress(3), panel({ panelId: 'other', sid: 's2' })]);
    expect(expanded('context')).toBe(true);
    expect(count('context')).toBeNull();

    fireEvent.click(rail('context'));
    expect(count('context')).toBe('2');
    const badge = rail('context').querySelector('.dock-rail-badge');
    expect(badge?.textContent).toBe('3/10');
    const position = screen.getByTestId('rail-count-context').compareDocumentPosition(badge as Element);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    leader('2');
    expect(expanded('context')).toBe(true);
    expect(count('context')).toBeNull();

    setPanels([NOTES, progress(3)]);
    expect(expanded('context')).toBe(false);
    expect(count('context')).toBeNull();
  });

  it('counts the sessions in needs_you on the fleet rail and never expands the fleet for them', () => {
    const fake = renderShell(sessions(3));
    expect(count('sidebar')).toBeNull();

    act(() =>
      fake.setSessions([
        makeSession({ sid: 's1', createdAt: 1, state: 'needs_you' }),
        makeSession({ sid: 's2', createdAt: 2, state: 'needs_you' }),
        makeSession({ sid: 's3', createdAt: 3, state: 'working' }),
      ]),
    );
    expect(count('sidebar')).toBe('2');
    expect(screen.getByTestId('rail-count-sidebar').classList.contains('dock-rail-count-sidebar')).toBe(true);
    expect(expanded('sidebar')).toBe(false);

    leader('f');
    expect(count('sidebar')).toBeNull();
    leader('f');
    expect(count('sidebar')).toBe('2');

    act(() => fake.setSessions(sessions(3)));
    expect(count('sidebar')).toBeNull();
  });
});
