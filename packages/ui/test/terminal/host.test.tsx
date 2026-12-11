import './harness';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { act, type JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchAddon } from '@xterm/addon-search';
import { ACTION_IDS, createActionRegistry, type ActionRegistry } from '../../src/keys/actions';
import { TerminalHost } from '../../src/terminal/TerminalHost';
import { useTerminalActions } from '../../src/terminal/useTerminalActions';
import { useTerminalStore } from '../../src/terminal/terminalStore';
import { attached, ptyData, setConnection, spyActions, tick, type ActionSpies } from './harness';

let spies: ActionSpies;
const registry: ActionRegistry = createActionRegistry();

function Host({ sid }: { sid: string | null }): JSX.Element {
  useTerminalActions(registry);
  return <TerminalHost sid={sid} />;
}

function xterms(): number {
  return document.querySelectorAll('.xterm').length;
}

async function mount(sid: string | null) {
  const view = render(<Host sid={sid} />);
  await act(async () => {
    await tick();
  });
  return {
    ...view,
    switchTo: async (next: string | null) => {
      view.rerender(<Host sid={next} />);
      await act(async () => {
        await tick();
      });
    },
  };
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  spies = spyActions();
  useTerminalStore.setState({ searchOpen: false, query: '' });
  act(() => setConnection('open'));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('terminal host', () => {
  it('keeps exactly one xterm mounted while ten tabs are cycled', async () => {
    const view = await mount('s1');
    expect(xterms()).toBe(1);

    for (let i = 2; i <= 10; i += 1) {
      await view.switchTo(`s${i}`);
      expect(xterms()).toBe(1);
      expect(spies.detach).toHaveBeenLastCalledWith(`s${i - 1}`);
      expect(spies.attach).toHaveBeenLastCalledWith(`s${i}`, expect.anything());
    }

    expect(spies.attach).toHaveBeenCalledTimes(10);
  });

  it('detaches and re-attaches on a tab round trip', async () => {
    const view = await mount('s1');
    attached('s1', 'alpha');
    ptyData('s1', ' beta');

    await view.switchTo('s2');
    expect(spies.detach).toHaveBeenCalledWith('s1');

    await view.switchTo('s1');
    expect(spies.attach.mock.calls.map(([sid]) => sid)).toEqual(['s1', 's2', 's1']);
  });

  it('overlays the terminal while the daemon is gone and re-attaches on reconnect', async () => {
    await mount('s1');
    expect(screen.queryByTestId('terminal-offline')).toBeNull();

    act(() => setConnection('closed'));
    expect(screen.getByTestId('terminal-offline').textContent).toContain('disconnected');
    expect(xterms()).toBe(1);

    act(() => setConnection('open'));
    expect(screen.queryByTestId('terminal-offline')).toBeNull();
    expect(spies.attach).toHaveBeenCalledTimes(2);
  });

  it('opens the C6 search action and drives the search addon', async () => {
    const findNext = vi.spyOn(SearchAddon.prototype, 'findNext').mockReturnValue(true);
    const findPrevious = vi.spyOn(SearchAddon.prototype, 'findPrevious').mockReturnValue(true);
    await mount('s1');
    expect(screen.queryByTestId('terminal-search')).toBeNull();

    act(() => {
      expect(registry.run(ACTION_IDS.terminalSearch)).toBe(true);
    });

    const input = screen.getByLabelText('Search scrollback');
    fireEvent.change(input, { target: { value: 'beta' } });
    expect(findNext).toHaveBeenCalledWith('beta');

    fireEvent.click(screen.getByLabelText('Previous match'));
    expect(findPrevious).toHaveBeenCalledWith('beta');

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByTestId('terminal-search')).toBeNull();
  });

  it('renders an empty host without a session', async () => {
    await mount(null);
    expect(xterms()).toBe(0);
    expect(screen.getByTestId('terminal').dataset['sid']).toBe('');
    expect(spies.attach).not.toHaveBeenCalled();
  });
});
