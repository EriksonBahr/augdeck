import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { panelKindSchema, type Panel } from '@augdeck/shared';
import { usePanelExpand } from '../../src/panels';
import { stepZoom, usePanelZoom, ZOOM_STEPS } from '../../src/panels/zoom';
import { panelKey } from '../../src/state';
import { makePanel, renderHost, resetPanels, setPanels } from './harness';

/** C6 4.3.0, as written there. */
const CONTRACT_STEPS = [50, 67, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];

const VIEW = 'augdeck.view(function (s) { return html`<b>${s.done}</b>`; });';
const NOTES = makePanel({ panelId: 'notes', sid: 's1', title: 'Notes' });
const PLAN = makePanel({ panelId: 'plan', sid: 's1', title: 'Plan' });
const COUNTER: Panel = makePanel({
  panelId: 'counter',
  sid: 's1',
  title: 'Counter',
  kind: 'app',
  content: { view: VIEW, state: { done: 1 } },
});

function group(): HTMLElement | null {
  return screen.queryByRole('group', { name: 'Panel zoom' });
}

function button(name: 'Zoom in' | 'Zoom out'): HTMLButtonElement {
  return within(group() as HTMLElement).getByRole('button', { name }) as HTMLButtonElement;
}

function levelButton(): HTMLButtonElement {
  return within(group() as HTMLElement).getByRole('button', { name: /^Reset zoom/ }) as HTMLButtonElement;
}

function level(): string | null {
  return levelButton().textContent;
}

function bodyZoom(): string {
  return screen.getByTestId('panel-body').style.zoom;
}

function expand(): void {
  act(() => usePanelExpand.getState().open());
}

function close(): void {
  act(() => usePanelExpand.getState().close());
}

function host(): HTMLElement {
  return screen.getByTestId('panel-host');
}

beforeEach(() => {
  resetPanels();
  usePanelZoom.setState({ levels: new Map() });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('stepZoom (C6 4.3.0)', () => {
  it('uses the contract steps', () => {
    expect([...ZOOM_STEPS]).toEqual(CONTRACT_STEPS);
  });

  it('moves one step either way from every step and stays put at both ends', () => {
    CONTRACT_STEPS.forEach((step, index) => {
      expect(stepZoom(step, 1)).toBe(CONTRACT_STEPS[index + 1] ?? step);
      expect(stepZoom(step, -1)).toBe(CONTRACT_STEPS[index - 1] ?? step);
    });
    expect(stepZoom(50, -1)).toBe(50);
    expect(stepZoom(300, 1)).toBe(300);
  });
});

describe('panel zoom (F41, C6 4.3.0)', () => {
  it('sits in the header of every kind but mermaid and canvas, in the dock and expanded', () => {
    for (const kind of panelKindSchema.options) {
      setPanels([makePanel({ panelId: `p-${kind}`, sid: 's1', kind, content: {} })], 's1');
      const view = renderHost();
      if (kind === 'mermaid' || kind === 'canvas') {
        expect(group(), kind).toBeNull();
        expand();
        expect(host().dataset['expanded']).toBe('true');
        expect(group(), kind).toBeNull();
      } else {
        expect(group()?.closest('.panel-tabs'), kind).toBeTruthy();
        expand();
        expect(host().dataset['expanded']).toBe('true');
        expect(group()?.closest('.panel-expanded-bar'), kind).toBeTruthy();
      }
      close();
      view.unmount();
    }
  });

  it('steps in and out, goes back to 100% from the percentage, and stops at each end', () => {
    setPanels([NOTES], 's1');
    renderHost();
    expect(level()).toBe('100%');
    expect(bodyZoom()).toBe('');
    expect(button('Zoom in').disabled).toBe(false);
    expect(button('Zoom out').disabled).toBe(false);

    fireEvent.click(button('Zoom in'));
    expect(level()).toBe('110%');
    expect(bodyZoom()).toBe('1.1');
    fireEvent.click(button('Zoom out'));
    fireEvent.click(button('Zoom out'));
    expect(level()).toBe('90%');
    expect(bodyZoom()).toBe('0.9');
    fireEvent.click(levelButton());
    expect(level()).toBe('100%');
    expect(bodyZoom()).toBe('');

    const seen: string[] = [];
    while (!button('Zoom in').disabled) {
      fireEvent.click(button('Zoom in'));
      seen.push(level() ?? '');
    }
    expect(seen).toEqual(['110%', '125%', '150%', '175%', '200%', '250%', '300%']);
    expect(bodyZoom()).toBe('3');
    expect(button('Zoom out').disabled).toBe(false);

    fireEvent.click(levelButton());
    seen.length = 0;
    while (!button('Zoom out').disabled) {
      fireEvent.click(button('Zoom out'));
      seen.push(level() ?? '');
    }
    expect(seen).toEqual(['90%', '80%', '67%', '50%']);
    expect(bodyZoom()).toBe('0.5');
    expect(button('Zoom in').disabled).toBe(false);
  });

  it('scales the body only: the tabs above it keep their size', () => {
    setPanels([NOTES], 's1');
    renderHost();
    fireEvent.click(button('Zoom in'));
    expect(bodyZoom()).toBe('1.1');
    expect(screen.getByTestId('panel-body').style.getPropertyValue('--panel-zoom')).toBe('1.1');
    expect(screen.getByRole('tablist').style.zoom).toBe('');
    expect(host().style.zoom).toBe('');
  });

  it('draws enough rows of a long table when zooming out makes it taller in its own pixels', () => {
    let height = 784;
    const observers = new Set<() => void>();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly notify: () => void;
        constructor(callback: () => void) {
          this.notify = () => callback();
        }
        observe(): void {
          observers.add(this.notify);
        }
        disconnect(): void {
          observers.delete(this.notify);
        }
      },
    );
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('panel-table-scroll') ? height : 0;
    });
    const rows = Array.from({ length: 300 }, (_, i) => [String(i)]);
    setPanels([makePanel({ panelId: 'rows', sid: 's1', kind: 'table', content: { columns: ['id'], rows } })], 's1');
    renderHost();
    const drawn = (): number => document.querySelectorAll('tr[data-row]').length;
    expect(drawn()).toBe(56);

    fireEvent.click(button('Zoom out'));
    fireEvent.click(button('Zoom out'));
    fireEvent.click(button('Zoom out'));
    fireEvent.click(button('Zoom out'));
    expect(bodyZoom()).toBe('0.5');
    height = 1568;
    act(() => {
      for (const notify of observers) notify();
    });
    expect(drawn()).toBe(92);
  });

  it('keeps a level per panel, across tab switches and expanding', () => {
    setPanels([NOTES, PLAN], 's1');
    renderHost();
    fireEvent.click(button('Zoom in'));
    fireEvent.click(button('Zoom in'));
    expect(level()).toBe('125%');

    fireEvent.click(screen.getByRole('tab', { name: 'Plan' }));
    expect(screen.getByTestId('panel-body').dataset['panelId']).toBe('plan');
    expect(level()).toBe('100%');
    expect(bodyZoom()).toBe('');
    fireEvent.click(button('Zoom out'));
    expect(level()).toBe('90%');

    fireEvent.click(screen.getByRole('tab', { name: 'Notes' }));
    expect(level()).toBe('125%');
    expect(bodyZoom()).toBe('1.25');

    expand();
    expect(host().dataset['expanded']).toBe('true');
    expect(level()).toBe('125%');
    expect(bodyZoom()).toBe('1.25');
    fireEvent.click(button('Zoom in'));
    close();
    expect(host().dataset['expanded']).toBe('false');
    expect(level()).toBe('150%');
    expect(bodyZoom()).toBe('1.5');

    fireEvent.click(screen.getByRole('tab', { name: 'Plan' }));
    expect(level()).toBe('90%');
  });

  it('never scales a mermaid or canvas body, whatever the store holds for its key', () => {
    for (const kind of ['mermaid', 'canvas'] as const) {
      setPanels([makePanel({ panelId: 'flow', sid: 's1', kind, content: {} })], 's1');
      act(() => usePanelZoom.setState({ levels: new Map([[panelKey('s1', 'flow'), 200]]) }));
      const view = renderHost();
      expect(group(), kind).toBeNull();
      expect(bodyZoom(), kind).toBe('');
      view.unmount();
    }
  });

  it('rebuilds nothing: the same body, the same app frame and its window', () => {
    setPanels([COUNTER], 's1');
    renderHost();
    const body = screen.getByTestId('panel-body');
    const frame = screen.getByTitle('app panel counter') as HTMLIFrameElement;
    const win = frame.contentWindow as unknown as { kept?: string };
    win.kept = 'app state';

    fireEvent.click(button('Zoom in'));
    fireEvent.click(button('Zoom in'));
    expand();
    fireEvent.click(button('Zoom out'));
    close();
    fireEvent.click(levelButton());
    fireEvent.click(button('Zoom out'));
    expect(bodyZoom()).toBe('0.9');

    expect(screen.getByTestId('panel-body')).toBe(body);
    const after = screen.getByTitle('app panel counter') as HTMLIFrameElement;
    expect(after).toBe(frame);
    expect(after.contentWindow).toBe(win);
    expect((after.contentWindow as unknown as { kept?: string }).kept).toBe('app state');
  });
});
