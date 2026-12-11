import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STALL_MS } from '../../src/taskbar/model';
import { useShellStore } from '../../src/shell/shellStore';
import { useAugDeckStore } from '../../src/state';
import { focused, leader, makeSession, press, renderShell, seed, spyActions, upsert } from './harness';

const idle = (sid: string, name: string, lastEventAt: number) =>
  makeSession({ sid, name, createdAt: Number(sid.slice(1)), lastEventAt });

const alpha = idle('s1', 'alpha', 1);
const beta = idle('s2', 'beta', 2);

const blocked = (sid: string, name: string, lastEventAt: number) =>
  makeSession({
    sid,
    name,
    createdAt: Number(sid.slice(1)),
    lastEventAt,
    state: 'needs_you',
    needsYou: ['permission'],
  });

const chip = (key: string): HTMLElement => screen.getByTestId(`chip-${key}`);
const strip = (): HTMLElement => screen.getByTestId('taskbar');

beforeEach(() => {
  useAugDeckStore.getState().reset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('taskbar chips', () => {
  it('shows one chip per blocked session, oldest first, colored per session', () => {
    const older = blocked('s1', 'alpha', 10);
    const newer = blocked('s2', 'beta', 20);
    seed([older, newer]);
    renderShell([older, newer]);

    const chips = within(screen.getByTestId('taskbar-chips')).getAllByRole('group');
    expect(chips.map((el) => el.getAttribute('data-testid'))).toEqual([
      'chip-mirror:s1',
      'chip-mirror:s2',
    ]);
    expect(chips[0]?.dataset['hue']).not.toBe(chips[1]?.dataset['hue']);
    expect(within(chips[0] as HTMLElement).getByText('alpha')).toBeTruthy();
    expect(within(chips[1] as HTMLElement).getByText('beta')).toBeTruthy();
    expect(screen.getByTestId('taskbar-count').textContent).toBe('2');
    expect(strip().dataset['empty']).toBe('false');
  });

  it('walks the strip with the arrows and jumps to the session on enter', () => {
    const spies = spyActions();
    const older = blocked('s1', 'alpha', 10);
    const newer = blocked('s2', 'beta', 20);
    seed([older, newer]);
    renderShell([older, newer]);

    leader('d');
    expect(focused()).toBe(chip('mirror:s1'));

    press({ key: 'ArrowRight' }, focused());
    expect(focused()).toBe(chip('mirror:s2'));

    press({ key: 'ArrowLeft' }, focused());
    press({ key: 'ArrowLeft' }, focused());
    expect(focused()).toBe(chip('mirror:s2'));

    press({ key: 'Enter' }, focused());
    expect(useShellStore.getState().activeSid).toBe('s2');
    expect(spies.focusSession).toHaveBeenCalledWith('s2');
  });

  it('leaves the taskbar with esc, back to where the focus came from', () => {
    const older = blocked('s1', 'alpha', 10);
    seed([older]);
    renderShell([older]);

    const outside = screen.getByLabelText('new session');
    act(() => outside.focus());

    leader('d');
    expect(focused()).toBe(chip('mirror:s1'));

    press({ key: 'Escape' }, focused());
    expect(focused()).toBe(outside);
  });

  it('drops a chip once the session stops needing the operator, and collapses the strip', () => {
    const older = blocked('s1', 'alpha', 10);
    const newer = blocked('s2', 'beta', 20);
    seed([older, newer]);
    renderShell([older, newer]);

    upsert(idle('s1', 'alpha', 30));
    expect(screen.queryByTestId('chip-mirror:s1')).toBeNull();
    expect(screen.getByTestId('taskbar-count').textContent).toBe('1');
    expect(strip().dataset['empty']).toBe('false');

    upsert(idle('s2', 'beta', 40));
    expect(screen.queryByTestId('taskbar-chips')).toBeNull();
    expect(strip().dataset['empty']).toBe('true');
  });

  it('keeps the keyboard flow alive when the focused chip is cleared elsewhere', () => {
    const older = blocked('s1', 'alpha', 10);
    const newer = blocked('s2', 'beta', 20);
    seed([older, newer]);
    renderShell([older, newer]);

    leader('d');
    expect(focused()).toBe(chip('mirror:s1'));

    upsert(idle('s1', 'alpha', 30));
    expect(focused()).toBe(chip('mirror:s2'));
  });

  it('mirrors a session blocked in its TUI without answer buttons', () => {
    const spies = spyActions();
    const stuck = blocked('s2', 'beta', 5);
    seed([alpha, stuck]);
    renderShell([alpha, stuck]);

    const mirror = chip('mirror:s2');
    expect(within(mirror).queryAllByRole('button')).toHaveLength(1);

    fireEvent.click(within(mirror).getByLabelText('go to session'));
    expect(useShellStore.getState().activeSid).toBe('s2');
    expect(spies.focusSession).toHaveBeenCalledWith('s2');
  });

  it('surfaces a tool that stalled past the watchdog threshold', () => {
    const stalled = makeSession({
      sid: 's3',
      name: 'gamma',
      state: 'working',
      createdAt: 3,
      lastEventAt: 3,
      activity: { lastTool: 'Bash', since: 1, toolStartedAt: Date.now() - STALL_MS - 60_000 },
    });
    seed([beta, stalled]);
    renderShell([beta, stalled]);

    expect(within(chip('stall:s3')).getByText(/Bash for \d+min/)).toBeTruthy();
  });
});
