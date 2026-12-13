import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAugDeckStore } from '../../src/state';
import { makePanel, renderHost, resetPanels, setPanels } from './harness';

beforeEach(resetPanels);
afterEach(cleanup);

const THREE = [
  makePanel({ panelId: 'tasks', sid: 's1', title: 'Tasks', kind: 'tasklist', content: { items: [] } }),
  makePanel({ panelId: 'notes', sid: 's1', title: 'Notes' }),
  makePanel({ panelId: 'build', sid: 's1', title: 'Build' }),
];

function header(): HTMLElement {
  return document.querySelector('.panel-head') as HTMLElement;
}

describe('context dock header (F44)', () => {
  it('is the panel tab row: the tabs alone in the tablist, age, zoom and Expand after it', () => {
    setPanels(THREE, 's1');
    renderHost();
    const tablist = screen.getByRole('tablist');
    expect(tablist.parentElement).toBe(header());
    expect(within(tablist).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Tasks', 'Notes', 'Build']);
    expect(within(tablist).queryByRole('button', { name: 'Expand panel' })).toBeNull();

    const tools = [...header().children].slice(1).map((el) => el.getAttribute('data-testid') ?? el.getAttribute('aria-label'));
    expect(tools).toEqual(['panel-updated', 'Panel zoom', 'Expand panel']);
  });

  it('marks the active tab for the underline', () => {
    setPanels(THREE, 's1');
    renderHost();
    const active = document.querySelectorAll('.panel-tab-active');
    expect(active).toHaveLength(1);
    expect(active[0]?.getAttribute('data-panel-id')).toBe('tasks');
  });

  it('scrolls its tabs sideways under a plain wheel only when they overflow', () => {
    setPanels(THREE, 's1');
    renderHost();
    const tablist = screen.getByRole('tablist');
    const size = (scrollWidth: number) => {
      Object.defineProperty(tablist, 'scrollWidth', { configurable: true, value: scrollWidth });
      Object.defineProperty(tablist, 'clientWidth', { configurable: true, value: 100 });
    };

    size(100);
    fireEvent.wheel(tablist, { deltaY: 40 });
    expect(tablist.scrollLeft).toBe(0);

    size(300);
    fireEvent.wheel(tablist, { deltaY: 40 });
    expect(tablist.scrollLeft).toBe(40);
    fireEvent.wheel(tablist, { deltaX: 10, deltaY: 40 });
    expect(tablist.scrollLeft).toBe(40);
  });

  it('with no panel reads "Context", and "no panels" under it', () => {
    setPanels([], 's1');
    renderHost();
    expect(header().textContent).toBe('Context');
    expect(screen.queryByRole('tablist')).toBeNull();
    const empty = screen.getByTestId('panel-host-empty');
    expect(empty.textContent).toBe('no panels');
    expect(header().compareDocumentPosition(empty) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says a refused diff under the header, not above it', () => {
    setPanels(THREE, 's1');
    act(() =>
      useAugDeckStore.getState().noteGitDiff('s1', {
        reqId: 'r1',
        scope: 'uncommitted',
        full: [],
        status: 'refused',
        code: 'not_a_repo',
      }),
    );
    renderHost();
    const notice = screen.getByRole('alert');
    expect(header().compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.nextElementSibling?.getAttribute('data-testid')).toBe('panel-body');
  });
});
