import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@augdeck/shared';
import { makeGroup, makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { useShellStore } from '../../src/shell/shellStore';
import { leader, renderShell } from './harness';

const RELEASE = makeGroup({ gid: 'g1', name: 'release', createdAt: 1 });
const SPIKE = makeGroup({ gid: 'g2', name: 'spike', createdAt: 2 });

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The loose session is the oldest, so the focus lands outside the group on mount. */
function grouped(): Session[] {
  return [
    makeSession({ sid: 's3', name: 'docs', createdAt: 1 }),
    makeSession({ sid: 's1', name: 'api', createdAt: 2, gid: 'g1' }),
    makeSession({ sid: 's2', name: 'web', createdAt: 3, gid: 'g1' }),
  ];
}

/** jsdom ships no DataTransfer; this is the part of it the strip actually uses. */
function dataTransfer(): DataTransfer {
  const store = new Map<string, string>();
  return {
    dropEffect: 'none',
    effectAllowed: 'all',
    setData: (type: string, value: string) => {
      store.set(type, value);
    },
    getData: (type: string) => store.get(type) ?? '',
  } as unknown as DataTransfer;
}

function dragTab(from: HTMLElement, to: HTMLElement): void {
  const transfer = dataTransfer();
  fireEvent.dragStart(from, { dataTransfer: transfer });
  fireEvent.dragOver(to, { dataTransfer: transfer });
  fireEvent.drop(to, { dataTransfer: transfer });
}

const active = (): string | null => useShellStore.getState().activeSid;
const groupTab = (gid = 'g1'): HTMLElement => screen.getByTestId(`group-tab-${gid}`);
const named = (gid = 'g1'): string | null =>
  groupTab(gid).querySelector('.group-session')?.textContent ?? null;

describe('F36: a grouped session lives only in the fleet', () => {
  it('renders the group with its derived statistics and no tab per member', () => {
    renderShell(
      [
        makeSession({ sid: 's3', name: 'docs', createdAt: 1 }),
        makeSession({ sid: 's1', name: 'api', createdAt: 2, gid: 'g1', state: 'needs_you' }),
        makeSession({ sid: 's2', name: 'web', createdAt: 3, gid: 'g1', state: 'working' }),
      ],
      [RELEASE],
    );

    const group = groupTab();
    expect(within(group).getByLabelText('2 sessions')).toBeTruthy();
    expect(within(group).getByLabelText('1 need you')).toBeTruthy();
    expect(within(group).getByLabelText('working')).toBeTruthy();
    expect(group.querySelector('[aria-expanded]')).toBeNull();
    expect(screen.queryByTestId('tab-s1')).toBeNull();
    expect(screen.queryByTestId('tab-s2')).toBeNull();
    expect(screen.getByTestId('tab-s3')).toBeTruthy();
  });

  it('hides the needs_you count when nobody needs anything', () => {
    renderShell(grouped(), [RELEASE]);
    expect(within(groupTab()).queryByLabelText(/need you/)).toBeNull();
    expect(within(groupTab()).queryByLabelText('unread')).toBeNull();
  });

  it('ignores the collapse state a viewer stored before C6 4.0.0', () => {
    localStorage.setItem('augdeck.tabgroups.expanded', JSON.stringify(['g1']));
    renderShell(grouped(), [RELEASE]);

    expect(screen.queryByTestId('tab-s1')).toBeNull();
    expect(screen.queryByTestId('tab-s2')).toBeNull();
    fireEvent.click(screen.getByLabelText('group release'));
    expect(screen.queryByTestId('tab-s1')).toBeNull();
    expect(localStorage.getItem('augdeck.tabgroups.expanded')).toBe('["g1"]');
    expect(Object.keys(localStorage)).toEqual(['augdeck.tabgroups.expanded']);
  });

  it('makes the group tab the active one, naming the session on the terminal', () => {
    renderShell(grouped(), [RELEASE]);
    expect(groupTab().dataset['active']).toBe('false');
    expect(named()).toBeNull();

    fireEvent.click(screen.getByLabelText('group release'));

    expect(groupTab().dataset['active']).toBe('true');
    expect(screen.getByRole('tab', { name: 'group release' }).getAttribute('aria-selected')).toBe('true');
    expect(groupTab().textContent).toContain('release›api');
    expect(named()).toBe('api');
    expect(screen.getByTestId('tab-s3').dataset['active']).toBe('false');
  });

  it('names the group of a session focused at boot, without scoping the fleet', () => {
    renderShell(
      [
        makeSession({ sid: 's1', name: 'api', createdAt: 1, gid: 'g1' }),
        makeSession({ sid: 's2', name: 'web', createdAt: 2, gid: 'g1' }),
      ],
      [RELEASE],
    );
    expect(active()).toBe('s1');
    expect(named()).toBe('api');
    expect(screen.queryByTestId('tab-s1')).toBeNull();
    expect(useShellStore.getState().scopeGid).toBeNull();
  });
});

describe('F36: selecting a group tab', () => {
  it('activates its first session when none was used, scopes, and keeps the terminal mounted', () => {
    const { sentOf } = renderShell(grouped(), [RELEASE]);
    expect(active()).toBe('s3');
    const host = screen.getByTestId('terminal-host');

    fireEvent.click(screen.getByLabelText('group release'));

    expect(active()).toBe('s1');
    expect(useShellStore.getState().scopeGid).toBe('g1');
    expect(sentOf('session.focus').at(-1)).toEqual({ sid: 's1' });
    expect(screen.getByTestId('terminal-host')).toBe(host);
    expect(screen.getByTestId('terminal-host').dataset['sid']).toBe('s1');
  });

  it('goes back to the session of the group that was used last', () => {
    renderShell(grouped(), [RELEASE]);
    fireEvent.click(screen.getByLabelText('group release'));
    leader('n');
    expect(active()).toBe('s2');

    fireEvent.click(screen.getByRole('tab', { name: /docs/ }));
    expect(active()).toBe('s3');
    expect(named()).toBeNull();

    fireEvent.click(screen.getByLabelText('group release'));
    expect(active()).toBe('s2');
    expect(named()).toBe('web');
  });

  it('only scopes when the group is empty', () => {
    const { sentOf } = renderShell(grouped(), [RELEASE, SPIKE]);
    const focusBefore = sentOf('session.focus').length;

    fireEvent.click(screen.getByLabelText('group spike'));

    expect(active()).toBe('s3');
    expect(sentOf('session.focus')).toHaveLength(focusBefore);
    expect(useShellStore.getState().scopeGid).toBe('g2');
    expect(groupTab('g2').dataset['active']).toBe('false');
  });

  it('expands a collapsed fleet, a grouped session having no other place', () => {
    renderShell(grouped(), [RELEASE]);
    expect(useShellStore.getState().ui.sidebar).toBe(false);

    fireEvent.click(screen.getByLabelText('group release'));

    expect(useShellStore.getState().ui.sidebar).toBe(true);
    expect(screen.getByTestId('fleet')).toBeTruthy();
  });

  it('expands nothing in zen mode, and the key still reaches the session', () => {
    renderShell(grouped(), [RELEASE]);
    leader('z');
    expect(useShellStore.getState().ui.zen).toBe(true);

    leader('1');

    expect(active()).toBe('s1');
    expect(useShellStore.getState().ui).toEqual({ sidebar: false, context: false, zen: true });
  });
});

describe('F36: leader 1..9 counts the tabs on the strip', () => {
  it('gives each group one number and each loose session one', () => {
    renderShell(
      [
        makeSession({ sid: 's3', name: 'docs', createdAt: 1 }),
        makeSession({ sid: 's1', name: 'api', createdAt: 2, gid: 'g1' }),
        makeSession({ sid: 's2', name: 'web', createdAt: 3, gid: 'g1' }),
        makeSession({ sid: 's4', name: 'ops', createdAt: 4 }),
        makeSession({ sid: 's5', name: 'proto', createdAt: 5, gid: 'g2' }),
      ],
      [RELEASE, SPIKE],
    );
    // release = 1, spike = 2, docs = 3, ops = 4.
    expect(screen.getByRole('tab', { name: /docs/ }).textContent).toContain('3');
    expect(screen.getByRole('tab', { name: /ops/ }).textContent).toContain('4');

    leader('4');
    expect(active()).toBe('s4');
    leader('2');
    expect(active()).toBe('s5');
    expect(named('g2')).toBe('proto');
    leader('1');
    expect(active()).toBe('s1');
    leader('3');
    expect(active()).toBe('s3');
    leader('5');
    expect(active()).toBe('s3');
  });
});

describe('F36: leader n and p', () => {
  it('step across the loose tabs only while the active session is loose', () => {
    renderShell(
      [
        makeSession({ sid: 'a', name: 'alpha', createdAt: 1 }),
        makeSession({ sid: 's1', name: 'api', createdAt: 2, gid: 'g1' }),
        makeSession({ sid: 'b', name: 'beta', createdAt: 3 }),
      ],
      [RELEASE],
    );
    expect(active()).toBe('a');
    leader('n');
    expect(active()).toBe('b');
    leader('n');
    expect(active()).toBe('a');
    leader('p');
    expect(active()).toBe('b');
    expect(useShellStore.getState().scopeGid).toBeNull();
  });

  it('step inside the active group in the fleet order, wrapping inside the group', () => {
    renderShell(
      [
        makeSession({ sid: 's3', name: 'docs', createdAt: 1 }),
        makeSession({ sid: 's1', name: 'api', createdAt: 2, gid: 'g1' }),
        makeSession({ sid: 's2', name: 'web', createdAt: 3, gid: 'g1', state: 'working' }),
        makeSession({ sid: 's4', name: 'ops', createdAt: 4, gid: 'g1', state: 'needs_you' }),
      ],
      [RELEASE],
    );
    leader('1');
    expect(active()).toBe('s1');
    act(() => useShellStore.getState().toggleGroup('sidebar'));
    const listed = [...screen.getByTestId('fleet').querySelectorAll('.fleet-row')].map((row) =>
      row.getAttribute('data-testid'),
    );
    // needs_you, then working, then idle: not the order they were created in.
    expect(listed).toEqual(['fleet-row-s4', 'fleet-row-s2', 'fleet-row-s1']);

    leader('n');
    expect(active()).toBe('s4');
    leader('n');
    expect(active()).toBe('s2');
    leader('n');
    expect(active()).toBe('s1');
    leader('n');
    expect(active()).toBe('s4');
    leader('p');
    expect(active()).toBe('s1');
    leader('p');
    expect(active()).toBe('s2');
    expect(useShellStore.getState().scopeGid).toBe('g1');
  });
});

describe('F36: drag & drop', () => {
  it('drops a loose tab on a group and sends session.group with its gid', () => {
    const { sentOf } = renderShell(grouped(), [RELEASE]);
    dragTab(screen.getByTestId('tab-s3'), groupTab());
    expect(sentOf('session.group')).toEqual([{ sid: 's3', gid: 'g1' }]);
  });

  it('has no loose area to drop on: the way out of a group is the session menu', () => {
    const { sentOf } = renderShell(grouped(), [RELEASE]);
    dragTab(screen.getByTestId('tab-s3'), screen.getByTestId('tabstrip'));
    expect(sentOf('session.group')).toEqual([]);
  });

  it('takes the fleet scope along when the active session moves, once the daemon says so', () => {
    const { setSessions } = renderShell(grouped(), [RELEASE]);
    expect(active()).toBe('s3');
    dragTab(screen.getByTestId('tab-s3'), groupTab());
    expect(useShellStore.getState().scopeGid).toBeNull();

    act(() =>
      setSessions(grouped().map((s) => (s.sid === 's3' ? { ...s, gid: 'g1' } : s))),
    );

    expect(useShellStore.getState().scopeGid).toBe('g1');
    expect(screen.queryByTestId('tab-s3')).toBeNull();
    expect(named()).toBe('docs');
  });
});

describe('F29 acceptance 1: the group combobox in the new session modal', () => {
  function openModal() {
    const view = renderShell([makeSession({ sid: 's1', createdAt: 1 })], [RELEASE]);
    fireEvent.click(screen.getByLabelText('new session'));
    fireEvent.change(screen.getByLabelText('cwd'), { target: { value: '/tmp/work' } });
    return view;
  }

  function submit(): void {
    fireEvent.submit(screen.getByLabelText('cwd').closest('form') as HTMLFormElement);
  }

  it('sends gid when the operator picks an existing group', () => {
    const { sentOf } = openModal();
    const field = screen.getByLabelText('group');
    fireEvent.focus(field);
    fireEvent.click(within(screen.getByRole('listbox', { name: 'groups' })).getByText('release'));
    expect((field as HTMLInputElement).value).toBe('release');

    submit();
    expect(sentOf('session.create')).toEqual([{ cwd: '/tmp/work', gid: 'g1' }]);
  });

  it('sends groupName when the operator types a new one, and nothing when it is empty', () => {
    const { sentOf } = openModal();
    fireEvent.change(screen.getByLabelText('group'), { target: { value: '  spike  ' } });
    submit();
    expect(sentOf('session.create')).toEqual([{ cwd: '/tmp/work', groupName: 'spike' }]);

    fireEvent.change(screen.getByLabelText('group'), { target: { value: '' } });
    submit();
    expect(sentOf('session.create')[1]).toEqual({ cwd: '/tmp/work' });
  });

  it('resolves a typed name that already exists to its gid, whatever the case', () => {
    const { sentOf } = openModal();
    fireEvent.change(screen.getByLabelText('group'), { target: { value: 'RELEASE' } });
    submit();
    expect(sentOf('session.create')).toEqual([{ cwd: '/tmp/work', gid: 'g1' }]);
  });

  it('walks the list with the arrow keys like the cwd field does', () => {
    openModal();
    const field = screen.getByLabelText('group');
    fireEvent.focus(field);
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(field.getAttribute('aria-activedescendant')).toBe('group-suggestions-0');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect((field as HTMLInputElement).value).toBe('release');
    expect(screen.queryByRole('listbox', { name: 'groups' })).toBeNull();
  });
});

describe('F29 acceptance 2: a group with no sessions still has a tab', () => {
  it('keeps the empty group after its last member leaves, the session now loose', async () => {
    const { sentOf, setSessions } = renderShell(
      [makeSession({ sid: 's1', name: 'api', createdAt: 1, gid: 'g1' })],
      [RELEASE],
    );
    leader('k');
    const palette = within(screen.getByTestId('palette'));
    await waitFor(() => expect(palette.getByText('Remove session from its group')).toBeTruthy());
    fireEvent.click(palette.getByText('Remove session from its group'));
    expect(sentOf('session.group')).toEqual([{ sid: 's1', gid: null }]);

    act(() => setSessions([makeSession({ sid: 's1', name: 'api', createdAt: 1 })]));
    expect(within(groupTab()).getByLabelText('0 sessions')).toBeTruthy();
    expect(screen.getByTestId('tab-s1').dataset['active']).toBe('true');
    expect(named()).toBeNull();
  });
});
