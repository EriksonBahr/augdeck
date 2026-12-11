import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PanelHost, relativeTime, visiblePanels } from '../../src/panels';
import { useShellStore } from '../../src/shell/shellStore';
import { actions, panelKey, useAugDeckStore } from '../../src/state';
import { makePanel, renderHost, resetPanels, setPanels, tabIds, upsert } from './harness';

beforeEach(resetPanels);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('panel host', () => {
  it('shows nothing when the focused session has no panels', () => {
    setPanels([makePanel({ panelId: 'a', sid: 's2' })], 's1');
    renderHost();
    expect(screen.getByTestId('panel-host-empty').textContent).toBe('no panels');
  });

  // Acceptance 4.
  it('keeps sessions apart and shows pinned panels everywhere', () => {
    const panels = [
      makePanel({ panelId: 'alpha', sid: 's1', title: 'Alpha of A' }),
      makePanel({ panelId: 'beta', sid: 's2', title: 'Beta of B' }),
      makePanel({ panelId: 'plan', sid: 's2', title: 'Pinned plan', pin: true }),
    ];

    setPanels(panels, 's1');
    const view = renderHost();
    expect(tabIds()).toEqual(['alpha', 'plan']);
    expect(screen.queryByText('Beta of B')).toBeNull();

    setPanels(panels, 's2');
    view.rerender(<PanelHost placement="context" />);
    expect(tabIds()).toEqual(['beta', 'plan']);
    expect(screen.queryByText('Alpha of A')).toBeNull();
    expect(screen.getByText('Pinned plan')).toBeTruthy();
    expect(screen.getByLabelText('pinned')).toBeTruthy();
  });

  // Acceptance 5.
  it('leaves no DOM behind for 20 panels of unfocused sessions', () => {
    const hidden = Array.from({ length: 20 }, (_, i) =>
      makePanel({ panelId: `p${i}`, sid: `s${(i % 4) + 2}`, title: `hidden-${i}` }),
    );
    setPanels([...hidden, makePanel({ panelId: 'mine', sid: 's1', title: 'mine' })], 's1');
    const view = renderHost();

    expect(tabIds()).toEqual(['mine']);
    expect(view.container.querySelectorAll('[data-panel-id]')).toHaveLength(2); // tab + body
    for (const panel of hidden) {
      expect(screen.queryByText(panel.title)).toBeNull();
      expect(document.querySelector(`[data-panel-id="${panel.panelId}"]`)).toBeNull();
    }
    expect(document.body.textContent).not.toContain('hidden-');
  });

  // Acceptance 1, DOM half: the same panel_id updates in place, no extra tab, no remount.
  it('updates a panel in place without duplicating its tab or remounting the body', () => {
    const base = makePanel({
      panelId: 'tasks',
      sid: 's1',
      title: 'Tasks',
      kind: 'tasklist',
      content: { tasks: [{ id: 't1', title: 'Convert lockfile', status: 'todo' }] },
    });
    setPanels([base], 's1');
    renderHost();

    const list = screen.getByTestId('panel-tasklist');
    expect(screen.getByText('0/1')).toBeTruthy();

    for (const status of ['doing', 'done'] as const) {
      upsert({
        ...base,
        content: { tasks: [{ id: 't1', title: 'Convert lockfile', status }] },
        updatedAt: base.updatedAt + 1000,
      });
      expect(tabIds()).toEqual(['tasks']);
      expect(screen.getByTestId('panel-tasklist')).toBe(list);
      expect(screen.getByTestId('panel-tasklist').firstElementChild?.getAttribute('data-status')).toBe(
        status,
      );
    }
    expect(screen.getByText('1/1')).toBeTruthy();
  });

  it('switches the mounted body when another tab is selected', () => {
    setPanels(
      [
        makePanel({ panelId: 'one', sid: 's1', title: 'One' }),
        makePanel({ panelId: 'two', sid: 's1', title: 'Two', kind: 'tasklist', content: { tasks: [] } }),
      ],
      's1',
    );
    renderHost();
    expect(screen.getByTestId('panel-body').dataset['panelId']).toBe('one');

    fireEvent.click(screen.getByText('Two'));
    expect(screen.getByTestId('panel-body').dataset['panelId']).toBe('two');
    expect(screen.getByTestId('panel-tasklist')).toBeTruthy();
    expect(screen.queryByTestId('panel-markdown')).toBeNull();
  });

  it('closes a panel through C1 panel.close', () => {
    const close = vi.spyOn(actions, 'closePanel').mockImplementation(() => undefined);
    setPanels([makePanel({ panelId: 'alpha', sid: 's1', title: 'Alpha' })], 's1');
    renderHost();

    fireEvent.click(screen.getByLabelText('Close Alpha'));
    expect(close).toHaveBeenCalledWith('s1', 'alpha');
  });

  it('falls back to the active shell tab while the store has no focus', () => {
    setPanels([makePanel({ panelId: 'alpha', sid: 's1' })], null);
    useShellStore.setState({ activeSid: 's1' });
    renderHost();
    expect(tabIds()).toEqual(['alpha']);
  });

  it('hosts sidebar panels in the context dock', () => {
    setPanels(
      [
        makePanel({ panelId: 'ctx', sid: 's1', placement: 'context' }),
        makePanel({ panelId: 'side', sid: 's1', placement: 'sidebar' }),
      ],
      's1',
    );

    renderHost('context');
    expect(tabIds()).toEqual(['ctx', 'side']);
  });

  it('shows the relative update time of the active panel', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_754_150_460_000);
    setPanels([makePanel({ panelId: 'alpha', sid: 's1' })], 's1');
    renderHost();
    expect(screen.getByTestId('panel-updated').textContent).toBe('1m ago');
  });

  it('renders every kind the contract declares', () => {
    setPanels(
      [
        makePanel({ panelId: 'md', sid: 's1', kind: 'markdown', content: '# hi' }),
        makePanel({
          panelId: 'tbl',
          sid: 's1',
          kind: 'table',
          content: { columns: ['a'], rows: [['1']] },
        }),
        makePanel({ panelId: 'raw', sid: 's1', kind: 'html', content: { html: '<b>x</b>' } }),
      ],
      's1',
    );
    renderHost();

    expect(screen.getByTestId('panel-markdown')).toBeTruthy();
    fireEvent.click(screen.getByText('tbl'));
    expect(screen.getByTestId('panel-table')).toBeTruthy();
    fireEvent.click(screen.getByText('raw'));
    expect(screen.getByTestId('panel-html').getAttribute('sandbox')).toBe('allow-scripts');
  });

  it('reports invalid content instead of breaking the panel', () => {
    setPanels([makePanel({ panelId: 'bad', sid: 's1', kind: 'tasklist', content: 'nope' })], 's1');
    renderHost();
    expect(screen.getByTestId('panel-invalid').textContent).toContain('invalid tasklist content');
  });
});

describe('panel selectors', () => {
  it('keeps store insertion order so an upsert never moves a tab', () => {
    const panels = new Map(
      [
        makePanel({ panelId: 'a', sid: 's1' }),
        makePanel({ panelId: 'b', sid: 's1' }),
        makePanel({ panelId: 'c', sid: 's1' }),
      ].map((panel) => [panelKey(panel.sid, panel.panelId), panel]),
    );
    panels.set(panelKey('s1', 'a'), makePanel({ panelId: 'a', sid: 's1', title: 'updated' }));

    expect(visiblePanels(panels, 's1', 'context', new Set(['s1'])).map((p) => p.panelId)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('hides a pinned panel whose session is not visible (F33: archived)', () => {
    const panels = new Map(
      [
        makePanel({ panelId: 'mine', sid: 's1' }),
        makePanel({ panelId: 'plan', sid: 's2', pin: true }),
        makePanel({ panelId: 'old-plan', sid: 's_archived', pin: true }),
      ].map((panel) => [panelKey(panel.sid, panel.panelId), panel]),
    );
    expect(
      visiblePanels(panels, 's1', 'context', new Set(['s1', 's2'])).map((p) => p.panelId),
    ).toEqual(['mine', 'plan']);
  });

  it('formats relative times', () => {
    const base = 1_754_150_400_000;
    expect(relativeTime(base, base + 900)).toBe('just now');
    expect(relativeTime(base, base + 42_000)).toBe('42s ago');
    expect(relativeTime(base, base + 3 * 60_000)).toBe('3m ago');
    expect(relativeTime(base, base + 5 * 3_600_000)).toBe('5h ago');
    expect(relativeTime(base, base + 3 * 86_400_000)).toBe('3d ago');
  });
});

