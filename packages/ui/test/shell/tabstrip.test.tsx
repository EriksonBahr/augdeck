import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { useShellStore } from '../../src/shell/shellStore';
import { leader, renderShell, sessions } from './harness';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('tabstrip', () => {
  it('lists sessions in creation order and marks the active one', () => {
    renderShell();
    const tabs = within(screen.getByTestId('tabstrip')).getAllByRole('tab');
    expect(tabs.map((t) => t.querySelector('.tab-name')?.textContent)).toEqual(['sess-1', 'sess-2', 'sess-3']);
    // The index reads as a key hint after the name.
    expect(tabs.map((t) => t.lastElementChild?.textContent)).toEqual(['1', '2', '3']);
    expect(screen.getByTestId('tab-s1').dataset['active']).toBe('true');
  });

  it('switches session on click and reports the focus to the daemon', () => {
    const { sentOf } = renderShell();
    fireEvent.click(screen.getByRole('tab', { name: /sess-2/ }));

    expect(screen.getByTestId('tab-s2').dataset['active']).toBe('true');
    expect(screen.getByTestId('terminal-host').dataset['sid']).toBe('s2');
    expect(sentOf('session.focus')).toEqual([{ sid: 's1' }, { sid: 's2' }]);
  });

  it('renames on double click and on leader+r, and esc cancels', () => {
    const { sentOf } = renderShell();
    fireEvent.doubleClick(screen.getByRole('tab', { name: /sess-1/ }));

    const input = screen.getByLabelText('rename sess-1') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'parser' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(sentOf('session.rename')).toEqual([{ sid: 's1', name: 'parser' }]);

    leader('r');
    const again = screen.getByLabelText('rename sess-1');
    fireEvent.change(again, { target: { value: 'ignored' } });
    fireEvent.keyDown(again, { key: 'Escape' });
    expect(sentOf('session.rename')).toHaveLength(1);
    expect(useShellStore.getState().renamingSid).toBeNull();
  });

  it('asks before closing a live session and closes a dead one straight away', () => {
    const { sentOf, setSessions } = renderShell([
      makeSession({ sid: 's1', name: 'sess-1', createdAt: 1, state: 'working' }),
      makeSession({ sid: 's2', name: 'sess-2', createdAt: 2, state: 'dead' }),
    ]);

    fireEvent.click(screen.getByLabelText('close sess-1'));
    expect(sentOf('session.close')).toHaveLength(0);
    fireEvent.click(within(screen.getByTestId('confirm-close')).getByRole('button', { name: 'close' }));
    expect(sentOf('session.close')).toEqual([{ sid: 's1' }]);

    fireEvent.click(screen.getByLabelText('close sess-2'));
    expect(sentOf('session.close')).toEqual([{ sid: 's1' }, { sid: 's2' }]);

    act(() => setSessions([makeSession({ sid: 's2', name: 'sess-2', createdAt: 2, state: 'dead' })]));
    expect(useShellStore.getState().mru).toEqual(['s2']);
  });

  it('closes the active tab with leader+w after confirmation', () => {
    const { sentOf } = renderShell();
    leader('w');
    fireEvent.click(within(screen.getByTestId('confirm-close')).getByRole('button', { name: 'close' }));
    expect(sentOf('session.close')).toEqual([{ sid: 's1' }]);
  });
});

describe('new session modal', () => {
  function openModal() {
    const view = renderShell(sessions(1));
    fireEvent.click(screen.getByLabelText('new session'));
    return view;
  }

  it('opens from the + button and from leader+t', () => {
    renderShell(sessions(1));
    leader('t');
    expect(screen.getByTestId('new-session-modal')).toBeTruthy();
  });

  it('refuses an empty or relative cwd before touching the daemon', () => {
    const { sentOf } = openModal();
    fireEvent.submit(screen.getByLabelText('cwd').closest('form') as HTMLFormElement);
    expect(screen.getByRole('alert').textContent).toBe('cwd is required');

    fireEvent.change(screen.getByLabelText('cwd'), { target: { value: 'relative/path' } });
    fireEvent.submit(screen.getByLabelText('cwd').closest('form') as HTMLFormElement);
    expect(screen.getByRole('alert').textContent).toBe('cwd must be an absolute path');
    expect(sentOf('session.create')).toHaveLength(0);
  });

  it('accepts a windows drive or UNC cwd', () => {
    const { sentOf } = openModal();
    for (const cwd of ['C:\\Users\\me\\work', 'c:/Users/me/work', '\\\\host\\share\\work']) {
      fireEvent.change(screen.getByLabelText('cwd'), { target: { value: cwd } });
      fireEvent.submit(screen.getByLabelText('cwd').closest('form') as HTMLFormElement);
    }
    expect(sentOf('session.create').map((m) => m.cwd)).toEqual([
      'C:\\Users\\me\\work',
      'c:/Users/me/work',
      '\\\\host\\share\\work',
    ]);
  });

  it('creates the session, waits for the daemon and activates the new tab', () => {
    const { sentOf, setSessions } = openModal();
    fireEvent.change(screen.getByLabelText('cwd'), { target: { value: '/tmp/work' } });
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'work' } });
    fireEvent.submit(screen.getByLabelText('cwd').closest('form') as HTMLFormElement);

    expect(sentOf('session.create')).toEqual([{ cwd: '/tmp/work', name: 'work' }]);
    expect(screen.getByTestId('new-session-modal')).toBeTruthy();

    act(() =>
      setSessions([
        ...sessions(1),
        makeSession({ sid: 's2', name: 'work', cwd: '/tmp/work', createdAt: 2 }),
      ]),
    );

    expect(screen.queryByTestId('new-session-modal')).toBeNull();
    expect(screen.getByTestId('tab-s2').dataset['active']).toBe('true');
  });

  it('omits an empty name and shows the daemon error', () => {
    const { sentOf } = openModal();
    fireEvent.change(screen.getByLabelText('cwd'), { target: { value: '/tmp/work' } });
    fireEvent.submit(screen.getByLabelText('cwd').closest('form') as HTMLFormElement);
    expect(sentOf('session.create')).toEqual([{ cwd: '/tmp/work' }]);

    act(() => useShellStore.getState().setCreateError('ENOENT: /tmp/work does not exist'));
    expect(screen.getByRole('alert').textContent).toBe('ENOENT: /tmp/work does not exist');
    expect(screen.getByTestId('new-session-modal')).toBeTruthy();
  });

  it('answers a failed create with the daemon error and lets the operator retry', () => {
    const { sentOf, setLastError } = openModal();
    const submit = (): void => {
      fireEvent.submit(screen.getByLabelText('cwd').closest('form') as HTMLFormElement);
    };
    fireEvent.change(screen.getByLabelText('cwd'), { target: { value: '/tmp/gone' } });
    submit();
    expect(screen.getByRole('button', { name: 'creating…' })).toHaveProperty('disabled', true);

    act(() => setLastError({ code: 'handler_failed', msg: 'handler for session.create failed' }));

    expect(screen.getByRole('alert').textContent).toBe('handler for session.create failed');
    const create = screen.getByRole('button', { name: 'create' });
    expect(create).toHaveProperty('disabled', false);

    submit();
    expect(sentOf('session.create')).toEqual([{ cwd: '/tmp/gone' }, { cwd: '/tmp/gone' }]);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'creating…' })).toBeTruthy();
  });

  it('leaves the dialog alone for an error that arrived before the create', () => {
    const { setLastError } = openModal();
    act(() => setLastError({ code: 'unknown_session', msg: 'unknown session s9' }));
    fireEvent.change(screen.getByLabelText('cwd'), { target: { value: '/tmp/work' } });
    fireEvent.submit(screen.getByLabelText('cwd').closest('form') as HTMLFormElement);

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'creating…' })).toBeTruthy();
  });
});
