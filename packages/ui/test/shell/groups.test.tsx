import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeGroup, makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { useGroupCollapse } from '../../src/shell/groupCollapse';
import { useShellStore } from '../../src/shell/shellStore';
import { leader, renderShell } from './harness';

const RELEASE = makeGroup({ gid: 'g1', name: 'release', createdAt: 1 });

beforeEach(() => {
  localStorage.clear();
  useGroupCollapse.getState().reload();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The loose session is the oldest, so the focus lands outside the group on mount. */
function grouped() {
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

describe('F29: the tab strip with groups', () => {
  it('renders a group collapsed by default, with its derived statistics', () => {
    renderShell(
      [
        makeSession({ sid: 's3', name: 'docs', createdAt: 1 }),
        makeSession({ sid: 's1', name: 'api', createdAt: 2, gid: 'g1', state: 'needs_you' }),
        makeSession({ sid: 's2', name: 'web', createdAt: 3, gid: 'g1', state: 'working' }),
      ],
      [RELEASE],
    );

    const group = screen.getByTestId('group-tab-g1');
    expect(group.dataset['expanded']).toBe('false');
    expect(within(group).getByLabelText('2 sessions')).toBeTruthy();
    expect(within(group).getByLabelText('1 need you')).toBeTruthy();
    expect(within(group).getByLabelText('working')).toBeTruthy();
    // Collapsed: only the loose session has a tab of its own.
    expect(screen.queryByTestId('tab-s1')).toBeNull();
    expect(screen.queryByTestId('tab-s2')).toBeNull();
    expect(screen.getByTestId('tab-s3')).toBeTruthy();
  });

  it('hides the needs_you count when nobody needs anything', () => {
    renderShell(grouped(), [RELEASE]);
    const group = screen.getByTestId('group-tab-g1');
    expect(within(group).queryByLabelText(/need you/)).toBeNull();
    expect(within(group).queryByLabelText('unread')).toBeNull();
  });

  it('expands in place on click and remembers it in localStorage', () => {
    const view = renderShell(grouped(), [RELEASE]);
    fireEvent.click(screen.getByLabelText('group release'));

    expect(screen.getByTestId('group-tab-g1').dataset['expanded']).toBe('true');
    expect(screen.getByTestId('tab-s1')).toBeTruthy();
    expect(screen.getByTestId('tab-s2').dataset['inGroup']).toBe('true');
    expect(JSON.parse(localStorage.getItem('augdeck.tabgroups.expanded') as string)).toEqual(['g1']);

    view.unmount();
    renderShell(grouped(), [RELEASE]);
    expect(screen.getByTestId('group-tab-g1').dataset['expanded']).toBe('true');
  });

  it('never makes the group the focus and never remounts the active terminal', () => {
    renderShell(grouped(), [RELEASE]);
    expect(useShellStore.getState().activeSid).toBe('s3');
    const host = screen.getByTestId('terminal-host');

    fireEvent.click(screen.getByLabelText('group release'));
    expect(useShellStore.getState().activeSid).toBe('s3');
    expect(screen.getByTestId('terminal-host')).toBe(host);

    fireEvent.click(screen.getByLabelText('group release'));
    expect(useShellStore.getState().activeSid).toBe('s3');
    expect(screen.getByTestId('terminal-host')).toBe(host);
  });

  it('keeps the active session visible when its group is closed', () => {
    renderShell(grouped(), [RELEASE]);
    fireEvent.click(screen.getByLabelText('group release'));
    fireEvent.click(screen.getByRole('tab', { name: /web/ }));
    expect(useShellStore.getState().activeSid).toBe('s2');

    fireEvent.click(screen.getByLabelText('group release'));
    expect(screen.getByTestId('group-tab-g1').dataset['expanded']).toBe('false');
    expect(screen.getByTestId('tab-s2')).toBeTruthy();
    expect(screen.queryByTestId('tab-s1')).toBeNull();
  });

  it('pins the first session when the fallback focus lands inside a closed group', () => {
    renderShell(
      [
        makeSession({ sid: 's1', name: 'api', createdAt: 1, gid: 'g1' }),
        makeSession({ sid: 's2', name: 'web', createdAt: 2, gid: 'g1' }),
      ],
      [RELEASE],
    );
    expect(useShellStore.getState().activeSid).toBe('s1');
    expect(screen.getByTestId('group-tab-g1').dataset['expanded']).toBe('false');
    expect(screen.getByTestId('tab-s1')).toBeTruthy();
    expect(screen.queryByTestId('tab-s2')).toBeNull();
  });
});

describe('F29 acceptance 5: leader+1..9 reaches exactly what is visible', () => {
  it('numbers the group as one slot and does not skip the session after it', () => {
    renderShell(grouped(), [RELEASE]);
    expect(useShellStore.getState().activeSid).toBe('s3');
    // Closed, the group takes slot 1 and the session right after it takes 2.
    expect(screen.getByRole('tab', { name: /docs/ }).textContent).toContain('2');

    // A group tab is not a focus target: its number opens it.
    leader('1');
    expect(screen.getByTestId('group-tab-g1').dataset['expanded']).toBe('true');
    expect(useShellStore.getState().activeSid).toBe('s3');

    // Open, the members take 2 and 3 and the loose session slides to 4.
    expect(screen.getByRole('tab', { name: /docs/ }).textContent).toContain('4');
    leader('3');
    expect(useShellStore.getState().activeSid).toBe('s2');
    leader('4');
    expect(useShellStore.getState().activeSid).toBe('s3');
  });
});

describe('F29 acceptance 6: drag in and drag back out', () => {
  it('drops a loose tab on a group and sends session.group with its gid', () => {
    const { sentOf } = renderShell(grouped(), [RELEASE]);
    dragTab(screen.getByTestId('tab-s3'), screen.getByTestId('group-tab-g1'));
    expect(sentOf('session.group')).toEqual([{ sid: 's3', gid: 'g1' }]);
  });

  it('drops a member on the loose area and sends gid null', () => {
    const { sentOf } = renderShell(grouped(), [RELEASE]);
    fireEvent.click(screen.getByLabelText('group release'));
    dragTab(screen.getByTestId('tab-s1'), screen.getByTestId('tabstrip'));
    expect(sentOf('session.group')).toEqual([{ sid: 's1', gid: null }]);
  });

  it('stays quiet when a session that is already loose lands on the loose area', () => {
    const { sentOf } = renderShell(grouped(), [RELEASE]);
    dragTab(screen.getByTestId('tab-s3'), screen.getByTestId('tabstrip'));
    expect(sentOf('session.group')).toEqual([]);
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
  it('keeps the empty group after its last member is dragged out', () => {
    const { sentOf, setSessions } = renderShell(
      [makeSession({ sid: 's1', name: 'api', createdAt: 1, gid: 'g1' })],
      [RELEASE],
    );
    fireEvent.click(screen.getByLabelText('group release'));
    dragTab(screen.getByTestId('tab-s1'), screen.getByTestId('tabstrip'));
    expect(sentOf('session.group')).toEqual([{ sid: 's1', gid: null }]);

    act(() => setSessions([makeSession({ sid: 's1', name: 'api', createdAt: 1 })]));
    const group = screen.getByTestId('group-tab-g1');
    expect(within(group).getByLabelText('0 sessions')).toBeTruthy();
    expect(screen.getByTestId('tab-s1').dataset['inGroup']).toBe('false');
  });
});
