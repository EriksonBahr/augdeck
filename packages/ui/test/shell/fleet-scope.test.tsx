import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@augdeck/shared';
import { makeGroup, makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { useGroupCollapse } from '../../src/shell/groupCollapse';
import { useShellStore } from '../../src/shell/shellStore';
import { leader, renderShell } from './harness';

const RELEASE = makeGroup({ gid: 'g1', name: 'release', createdAt: 1 });
const SPIKE = makeGroup({ gid: 'g2', name: 'spike', createdAt: 2 });

beforeEach(() => {
  localStorage.clear();
  useGroupCollapse.getState().reload();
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

  it('scopes without touching the focus or telling the daemon anything', () => {
    const { sentOf } = renderFleet();
    const focusBefore = sentOf('session.focus').length;

    fireEvent.click(screen.getByLabelText('group release'));

    expect(useShellStore.getState().activeSid).toBe('s3');
    expect(sentOf('session.focus')).toHaveLength(focusBefore);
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
});

describe('F30 acceptances 2 and 3: a session tab scopes to its own group', () => {
  it('gives the fleet back when the selected tab is loose', () => {
    renderFleet();
    fireEvent.click(screen.getByLabelText('group release'));
    expect(listed()).toHaveLength(2);

    fireEvent.click(screen.getByRole('tab', { name: /docs/ }));

    expect(useShellStore.getState().scopeGid).toBeNull();
    expect(listed()).toHaveLength(4);
    expect(screen.queryByTestId('fleet-scope')).toBeNull();
  });

  it('scopes on the group of a session tab picked inside one', () => {
    renderFleet();
    fireEvent.click(screen.getByLabelText('group release'));
    fireEvent.click(screen.getByRole('tab', { name: /web/ }));

    expect(useShellStore.getState().activeSid).toBe('s2');
    expect(useShellStore.getState().scopeGid).toBe('g1');
    expect(listed().sort()).toEqual(['fleet-row-s1', 'fleet-row-s2']);
  });

  it('follows leader+1..9 the same way a click does', () => {
    renderFleet();
    // Both groups closed: 1 = release, 2 = spike, 3 = docs.
    leader('3');
    expect(useShellStore.getState().scopeGid).toBeNull();
    leader('1');
    expect(useShellStore.getState().scopeGid).toBe('g1');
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
    expect(useShellStore.getState().activeSid).toBe('s3');
  });
});

describe('F30 acceptance 5: the scope does not survive a reload', () => {
  it('leaves no trace in storage and comes back global', () => {
    renderFleet();
    fireEvent.click(screen.getByLabelText('group release'));
    expect(useShellStore.getState().scopeGid).toBe('g1');

    // Collapse persists because a closed group is still on screen; the scope hides sessions, and
    // what it hides leaves no trace -- so it is the only viewer key written (C6 2.2.0).
    expect(Object.keys(localStorage)).toEqual(['augdeck.tabgroups.expanded']);
    expect(JSON.parse(localStorage.getItem('augdeck.tabgroups.expanded') as string)).toEqual(['g1']);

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
  const scope = (): string | null =>
    screen.queryByTestId('fleet-scope')?.querySelector('.fleet-scope-name')?.textContent ?? null;

  it('moves with leader n and p, so the fleet never shows a group the terminal left', () => {
    renderFleet();
    expect(scope()).toBeNull();

    // `docs` is loose and active on mount; the next tab is `api`, inside release.
    leader('n');
    expect(scope()).toBe('release');
    expect(listed().sort()).toEqual(['fleet-row-s1', 'fleet-row-s2']);

    leader('p');
    expect(scope()).toBeNull();
    expect(listed()).toHaveLength(4);
  });

  // Losing a session picks a fallback for the operator; that is not a gesture, and a fleet that
  // narrowed on its own would read as sessions gone missing.
  it('stays put when focus falls back on its own', () => {
    const view = renderFleet();
    leader('n');
    expect(scope()).toBe('release');

    // `api` was the active tab; the fallback lands on the loose `docs`, and `web` keeps the
    // group alive so nothing else could clear the scope.
    act(() => view.setSessions(fleet().filter((s) => s.sid !== 's1')));
    expect(useShellStore.getState().activeSid).not.toBe('s1');
    expect(scope()).toBe('release');
  });
});
