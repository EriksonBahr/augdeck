import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@augdeck/shared';
import { makeGroup, makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { useShellStore } from '../../src/shell/shellStore';
import { useAugDeckStore } from '../../src/state/store';
import { leader, renderShell } from './harness';

const RELEASE = makeGroup({ gid: 'g1', name: 'release', createdAt: 1 });
const SPIKE = makeGroup({ gid: 'g2', name: 'spike', createdAt: 2 });
const LATER = makeGroup({ gid: 'g3', name: 'later', createdAt: 3 });

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** `docs` is the oldest, so the focus lands outside any group on mount. */
function fleet(): Session[] {
  return [
    makeSession({ sid: 's3', name: 'docs', createdAt: 1 }),
    makeSession({ sid: 's1', name: 'api', createdAt: 2, gid: 'g1', state: 'needs_you' }),
    makeSession({ sid: 's2', name: 'web', createdAt: 3, gid: 'g1', state: 'working' }),
    makeSession({ sid: 's4', name: 'proto', createdAt: 4, gid: 'g2' }),
  ];
}

/** The fleet lives in the sidebar dock, and a collapsed dock mounts nothing (C6). */
function renderFleet(sessions: Session[] = fleet(), groups = [RELEASE, SPIKE]) {
  const view = renderShell(sessions, groups);
  act(() => useShellStore.getState().toggleGroup('sidebar'));
  return view;
}

function listed(): string[] {
  return [...screen.getByTestId('fleet').querySelectorAll('.fleet-row')].map(
    (row) => row.getAttribute('data-testid') ?? '',
  );
}

const scope = (): string | null =>
  screen.queryByTestId('fleet-scope')?.querySelector('.fleet-scope-name')?.textContent ?? null;

describe('F30 acceptance 1: a group tab narrows the fleet to that group', () => {
  it('filters the list and counts what the list shows', () => {
    renderFleet();
    expect(listed()).toHaveLength(4);
    expect(screen.getByTestId('fleet-counts').textContent).toBe('1 working·1 needs you·0 unread');

    fireEvent.click(screen.getByLabelText('group release'));

    expect(listed().sort()).toEqual(['fleet-row-s1', 'fleet-row-s2']);
    // The trap: filtering the list and forgetting the counters prints "0 sessions" under
    // "3 needs you".
    expect(screen.getByTestId('fleet-counts').textContent).toBe('1 working·1 needs you·0 unread');

    fireEvent.click(screen.getByLabelText('group spike'));
    expect(listed()).toEqual(['fleet-row-s4']);
    expect(screen.getByTestId('fleet-counts').textContent).toBe('0 working·0 needs you·0 unread');
  });

  it('activates the group session and tells the daemon once (C6 4.0.0)', () => {
    const { sentOf } = renderFleet();
    const focusBefore = sentOf('session.focus').length;

    fireEvent.click(screen.getByLabelText('group release'));

    expect(useShellStore.getState().activeSid).toBe('s1');
    expect(sentOf('session.focus').slice(focusBefore)).toEqual([{ sid: 's1' }]);
    expect(useShellStore.getState().scopeGid).toBe('g1');
  });

  it('keeps grouping the scoped list by cwd', () => {
    renderFleet([
      makeSession({ sid: 's1', name: 'api', cwd: '/repos/api', createdAt: 1, gid: 'g1' }),
      makeSession({ sid: 's2', name: 'web', cwd: '/repos/web', createdAt: 2, gid: 'g1' }),
      makeSession({ sid: 's3', name: 'out', cwd: '/repos/out', createdAt: 3 }),
    ]);
    fireEvent.click(screen.getByLabelText('group release'));

    expect(screen.getByTestId('fleet-group-api')).toBeTruthy();
    expect(screen.getByTestId('fleet-group-web')).toBeTruthy();
    expect(screen.queryByTestId('fleet-group-out')).toBeNull();
  });

  it('keeps the scope on a group selected while empty (C6 4.0.0)', () => {
    renderFleet(fleet(), [RELEASE, SPIKE, LATER]);
    fireEvent.click(screen.getByLabelText('group later'));

    expect(useShellStore.getState().scopeGid).toBe('g3');
    expect(scope()).toBe('later');
    expect(listed()).toEqual([]);
    expect(useShellStore.getState().activeSid).toBe('s3');
  });
});

describe('F30 acceptances 2 and 3: selecting a session scopes to its own group', () => {
  it('gives the fleet back when the selected tab is loose', () => {
    renderFleet();
    fireEvent.click(screen.getByLabelText('group release'));
    expect(listed()).toHaveLength(2);

    fireEvent.click(screen.getByRole('tab', { name: /docs/ }));

    expect(useShellStore.getState().scopeGid).toBeNull();
    expect(listed()).toHaveLength(4);
    expect(screen.queryByTestId('fleet-scope')).toBeNull();
  });

  it('scopes on the group of a session picked from its fleet row (C6 4.0.0)', () => {
    const { sentOf } = renderFleet();
    expect(scope()).toBeNull();

    fireEvent.click(screen.getByTestId('fleet-row-s2'));

    expect(useShellStore.getState().activeSid).toBe('s2');
    expect(useAugDeckStore.getState().focusedSid).toBe('s2');
    expect(sentOf('session.focus').at(-1)).toEqual({ sid: 's2' });
    expect(scope()).toBe('release');
    expect(listed().sort()).toEqual(['fleet-row-s1', 'fleet-row-s2']);
    expect(screen.getByTestId('group-tab-g1').querySelector('.group-session')?.textContent).toBe('web');
  });

  it('switches inside the group from the fleet and keeps the scope', () => {
    renderFleet();
    fireEvent.click(screen.getByLabelText('group release'));
    expect(useShellStore.getState().activeSid).toBe('s1');

    fireEvent.click(screen.getByTestId('fleet-row-s2'));

    expect(useShellStore.getState().activeSid).toBe('s2');
    expect(scope()).toBe('release');
    expect(screen.getByTestId('terminal-host').dataset['sid']).toBe('s2');
  });

  it('follows leader+1..9 the same way a click does', () => {
    renderFleet();
    // 1 = release, 2 = spike, 3 = docs.
    leader('3');
    expect(useShellStore.getState().scopeGid).toBeNull();
    leader('1');
    expect(useShellStore.getState().scopeGid).toBe('g1');
  });

  it('follows a session picked from the palette', async () => {
    renderFleet();
    leader('k');
    const palette = within(screen.getByTestId('palette'));
    await waitFor(() => expect(palette.getByText('proto')).toBeTruthy());
    fireEvent.click(palette.getByText('proto'));

    expect(useShellStore.getState().activeSid).toBe('s4');
    expect(scope()).toBe('spike');
  });
});

describe('F30 acceptance 4: the scope announces itself and has a way out', () => {
  it('names the group and goes back to the whole fleet', () => {
    renderFleet();
    fireEvent.click(screen.getByLabelText('group release'));

    const banner = screen.getByTestId('fleet-scope');
    expect(banner.textContent).toContain('release');

    fireEvent.click(within(banner).getByLabelText('show the whole fleet'));

    expect(useShellStore.getState().scopeGid).toBeNull();
    expect(listed()).toHaveLength(4);
    // Leaving the scope is not a focus change either.
    expect(useShellStore.getState().activeSid).toBe('s1');
  });
});

describe('F30 acceptance 5: the scope does not survive a reload', () => {
  it('leaves no trace in storage and comes back global', () => {
    renderFleet();
    fireEvent.click(screen.getByLabelText('group release'));
    expect(useShellStore.getState().scopeGid).toBe('g1');

    // The scope hides sessions, and what it hides leaves no trace (C6); since 4.0.0 no group
    // state is written by the viewer at all.
    expect(Object.keys(localStorage)).toEqual([]);

    cleanup();
    renderFleet();
    expect(useShellStore.getState().scopeGid).toBeNull();
    expect(listed()).toHaveLength(4);
  });
});

describe('F30 acceptance 6: a group that goes away gives the fleet back', () => {
  it('unscopes when the scoped group is removed', () => {
    const { setGroups } = renderFleet();
    fireEvent.click(screen.getByLabelText('group release'));
    expect(useShellStore.getState().scopeGid).toBe('g1');

    act(() => setGroups([SPIKE]));

    expect(useShellStore.getState().scopeGid).toBeNull();
    expect(screen.queryByTestId('fleet-scope')).toBeNull();
    expect(listed()).toHaveLength(4);
  });

  it('unscopes when the last session leaves the scoped group', () => {
    const { setSessions } = renderFleet([
      makeSession({ sid: 's3', name: 'docs', createdAt: 1 }),
      makeSession({ sid: 's1', name: 'api', createdAt: 2, gid: 'g1' }),
    ]);
    fireEvent.click(screen.getByLabelText('group release'));
    expect(listed()).toEqual(['fleet-row-s1']);

    // Moved by the daemon (another viewer, say), not by this operator's menu.
    act(() =>
      setSessions([
        makeSession({ sid: 's3', name: 'docs', createdAt: 1 }),
        makeSession({ sid: 's1', name: 'api', createdAt: 2 }),
      ]),
    );

    expect(useShellStore.getState().scopeGid).toBeNull();
    expect(listed()).toHaveLength(2);
  });
});

describe('F30: the scope follows the operator, whatever the gesture', () => {
  it('comes back to the group with leader n and p inside it', () => {
    renderFleet();
    fireEvent.click(screen.getByLabelText('group release'));
    fireEvent.click(within(screen.getByTestId('fleet-scope')).getByLabelText('show the whole fleet'));
    expect(scope()).toBeNull();

    leader('n');
    expect(scope()).toBe('release');
    expect(listed().sort()).toEqual(['fleet-row-s1', 'fleet-row-s2']);
  });

  it('goes global with leader n and p across loose tabs', () => {
    renderFleet([...fleet(), makeSession({ sid: 's5', name: 'notes', createdAt: 5 })]);
    fireEvent.click(screen.getByRole('tab', { name: /docs/ }));
    act(() => useShellStore.getState().setScope('g1'));

    leader('n');
    expect(useShellStore.getState().activeSid).toBe('s5');
    expect(scope()).toBeNull();
  });

  // Losing a session picks a fallback for the operator; that is not a gesture, and a fleet that
  // narrowed on its own would read as sessions gone missing.
  it('stays put when focus falls back on its own', () => {
    const view = renderFleet();
    leader('1');
    expect(scope()).toBe('release');
    expect(useShellStore.getState().activeSid).toBe('s1');

    // `api` was the active session; the fallback lands on the loose `docs`, and `web` keeps the
    // group alive so nothing else could clear the scope.
    act(() => view.setSessions(fleet().filter((s) => s.sid !== 's1')));
    expect(useShellStore.getState().activeSid).toBe('s3');
    expect(scope()).toBe('release');
  });

  it('moves with the active session when it changes group, once the daemon confirms it', () => {
    const { setSessions } = renderFleet();
    fireEvent.click(screen.getByLabelText('group release'));
    fireEvent.click(screen.getByTestId('fleet-row-s2'));
    expect(scope()).toBe('release');

    fireEvent.contextMenu(screen.getByTestId('fleet-row-s2'), { clientX: 30, clientY: 60 });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move web to spike' }));
    // Not optimistic: the daemon has not moved it yet.
    expect(scope()).toBe('release');

    act(() => setSessions(fleet().map((s) => (s.sid === 's2' ? { ...s, gid: 'g2' } : s))));

    expect(scope()).toBe('spike');
    expect(useShellStore.getState().activeSid).toBe('s2');
    expect(screen.getByTestId('group-tab-g2').querySelector('.group-session')?.textContent).toBe('web');
  });
});
