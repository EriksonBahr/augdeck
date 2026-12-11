import { cleanup, fireEvent, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { useAugDeckStore } from '../../src/state/store';
import { useShellStore } from '../../src/shell/shellStore';
import { press, renderShell, sessions } from './harness';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  act(() => useAugDeckStore.getState().reset());
});

function recent(...cwds: string[]): void {
  act(() =>
    useAugDeckStore.setState({
      recentCwds: cwds.map((cwd, i) => ({ cwd, uses: cwds.length - i, lastUsedAt: 1 })),
    }),
  );
}

function open(initial = sessions(1)) {
  const view = renderShell(initial);
  fireEvent.click(screen.getByLabelText('new session'));
  return view;
}

function field(): HTMLInputElement {
  return screen.getByLabelText('cwd') as HTMLInputElement;
}

function options(): string[] {
  return screen.queryAllByRole('option').map((el) => el.textContent ?? '');
}

describe('cwd suggestions', () => {
  it('asks the daemon when the dialog opens, not on boot', () => {
    const view = renderShell(sessions(1));
    expect(view.sentOf('cwd.recent')).toHaveLength(0);

    fireEvent.click(screen.getByLabelText('new session'));
    expect(view.sentOf('cwd.recent')).toHaveLength(1);
  });

  it('offers the ranked list plus every open tab, without duplicates', () => {
    const view = open([
      makeSession({ sid: 's1', cwd: '/home/me/live', createdAt: 1 }),
      makeSession({ sid: 's2', cwd: '/home/me/ranked', createdAt: 2 }),
    ]);
    expect(view.sentOf('cwd.recent')).toHaveLength(1);
    recent('/home/me/ranked', '/home/me/older');

    fireEvent.focus(field());
    // Active tab first, then the daemon's ranking, then whatever is only open.
    expect(options().map((text) => text.replace(/^\w+/, ''))).toEqual([
      '/home/me/live',
      '/home/me/ranked',
      '/home/me/older',
    ]);
  });

  it('filters as the operator types and keeps free text usable', () => {
    const { sentOf } = open();
    recent('/home/me/alpha', '/home/me/beta');

    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: 'bet' } });
    expect(options()).toHaveLength(1);

    fireEvent.change(field(), { target: { value: '/somewhere/else' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    fireEvent.submit(field().closest('form') as HTMLFormElement);
    expect(sentOf('session.create')).toEqual([{ cwd: '/somewhere/else' }]);
  });

  it('picks with the keyboard only, and enter without a highlight still submits', () => {
    const { sentOf } = open();
    recent('/home/me/alpha', '/home/me/beta');
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: '/home/me' } });

    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    expect(field().getAttribute('aria-activedescendant')).toBe('cwd-suggestions-1');

    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(field().value).toBe('/home/me/beta');
    expect(screen.queryAllByRole('option')).toHaveLength(0);

    fireEvent.submit(field().closest('form') as HTMLFormElement);
    expect(sentOf('session.create')).toEqual([{ cwd: '/home/me/beta' }]);
  });

  it('closes the list on escape before the dialog closes', () => {
    open();
    recent('/home/me/alpha');
    fireEvent.focus(field());
    fireEvent.keyDown(field(), { key: 'ArrowDown' });

    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByTestId('new-session-modal')).toBeTruthy();

    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(screen.queryByTestId('new-session-modal')).toBeNull();
  });
});

describe('the new-session chord', () => {
  it('opens the dialog like the + button', () => {
    renderShell(sessions(1));
    press({ key: 't', ctrlKey: true });
    expect(screen.getByTestId('new-session-modal')).toBeTruthy();

    useShellStore.getState().closeDialog();
    press({ key: 't', metaKey: true });
    expect(screen.getByTestId('new-session-modal')).toBeTruthy();
  });

  it('does not stack the dialog or discard what was typed', () => {
    open();
    fireEvent.change(field(), { target: { value: '/tmp/half-typed' } });
    act(() => useShellStore.getState().setCreateError('ENOENT: /tmp/half-typed does not exist'));

    press({ key: 't', ctrlKey: true });

    expect(screen.getAllByTestId('new-session-modal')).toHaveLength(1);
    expect(field().value).toBe('/tmp/half-typed');
    expect(screen.getByRole('alert').textContent).toBe('ENOENT: /tmp/half-typed does not exist');
    expect(document.activeElement).toBe(field());
  });
});
