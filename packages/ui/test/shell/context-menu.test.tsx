import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@augdeck/shared';
import { makeGroup, makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { useShellStore } from '../../src/shell/shellStore';
import { leader, renderShell } from './harness';

const RELEASE = makeGroup({ gid: 'g1', name: 'release', createdAt: 1 });
const EMPTY = makeGroup({ gid: 'g2', name: 'spike', createdAt: 2 });

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function fleet(): Session[] {
  return [
    makeSession({ sid: 's3', name: 'docs', createdAt: 1 }),
    makeSession({ sid: 's1', name: 'api', createdAt: 2, gid: 'g1' }),
    makeSession({ sid: 's2', name: 'web', createdAt: 3, gid: 'g1' }),
  ];
}

function items(): string[] {
  return within(screen.getByTestId('context-menu'))
    .getAllByRole('menuitem')
    .map((item) => item.textContent ?? '');
}

function openGroupMenu(gid = 'g1'): void {
  fireEvent.contextMenu(screen.getByTestId(`group-tab-${gid}`), { clientX: 120, clientY: 30 });
}

/** Reaches an action the way a keyboard operator does, with no right click involved. */
async function fromPalette(title: string): Promise<void> {
  leader('k');
  const palette = within(screen.getByTestId('palette'));
  await waitFor(() => expect(palette.getByText(title)).toBeTruthy());
  fireEvent.click(palette.getByText(title));
}

describe('F30 acceptance 7: right click on a group tab', () => {
  it('opens the menu with rename, new session here and remove', () => {
    renderShell(fleet(), [RELEASE]);
    expect(screen.queryByTestId('context-menu')).toBeNull();

    openGroupMenu();

    expect(items()).toEqual([
      'Rename group release',
      'New session in release',
      'Remove group release',
    ]);
    expect(screen.getByTestId('context-menu').getAttribute('role')).toBe('menu');
  });

  it('suppresses the native menu, which is what makes it visible at all', () => {
    renderShell(fleet(), [RELEASE]);
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => {
      screen.getByTestId('group-tab-g1').dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it('renames the group in place and sends group.rename', () => {
    const { sentOf } = renderShell(fleet(), [RELEASE]);
    openGroupMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename group release' }));

    const input = screen.getByLabelText('rename release');
    fireEvent.change(input, { target: { value: '  hotfix  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(sentOf('group.rename')).toEqual([{ gid: 'g1', name: 'hotfix' }]);
  });

  it('opens the session modal with the group already filled in', () => {
    const { sentOf } = renderShell(fleet(), [RELEASE]);
    openGroupMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'New session in release' }));

    expect((screen.getByLabelText('group') as HTMLInputElement).value).toBe('release');
    fireEvent.change(screen.getByLabelText('cwd'), { target: { value: '/tmp/work' } });
    fireEvent.submit(screen.getByLabelText('cwd').closest('form') as HTMLFormElement);
    // Resolved to the gid, not re-created by name.
    expect(sentOf('session.create')).toEqual([{ cwd: '/tmp/work', gid: 'g1' }]);
  });
});

describe('F30 acceptance 8: right click on the strip makes a group', () => {
  it('offers new group and creates an empty one that gets a tab with 0', () => {
    const { sentOf, setGroups } = renderShell(
      [makeSession({ sid: 's3', name: 'docs', createdAt: 1 })],
      [],
    );
    fireEvent.contextMenu(screen.getByTestId('tabstrip'), { clientX: 400, clientY: 10 });
    expect(items()).toEqual(['New group']);

    fireEvent.click(screen.getByRole('menuitem', { name: 'New group' }));
    fireEvent.change(screen.getByLabelText('group'), { target: { value: '  release  ' } });
    fireEvent.submit(screen.getByLabelText('group').closest('form') as HTMLFormElement);

    expect(sentOf('group.create')).toEqual([{ name: 'release' }]);
    expect(screen.queryByTestId('new-group-modal')).toBeNull();

    // The tab appears when the daemon says so, never optimistically.
    expect(screen.queryByTestId('group-tab-g1')).toBeNull();
    act(() => setGroups([RELEASE]));
    const tab = screen.getByTestId('group-tab-g1');
    expect(within(tab).getByLabelText('0 sessions')).toBeTruthy();
  });
});

describe('F30 acceptances 9 and 10: removing a group', () => {
  it('asks first when it has members, and frees them without killing anything', () => {
    const { sentOf } = renderShell(fleet(), [RELEASE]);
    openGroupMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove group release' }));

    const dialog = screen.getByTestId('confirm-remove-group');
    expect(dialog.textContent).toContain('2 sessions go loose');
    expect(sentOf('group.remove')).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('button', { name: 'remove' }));
    expect(sentOf('group.remove')).toEqual([{ gid: 'g1' }]);
    // C4 rule 3: the folder goes, the processes stay.
    expect(sentOf('session.close')).toHaveLength(0);
    expect(screen.queryByTestId('confirm-remove-group')).toBeNull();
  });

  it('counts one member in the singular and can be cancelled', () => {
    const { sentOf } = renderShell(
      [makeSession({ sid: 's1', name: 'api', createdAt: 1, gid: 'g1' })],
      [RELEASE],
    );
    openGroupMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove group release' }));
    expect(screen.getByTestId('confirm-remove-group').textContent).toContain('1 session goes loose');

    fireEvent.click(
      within(screen.getByTestId('confirm-remove-group')).getByRole('button', { name: 'cancel' }),
    );
    expect(sentOf('group.remove')).toHaveLength(0);
  });

  it('removes an empty group with no ceremony', () => {
    const { sentOf } = renderShell(fleet(), [RELEASE, EMPTY]);
    openGroupMenu('g2');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove group spike' }));

    expect(screen.queryByTestId('confirm-remove-group')).toBeNull();
    expect(sentOf('group.remove')).toEqual([{ gid: 'g2' }]);
  });
});

describe('F30 acceptance 11: the menu behaves like a menu', () => {
  it('focuses the first item and hands the focus back on close', () => {
    renderShell(fleet(), [RELEASE]);
    openGroupMenu();
    expect(document.activeElement?.textContent).toBe('Rename group release');

    fireEvent.keyDown(screen.getByTestId('context-menu'), { key: 'Escape' });

    expect(screen.queryByTestId('context-menu')).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText('group release'));
  });

  it('walks the items with the arrows, wrapping at both ends', () => {
    renderShell(fleet(), [RELEASE]);
    openGroupMenu();
    const menu = screen.getByTestId('context-menu');

    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('New session in release');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('Rename group release');
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement?.textContent).toBe('Remove group release');
  });

  it('acts on the focused item and closes doing it', () => {
    const { sentOf } = renderShell(fleet(), [RELEASE, EMPTY]);
    openGroupMenu('g2');
    const menu = screen.getByTestId('context-menu');
    fireEvent.keyDown(menu, { key: 'ArrowUp' });

    // Every item is a <button>, so enter and space are the platform's own activation.
    expect(document.activeElement?.tagName).toBe('BUTTON');
    fireEvent.click(document.activeElement as HTMLElement);

    expect(sentOf('group.remove')).toEqual([{ gid: 'g2' }]);
    expect(screen.queryByTestId('context-menu')).toBeNull();
  });

  it('closes on a click outside and stays open on a click inside', () => {
    renderShell(fleet(), [RELEASE]);
    openGroupMenu();
    fireEvent.mouseDown(screen.getByTestId('context-menu'));
    expect(screen.getByTestId('context-menu')).toBeTruthy();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('context-menu')).toBeNull();
  });

  it('renders outside the strip, which scrolls and would clip it', () => {
    // Vitest does not load CSS imports; the positioning comes from this sheet.
    const sheet = document.createElement('style');
    sheet.textContent = readFileSync(join(import.meta.dirname, '../../src/shell/shell.css'), 'utf8');
    document.head.appendChild(sheet);
    try {
      renderShell(fleet(), [RELEASE]);
      openGroupMenu();
      const menu = screen.getByTestId('context-menu');

      expect(screen.getByTestId('tabstrip').contains(menu)).toBe(false);
      expect(menu.parentElement).toBe(document.body);
      expect(menu.style.position || getComputedStyle(menu).position).not.toBe('static');
    } finally {
      sheet.remove();
    }
  });

  it('replaces the open menu instead of stacking a second one', () => {
    renderShell(fleet(), [RELEASE, EMPTY]);
    openGroupMenu('g1');
    openGroupMenu('g2');

    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(items()).toContain('Remove group spike');
    expect(document.activeElement?.textContent).toBe('Rename group spike');
  });
});

describe('F30 acceptance 12: every menu action is in the palette', () => {
  it('creates a group without a right click', async () => {
    const { sentOf } = renderShell(fleet(), []);
    await fromPalette('New group');

    fireEvent.change(screen.getByLabelText('group'), { target: { value: 'release' } });
    fireEvent.submit(screen.getByLabelText('group').closest('form') as HTMLFormElement);
    expect(sentOf('group.create')).toEqual([{ name: 'release' }]);
  });

  it('renames a group without a right click', async () => {
    const { sentOf } = renderShell(fleet(), [RELEASE]);
    await fromPalette('Rename group release');

    const input = screen.getByLabelText('rename release');
    fireEvent.change(input, { target: { value: 'hotfix' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(sentOf('group.rename')).toEqual([{ gid: 'g1', name: 'hotfix' }]);
  });

  it('opens a session in a group without a right click', async () => {
    renderShell(fleet(), [RELEASE]);
    await fromPalette('New session in release');
    expect((screen.getByLabelText('group') as HTMLInputElement).value).toBe('release');
  });

  it('removes a group without a right click, confirmation included', async () => {
    const { sentOf } = renderShell(fleet(), [RELEASE]);
    await fromPalette('Remove group release');

    const dialog = screen.getByTestId('confirm-remove-group');
    fireEvent.click(within(dialog).getByRole('button', { name: 'remove' }));
    expect(sentOf('group.remove')).toEqual([{ gid: 'g1' }]);
  });

  it('drops the actions of a group that no longer exists', async () => {
    const { setGroups } = renderShell(fleet(), [RELEASE]);
    act(() => setGroups([]));

    leader('k');
    const palette = within(screen.getByTestId('palette'));
    await waitFor(() => expect(palette.getByText('New group')).toBeTruthy());
    expect(palette.queryByText('Remove group release')).toBeNull();
  });
});

/* ---------------------------- F36 session menu ---------------------------- */

/** The fleet lives in the sidebar dock, and a collapsed dock mounts nothing (C6). */
function withFleet<T>(view: T): T {
  act(() => useShellStore.getState().toggleGroup('sidebar'));
  return view;
}

function openRowMenu(sid: string): void {
  fireEvent.contextMenu(screen.getByTestId(`fleet-row-${sid}`), { clientX: 40, clientY: 80 });
}

function openTabMenu(sid: string): void {
  fireEvent.contextMenu(screen.getByTestId(`tab-${sid}`), { clientX: 40, clientY: 20 });
}

describe('F36: the session menu on a fleet row and on a loose tab', () => {
  it('offers rename, a move per other group, remove from group, archive and close on a grouped row', () => {
    withFleet(renderShell(fleet(), [RELEASE, EMPTY]));
    openRowMenu('s1');

    expect(screen.getByTestId('context-menu').getAttribute('aria-label')).toBe('session api');
    expect(items()).toEqual([
      'Rename api',
      'Move api to spike',
      'Remove api from release',
      'Archive api',
      'Close api',
    ]);
    expect(document.activeElement?.textContent).toBe('Rename api');
  });

  it('offers the same menu, without remove, on a loose tab and on its fleet row', () => {
    withFleet(renderShell(fleet(), [RELEASE, EMPTY]));
    const loose = ['Rename docs', 'Move docs to release', 'Move docs to spike', 'Archive docs', 'Close docs'];

    openTabMenu('s3');
    expect(items()).toEqual(loose);
    fireEvent.keyDown(screen.getByTestId('context-menu'), { key: 'Escape' });

    openRowMenu('s3');
    expect(items()).toEqual(loose);
  });

  it('suppresses the native menu on a fleet row', () => {
    withFleet(renderShell(fleet(), [RELEASE]));
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => {
      screen.getByTestId('fleet-row-s1').dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it('moves a session to another group and out of its own with session.group', () => {
    const { sentOf } = withFleet(renderShell(fleet(), [RELEASE, EMPTY]));
    openRowMenu('s2');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move web to spike' }));
    openRowMenu('s1');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove api from release' }));
    openTabMenu('s3');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move docs to release' }));

    expect(sentOf('session.group')).toEqual([
      { sid: 's2', gid: 'g2' },
      { sid: 's1', gid: null },
      { sid: 's3', gid: 'g1' },
    ]);
    expect(screen.queryByTestId('context-menu')).toBeNull();
  });

  it('archives from a fleet row with session.archive', () => {
    const { sentOf } = withFleet(renderShell(fleet(), [RELEASE]));
    openRowMenu('s2');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive web' }));
    expect(sentOf('session.archive')).toEqual([{ sid: 's2' }]);
  });

  it('closes like leader w does: a live session confirms, a dead one goes at once', () => {
    const { sentOf } = withFleet(
      renderShell(
        [
          makeSession({ sid: 's3', name: 'docs', createdAt: 1 }),
          makeSession({ sid: 's1', name: 'api', createdAt: 2, gid: 'g1', state: 'working' }),
          makeSession({ sid: 's2', name: 'web', createdAt: 3, gid: 'g1', state: 'dead' }),
        ],
        [RELEASE],
      ),
    );
    openRowMenu('s1');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close api' }));
    const confirm = screen.getByTestId('confirm-close');
    expect(confirm.textContent).toContain('api is working');
    expect(sentOf('session.close')).toHaveLength(0);
    fireEvent.click(within(confirm).getByRole('button', { name: 'close' }));
    expect(sentOf('session.close')).toEqual([{ sid: 's1' }]);

    openRowMenu('s2');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close web' }));
    expect(screen.queryByTestId('confirm-close')).toBeNull();
    expect(sentOf('session.close')).toEqual([{ sid: 's1' }, { sid: 's2' }]);
  });

  it('renames in place on the fleet row it was opened from', () => {
    const { sentOf } = withFleet(renderShell(fleet(), [RELEASE]));
    openRowMenu('s2');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename web' }));

    const row = screen.getByTestId('fleet-row-s2');
    const input = within(row).getByLabelText('rename web');
    expect(within(screen.getByTestId('tabstrip')).queryByLabelText('rename web')).toBeNull();
    fireEvent.change(input, { target: { value: '  frontend  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(sentOf('session.rename')).toEqual([{ sid: 's2', name: 'frontend' }]);
    expect(within(screen.getByTestId('fleet-row-s2')).queryByLabelText('rename web')).toBeNull();
  });

  it('renames a loose session on its fleet row too, leaving its tab alone', () => {
    withFleet(renderShell(fleet(), [RELEASE]));
    openRowMenu('s3');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename docs' }));

    expect(within(screen.getByTestId('fleet-row-s3')).getByLabelText('rename docs')).toBeTruthy();
    expect(within(screen.getByTestId('tab-s3')).queryByLabelText('rename docs')).toBeNull();
    fireEvent.keyDown(screen.getByLabelText('rename docs'), { key: 'Escape' });
    expect(useShellStore.getState().renamingSid).toBeNull();
  });

  it('renames in place on the tab it was opened from', () => {
    const { sentOf } = renderShell(fleet(), [RELEASE]);
    openTabMenu('s3');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename docs' }));

    const input = within(screen.getByTestId('tab-s3')).getByLabelText('rename docs');
    fireEvent.change(input, { target: { value: 'guides' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(sentOf('session.rename')).toEqual([{ sid: 's3', name: 'guides' }]);
  });
});

describe('F36: leader r on a grouped session edits it inside its group tab', () => {
  it('replaces the session part of the group tab with the field', () => {
    const { sentOf } = renderShell(fleet(), [RELEASE]);
    fireEvent.click(screen.getByLabelText('group release'));
    expect(useShellStore.getState().activeSid).toBe('s1');

    leader('r');

    const tab = screen.getByTestId('group-tab-g1');
    const input = within(tab).getByLabelText('rename api');
    expect(tab.querySelector('.group-session')).toBeNull();
    expect(within(tab).getByText('release')).toBeTruthy();
    fireEvent.change(input, { target: { value: 'gateway' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(sentOf('session.rename')).toEqual([{ sid: 's1', name: 'gateway' }]);
    expect(tab.querySelector('.group-session')?.textContent).toBe('api');
  });

  it('cancels with esc and sends nothing', () => {
    const { sentOf } = renderShell(fleet(), [RELEASE]);
    fireEvent.click(screen.getByLabelText('group release'));
    leader('r');
    fireEvent.keyDown(screen.getByLabelText('rename api'), { key: 'Escape' });
    expect(sentOf('session.rename')).toHaveLength(0);
    expect(screen.queryByLabelText('rename api')).toBeNull();
  });
});

describe('F36: every session menu item is a palette action on the active session', () => {
  it('moves the active session to another group and out of its own', async () => {
    const { sentOf } = renderShell(fleet(), [RELEASE, EMPTY]);
    fireEvent.click(screen.getByLabelText('group release'));
    expect(useShellStore.getState().activeSid).toBe('s1');

    leader('k');
    const palette = within(screen.getByTestId('palette'));
    await waitFor(() => expect(palette.getByText('Move session to spike')).toBeTruthy());
    // Its own group is not a destination.
    expect(palette.queryByText('Move session to release')).toBeNull();
    fireEvent.click(palette.getByText('Move session to spike'));
    await fromPalette('Remove session from its group');

    expect(sentOf('session.group')).toEqual([
      { sid: 's1', gid: 'g2' },
      { sid: 's1', gid: null },
    ]);
  });

  it('offers no remove for a loose active session', async () => {
    renderShell(fleet(), [RELEASE]);
    expect(useShellStore.getState().activeSid).toBe('s3');
    leader('k');
    const palette = within(screen.getByTestId('palette'));
    await waitFor(() => expect(palette.getByText('Move session to release')).toBeTruthy());
    expect(palette.queryByText('Remove session from its group')).toBeNull();
  });

  it('renames, archives and closes the active grouped session', async () => {
    const { sentOf } = renderShell(fleet(), [RELEASE]);
    fireEvent.click(screen.getByLabelText('group release'));

    await fromPalette('Rename session');
    const input = within(screen.getByTestId('group-tab-g1')).getByLabelText('rename api');
    fireEvent.change(input, { target: { value: 'gateway' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(sentOf('session.rename')).toEqual([{ sid: 's1', name: 'gateway' }]);

    await fromPalette('Archive session');
    expect(sentOf('session.archive')).toEqual([{ sid: 's1' }]);

    await fromPalette('Close session');
    fireEvent.click(within(screen.getByTestId('confirm-close')).getByRole('button', { name: 'close' }));
    expect(sentOf('session.close')).toEqual([{ sid: 's1' }]);
  });
});
