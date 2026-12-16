// Must come first: the shell mounts the real xterm, which probes canvas/WebGL on import.
import '../terminal/harness';
import { act, cleanup, createEvent, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LiveSession } from '@augdeck/shared';
import { makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { groupNames } from '../../src/shell/importGroups';
import { useShellStore } from '../../src/shell/shellStore';
import { renderShell } from './harness';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function live(id: string, over: Partial<LiveSession> = {}): LiveSession {
  return { id, name: `name ${id}`, cwd: `/work/${id}`, startedAt: Date.now() - 3 * 3_600_000, status: 'idle', ...over };
}

const column = (): HTMLElement => screen.getByTestId('import-sessions');
const box = (name: string): HTMLInputElement =>
  within(column())
    .getAllByRole<HTMLInputElement>('checkbox')
    .find((input) => input.closest('label')?.querySelector('.live-name')?.textContent === name) as HTMLInputElement;
const heads = (): string[] =>
  [...column().querySelectorAll('.live-folder-head')].map(
    (head) => `${head.querySelector('.live-name')?.textContent} ${head.querySelector('.live-state')?.textContent}`,
  );
const importButton = (): HTMLButtonElement => within(column()).getByRole('button');

describe('sessions open elsewhere', () => {
  it('asks on the empty window only, and again when the window regains the focus', () => {
    const fake = renderShell([]);
    expect(fake.sentOf('session.live')).toHaveLength(1);
    fireEvent.focus(window);
    expect(fake.sentOf('session.live')).toHaveLength(2);

    act(() => fake.setSessions([makeSession({ sid: 's1' })]));
    fireEvent.focus(window);
    expect(fake.sentOf('session.live')).toHaveLength(2);
  });

  it('asks once the connection opens, not before', () => {
    const fake = renderShell([]);
    act(() => fake.setConnection('closed'));
    fireEvent.focus(window);
    expect(fake.sentOf('session.live')).toHaveLength(1);
    act(() => fake.setConnection('open'));
    expect(fake.sentOf('session.live')).toHaveLength(2);
  });

  it('leaves the empty window as it was with nothing to import', () => {
    const fake = renderShell([]);
    act(() => fake.setLiveSessions([]));
    expect(screen.queryByTestId('import-sessions')).toBeNull();
    expect(screen.queryByRole('separator')).toBeNull();
    expect(screen.getByTestId('empty-window').textContent).toContain('No sessions yet');
  });

  it('lists them beside New session, a working one unchecked', () => {
    const fake = renderShell([]);
    act(() =>
      fake.setLiveSessions([live('a'), live('b', { status: 'busy' }), live('c', { name: undefined, status: 'waiting' })]),
    );
    const rows = within(column()).getAllByRole('listitem');
    expect(rows.map((row) => row.querySelector('.live-name')?.textContent)).toEqual(['name a', 'name b', 'c']);
    expect(rows.map((row) => row.querySelector('.live-state')?.textContent)).toEqual(['3h', 'working', 'needs you']);
    expect(rows.map((row) => within(row).getByRole<HTMLInputElement>('checkbox').checked)).toEqual([true, false, true]);
    expect(importButton().textContent).toBe('Import 2 sessions');
    expect(screen.getByRole('button', { name: /New session/ })).toBeTruthy();
  });

  it('imports the checked ones asleep, by resume, and leaves with the first that arrives', () => {
    const fake = renderShell([]);
    act(() => fake.setLiveSessions([live('a'), live('b'), live('c', { name: undefined })]));
    fireEvent.click(box('name b'));
    fireEvent.click(importButton());

    expect(fake.sentOf('session.create')).toEqual([
      { resume: 'a', cwd: '/work/a', asleep: true, name: 'name a' },
      { resume: 'c', cwd: '/work/c', asleep: true },
    ]);
    expect(importButton().disabled).toBe(true);
    expect(useShellStore.getState().ui.sidebar).toBe(false);
    act(() => fake.setSessions([makeSession({ sid: 's1' })]));
    expect(screen.queryByTestId('empty-window')).toBeNull();
  });

  it('puts two or more of one folder in a group named after it, and shows the fleet', () => {
    const fake = renderShell([]);
    act(() =>
      fake.setLiveSessions([
        live('lone'),
        live('x1', { cwd: '/work/app' }),
        live('x2', { cwd: '/work/app' }),
        live('y1', { cwd: '/work/api' }),
        live('y2', { cwd: '/work/api' }),
      ]),
    );
    expect(heads()).toEqual(['app group', 'api group']);
    // One left in a folder is a loose session.
    fireEvent.click(box('name y2'));
    expect(heads()).toEqual(['app group', 'api ']);

    fireEvent.click(importButton());
    expect(fake.sentOf('session.create').map((c) => [c.resume, c.groupName])).toEqual([
      ['x1', 'app'],
      ['x2', 'app'],
      ['y1', undefined],
      ['lone', undefined],
    ]);
    expect(useShellStore.getState().ui.sidebar).toBe(true);
  });

  it('checks and unchecks a folder, and everything, from one box', () => {
    const fake = renderShell([]);
    act(() =>
      fake.setLiveSessions([live('x1', { cwd: '/work/app' }), live('x2', { cwd: '/work/app', status: 'busy' }), live('lone')]),
    );
    const all = box('All sessions');
    const folder = box('app');
    expect([all.indeterminate, folder.indeterminate]).toEqual([true, true]);
    expect(all.closest('label')?.textContent).toBe('All sessions2 of 3');

    fireEvent.click(folder);
    expect([folder.checked, folder.indeterminate, all.checked]).toEqual([true, false, true]);
    fireEvent.click(folder);
    expect([folder.checked, all.indeterminate, box('name lone').checked]).toEqual([false, true, true]);
    fireEvent.click(all);
    expect(importButton().textContent).toBe('Import 3 sessions');
    fireEvent.click(all);
    expect(importButton().disabled).toBe(true);
  });

  it('keeps what the operator picked when the list is refreshed', () => {
    const fake = renderShell([]);
    act(() => fake.setLiveSessions([live('a'), live('b', { status: 'busy' })]));
    fireEvent.click(box('name a'));
    fireEvent.click(box('name b'));
    act(() => fake.setLiveSessions([live('a'), live('b', { status: 'busy' })]));
    expect([box('name a').checked, box('name b').checked]).toEqual([false, true]);
  });

  it('says why an import was refused and can be tried again', () => {
    const fake = renderShell([]);
    act(() => {
      fake.setLastError({ code: 'x', msg: 'an older error' });
      fake.setLiveSessions([live('a')]);
    });
    fireEvent.click(importButton());
    expect(within(column()).queryByRole('alert')).toBeNull();
    act(() => fake.setLastError({ code: 'bad_cwd', msg: 'not an existing directory: /work/a' }));
    expect(within(column()).getByRole('alert').textContent).toBe('not an existing directory: /work/a');
    expect(importButton().disabled).toBe(false);
  });
});

describe('the sash between the halves', () => {
  it('moves by drag and by keys, stops short of hiding a half, and centres on double click', () => {
    const fake = renderShell([]);
    act(() => fake.setLiveSessions([live('a')]));
    const sash = screen.getByRole('separator');
    const halves = sash.parentElement as HTMLElement;
    const at = (): string | null => sash.getAttribute('aria-valuenow');
    const point = (type: 'pointerDown' | 'pointerMove', clientX: number): void => {
      const event = createEvent[type](sash, { button: 0, pointerId: 1 });
      Object.defineProperty(event, 'clientX', { value: clientX });
      fireEvent(sash, event);
    };
    halves.getBoundingClientRect = () => ({ left: 100, width: 1000 }) as DOMRect;
    sash.setPointerCapture = () => {};

    point('pointerMove', 500);
    expect(at()).toBe('50');
    point('pointerDown', 600);
    point('pointerMove', 500);
    expect(at()).toBe('40');
    expect(halves.style.getPropertyValue('--split')).toBe('40%');
    point('pointerMove', 0);
    expect(at()).toBe('30');
    fireEvent.lostPointerCapture(sash);
    point('pointerMove', 900);
    expect(at()).toBe('30');

    fireEvent.keyDown(sash, { key: 'ArrowRight' });
    expect(at()).toBe('32');
    fireEvent.doubleClick(sash);
    expect(at()).toBe('50');
  });
});

describe('group names', () => {
  const pair = (cwd: string): LiveSession[] => [live(`${cwd}1`, { cwd }), live(`${cwd}2`, { cwd })];
  const names = (...cwds: string[]): string[] => [...groupNames(cwds.flatMap(pair)).values()];

  it('tells apart folders of the same name, whatever their case', () => {
    expect(names('/a/web', '/b/api')).toEqual(['web', 'api']);
    expect(names('/one/app', '/two/App', '/x/api')).toEqual(['one/app', 'two/App', 'api']);
    expect(names('C:\\work\\app')).toEqual(['app']);
  });

  it('fits what the wire takes, keeping the tail', () => {
    const [name] = names(`/work/${'a'.repeat(60)}-end`);
    expect(name).toHaveLength(40);
    expect(name?.endsWith('-end')).toBe(true);
  });
});
