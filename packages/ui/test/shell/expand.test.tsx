import { cleanup, fireEvent, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Panel } from '@augdeck/shared';
import { usePanelExpand } from '../../src/panels';
import { useShellStore } from '../../src/shell/shellStore';
import { panelKey, useAugDeckStore } from '../../src/state';
import { leader, press, renderShell } from './harness';

const VIEW = 'augdeck.view(function (s) { return html`<b>${s.done}</b>`; });';

function panel(overrides: Partial<Panel> & Pick<Panel, 'panelId'>): Panel {
  return {
    sid: 's1',
    title: overrides.panelId,
    kind: 'markdown',
    content: '# notes',
    placement: 'context',
    pin: false,
    updatedAt: 1_754_150_400_000,
    ...overrides,
  };
}

const COUNTER = panel({ panelId: 'counter', title: 'Counter', kind: 'app', content: { view: VIEW, state: { done: 1 } } });
const NOTES = panel({ panelId: 'notes', title: 'Notes' });

function setPanels(panels: Panel[]): void {
  act(() => {
    useAugDeckStore.setState({ panels: new Map(panels.map((p) => [panelKey(p.sid, p.panelId), p])) });
  });
}

/** Everything that must survive the trip: the nodes and the frame's own window with what it holds. */
interface Kept {
  terminal: HTMLElement;
  xterm: Element | null;
  frame: HTMLIFrameElement;
  window: Window | null;
}

function remember(): Kept {
  const frame = screen.getByTitle('app panel counter') as HTMLIFrameElement;
  (frame.contentWindow as unknown as { kept?: string }).kept = 'app state';
  return {
    terminal: screen.getByTestId('terminal-host'),
    xterm: document.querySelector('.xterm'),
    frame,
    window: frame.contentWindow,
  };
}

/** jsdom gives an iframe a fresh window whenever it is moved or rebuilt, as a browser does. */
function expectKept(kept: Kept): void {
  expect(screen.getByTestId('terminal-host')).toBe(kept.terminal);
  expect(document.querySelector('.xterm')).toBe(kept.xterm);
  const frame = screen.getByTitle('app panel counter') as HTMLIFrameElement;
  expect(frame).toBe(kept.frame);
  expect(frame.contentWindow).toBe(kept.window);
  expect((frame.contentWindow as unknown as { kept?: string }).kept).toBe('app state');
}

function host(): HTMLElement {
  return screen.getByTestId('panel-host');
}

beforeEach(() => {
  usePanelExpand.setState({ active: null, expanded: null });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  act(() => useAugDeckStore.setState({ panels: new Map(), focusedSid: null }));
});

describe('expanded panel (F38, C6 4.1.0)', () => {
  it('opens over the window and back with leader e, esc and Close, rebuilding nothing', () => {
    renderShell();
    setPanels([COUNTER, NOTES]);
    expect(useShellStore.getState().ui.context).toBe(true);
    const kept = remember();
    expect(kept.xterm).not.toBeNull();

    leader('e');
    expect(host().dataset['expanded']).toBe('true');
    expect(screen.getByRole('dialog', { name: 'Counter' })).toBe(host());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Close/ }));
    expect(host().querySelector('.panel-tabs')).toBeNull();
    expectKept(kept);

    leader('e');
    expect(host().dataset['expanded']).toBe('false');
    expectKept(kept);

    fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }));
    expect(host().dataset['expanded']).toBe('true');
    press({ key: 'Escape' }, document.activeElement ?? document);
    expect(host().dataset['expanded']).toBe('false');
    expectKept(kept);

    fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }));
    fireEvent.click(screen.getByRole('button', { name: /^Close/ }));
    expect(host().dataset['expanded']).toBe('false');
    expectKept(kept);
  });

  it('closes on an esc the app frame hands back', () => {
    renderShell();
    setPanels([COUNTER]);
    leader('e');
    expect(useShellStore.getState().ui.context).toBe(true);
    expect(host().dataset['expanded']).toBe('true');
    const kept = remember();

    act(() => {
      const event = new MessageEvent('message', { data: { type: 'augdeck:escape' }, origin: 'null' });
      Object.defineProperty(event, 'source', { value: kept.frame.contentWindow });
      window.dispatchEvent(event);
    });
    expect(host().dataset['expanded']).toBe('false');
    expectKept(kept);
  });

  // A press where nothing in the panel takes the focus leaves it on the nearest focusable
  // ancestor: dockview's content container, around the host.
  it('closes on an esc from an ancestor of the panel, and leaves the terminal its own', () => {
    renderShell();
    setPanels([NOTES]);
    leader('e');
    const terminal = document.querySelector('.xterm-helper-textarea');
    expect(terminal).not.toBeNull();
    press({ key: 'Escape' }, terminal ?? document);
    expect(host().dataset['expanded']).toBe('true');

    const ancestor = host().closest('.dv-content-container') ?? host().parentElement;
    expect(ancestor).not.toBe(document.body);
    press({ key: 'Escape' }, ancestor ?? document);
    expect(host().dataset['expanded']).toBe('false');
  });

  it('leaves an esc to the leader and to a dialog opened over it', () => {
    renderShell();
    setPanels([NOTES]);
    leader('e');
    press({ key: ' ', ctrlKey: true });
    press({ key: 'Escape' });
    expect(host().dataset['expanded']).toBe('true');

    leader('k');
    const search = screen.getByPlaceholderText('sessions and actions…');
    press({ key: 'Escape' }, search);
    expect(useShellStore.getState().dialog).toBe('none');
    expect(host().dataset['expanded']).toBe('true');
  });

  it('ends when another session becomes active, when its panel is removed and when the dock is hidden', () => {
    renderShell();
    setPanels([NOTES, panel({ panelId: 'other', sid: 's2', title: 'Other' })]);
    leader('e');
    expect(host().dataset['expanded']).toBe('true');
    leader('2');
    expect(usePanelExpand.getState().expanded).toBeNull();
    leader('1');
    expect(host().dataset['expanded']).toBe('false');

    leader('e');
    expect(host().dataset['expanded']).toBe('true');
    setPanels([panel({ panelId: 'other', sid: 's2', title: 'Other' })]);
    expect(usePanelExpand.getState().expanded).toBeNull();
    setPanels([NOTES]);
    expect(host().dataset['expanded']).toBe('false');

    leader('e');
    expect(host().dataset['expanded']).toBe('true');
    leader('i');
    expect(usePanelExpand.getState().expanded).toBeNull();
    leader('i');
    expect(host().dataset['expanded']).toBe('false');
  });

  it('keeps the expansion out of the saved layout', async () => {
    vi.useFakeTimers();
    try {
      const { sentOf } = renderShell();
      setPanels([NOTES]);
      expect(useShellStore.getState().ui.context).toBe(true);
      await vi.advanceTimersByTimeAsync(1000);
      const before = sentOf('layout.save').at(-1);
      expect(before?.json['ui']).toMatchObject({ context: true });

      leader('e');
      expect(host().dataset['expanded']).toBe('true');
      await vi.advanceTimersByTimeAsync(1000);
      // Focus on Close makes the context group dockview's active one, as a click in the dock does.
      const after = sentOf('layout.save').at(-1);
      expect(after?.json['ui']).toEqual(before?.json['ui']);
      const grid = (save: typeof after): unknown => (save?.json['dockview'] as { grid?: unknown } | undefined)?.grid;
      expect(grid(after)).toEqual(grid(before));
      expect(JSON.stringify(after)).not.toMatch(/expand/i);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is in the palette as "Expand panel"', () => {
    renderShell();
    setPanels([NOTES]);
    leader('k');
    fireEvent.change(screen.getByPlaceholderText('sessions and actions…'), { target: { value: 'Expand panel' } });
    expect(screen.getByRole('option', { name: /Expand panel/ })).toBeTruthy();
    for (const title of ['Diff: uncommitted changes', 'Diff: branch changes']) {
      fireEvent.change(screen.getByPlaceholderText('sessions and actions…'), { target: { value: title } });
      expect(screen.getByRole('option', { name: new RegExp(title) })).toBeTruthy();
    }
  });
});
