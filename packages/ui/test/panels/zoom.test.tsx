import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MermaidPanel, setMermaidLoader, type MermaidRenderer } from '../../src/panels';
import { StackPanel } from '../../src/panels/kinds';

/** jsdom lays nothing out: the viewport's size is the test's, and so are resize notices. */
let width = 1000;
const observers = new Set<() => void>();

class FakeResizeObserver {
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
}

function resize(next: number): void {
  width = next;
  act(() => {
    for (const notify of observers) notify();
  });
}

function loader(svgOf: (code: string) => string): () => Promise<MermaidRenderer> {
  return async () => ({
    initialize: () => undefined,
    parse: async () => true,
    render: async (_id, text) => ({ svg: svgOf(text) }),
  });
}

const WIDE = (code: string): string =>
  `<svg viewBox="0 0 2000 1000" width="100%" style="max-width: 2000px;"><text>${code}</text></svg>`;

const descriptors = {
  clientWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth'),
  clientHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight'),
};

beforeEach(() => {
  width = 1000;
  observers.clear();
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('diagram-viewport') ? width : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('diagram-viewport') ? 600 : 0;
    },
  });
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  setMermaidLoader(loader(WIDE));
});

afterEach(() => {
  cleanup();
  setMermaidLoader(null);
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (descriptor !== undefined) Object.defineProperty(HTMLElement.prototype, key, descriptor);
  }
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
});

async function diagram(code = 'graph TD; A-->B', expanded = false) {
  const view = render(<MermaidPanel panelId="arch" sid="s1" content={code} expanded={expanded} />);
  await screen.findByTestId('diagram-zoom');
  return view;
}

const percent = (): string => screen.getByTestId('diagram-scale').textContent ?? '';
const drawing = (): SVGSVGElement => screen.getByTestId('mermaid-svg').querySelector('svg') as SVGSVGElement;
const viewport = (): HTMLElement => screen.getByTestId('diagram-viewport');
const fitted = (): boolean => screen.getByRole('button', { name: 'Fit' }).getAttribute('aria-pressed') === 'true';

function wheel(init: WheelEventInit): WheelEvent {
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
  act(() => {
    viewport().dispatchEvent(event);
  });
  return event;
}

describe('diagram zoom (C6 4.2.0, F40)', () => {
  it('opens fitted to the width, and never above the natural size', async () => {
    await diagram();
    expect(percent()).toBe('50%');
    expect(fitted()).toBe(true);
    // The drawing itself is resized: an SVG at the scaled size, no bitmap, no transform.
    expect(drawing().style.width).toBe('998px');
    expect(drawing().style.height).toBe('499px');
    expect(drawing().style.maxWidth).toBe('none');
    cleanup();

    setMermaidLoader(loader(() => '<svg viewBox="0 0 400 200" width="100%"></svg>'));
    await diagram();
    expect(percent()).toBe('100%');
    expect(drawing().style.width).toBe('400px');
  });

  it('steps with the buttons about the middle, and Fit goes back', async () => {
    await diagram();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(percent()).toBe('62%');
    expect(fitted()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(percent()).toBe('40%');
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }));
    expect(percent()).toBe('50%');
    expect(fitted()).toBe(true);
  });

  it('zooms at the pointer on ctrl or cmd and a wheel, and leaves a plain wheel to scroll', async () => {
    await diagram();
    const plain = wheel({ deltaY: 120, clientX: 300, clientY: 200 });
    expect(plain.defaultPrevented).toBe(false);
    expect(percent()).toBe('50%');

    const before = 998 / 2000;
    const zoomed = wheel({ deltaY: -100, ctrlKey: true, clientX: 300, clientY: 200 });
    expect(zoomed.defaultPrevented).toBe(true);
    const after = before * Math.exp(1);
    expect(percent()).toBe(`${Math.round(after * 100)}%`);
    // The point under the pointer stays under it.
    expect((viewport().scrollLeft + 300) / after).toBeCloseTo(300 / before, 5);
    expect((viewport().scrollTop + 200) / after).toBeCloseTo(200 / before, 5);

    const pinchOut = wheel({ deltaY: 30, metaKey: true, clientX: 300, clientY: 200 });
    expect(pinchOut.defaultPrevented).toBe(true);
    expect(percent()).toBe(`${Math.round(after * Math.exp(-0.3) * 100)}%`);
  });

  it('adds up wheel steps that arrive before the next render, as a pinch sends them', async () => {
    await diagram();
    const before = 998 / 2000;
    act(() => {
      for (let i = 0; i < 4; i += 1) {
        viewport().dispatchEvent(
          new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -10, clientX: 300, clientY: 200 }),
        );
      }
    });
    const after = before * Math.exp(0.4);
    expect(percent()).toBe(`${Math.round(after * 100)}%`);
    expect((viewport().scrollLeft + 300) / after).toBeCloseTo(300 / before, 5);
  });

  it('zooms with a two-finger pinch about its middle, and one finger pans again after', async () => {
    await diagram();
    const before = 998 / 2000;
    fireEvent.pointerDown(drawing(), { button: 0, pointerId: 1, clientX: 200, clientY: 200 });
    fireEvent.pointerDown(drawing(), { button: 0, pointerId: 2, clientX: 300, clientY: 200 });
    fireEvent.pointerMove(viewport(), { pointerId: 2, clientX: 300, clientY: 200 });
    fireEvent.pointerMove(viewport(), { pointerId: 2, clientX: 400, clientY: 200 });
    expect(percent()).toBe(`${Math.round(before * 2 * 100)}%`);
    // The middle at the last move, (300, 200), stays put.
    expect((viewport().scrollLeft + 300) / (before * 2)).toBeCloseTo(300 / before, 5);
    expect(viewport().scrollTop).toBeCloseTo(200, 5);
    expect(fitted()).toBe(false);

    fireEvent.pointerUp(viewport(), { pointerId: 2 });
    fireEvent.pointerUp(viewport(), { pointerId: 1 });
    const left = viewport().scrollLeft;
    fireEvent.pointerDown(drawing(), { button: 0, pointerId: 3, clientX: 400, clientY: 300 });
    fireEvent.pointerMove(viewport(), { pointerId: 3, clientX: 350, clientY: 300 });
    expect(viewport().scrollLeft).toBe(left + 50);
    expect(percent()).toBe(`${Math.round(before * 2 * 100)}%`);
  });

  it('keeps to 10% .. 400%', async () => {
    await diagram();
    wheel({ deltaY: -5000, ctrlKey: true, clientX: 0, clientY: 0 });
    expect(percent()).toBe('400%');
    expect(screen.getByRole('button', { name: 'Zoom in' }).hasAttribute('disabled')).toBe(true);
    expect(drawing().style.width).toBe('8000px');
    wheel({ deltaY: 5000, ctrlKey: true, clientX: 0, clientY: 0 });
    expect(percent()).toBe('10%');
    expect(screen.getByRole('button', { name: 'Zoom out' }).hasAttribute('disabled')).toBe(true);
  });

  it('pans on a drag of the drawing, never from the scrollbar, and a double click fits again', async () => {
    await diagram();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    viewport().scrollLeft = 100;
    viewport().scrollTop = 50;
    fireEvent.pointerDown(drawing(), { button: 0, pointerId: 1, clientX: 400, clientY: 300 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 360, clientY: 270 });
    expect([viewport().scrollLeft, viewport().scrollTop]).toEqual([140, 80]);
    fireEvent.pointerUp(viewport(), { pointerId: 1 });
    fireEvent.pointerMove(viewport(), { pointerId: 1, clientX: 0, clientY: 0 });
    expect([viewport().scrollLeft, viewport().scrollTop]).toEqual([140, 80]);

    fireEvent.pointerDown(viewport(), { button: 0, pointerId: 2, clientX: 400, clientY: 300 });
    fireEvent.pointerMove(viewport(), { pointerId: 2, clientX: 0, clientY: 0 });
    expect([viewport().scrollLeft, viewport().scrollTop]).toEqual([140, 80]);
    fireEvent.pointerUp(viewport(), { pointerId: 2 });

    fireEvent.doubleClick(drawing());
    expect(fitted()).toBe(true);
    expect(percent()).toBe('50%');
    expect([viewport().scrollLeft, viewport().scrollTop]).toEqual([0, 0]);
  });

  it('stays fitted when the width changes, and keeps a zoom when it does', async () => {
    await diagram();
    resize(500);
    expect(percent()).toBe('25%');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(percent()).toBe('31%');
    resize(1600);
    expect(percent()).toBe('31%');
  });

  it('refits when the panel is expanded, and keeps a zoom across it', async () => {
    const view = await diagram();
    expect(percent()).toBe('50%');
    // Expanded before any observer reported the new width.
    width = 1600;
    view.rerender(<MermaidPanel panelId="arch" sid="s1" content="graph TD; A-->B" expanded />);
    expect(percent()).toBe('80%');

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(percent()).toBe('100%');
    width = 1000;
    view.rerender(<MermaidPanel panelId="arch" sid="s1" content="graph TD; A-->B" expanded={false} />);
    expect(percent()).toBe('100%');
  });

  it('goes back to fit for a new diagram source', async () => {
    const view = await diagram();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(fitted()).toBe(false);
    view.rerender(<MermaidPanel panelId="arch" sid="s1" content="graph TD; A-->C" />);
    await screen.findByText('graph TD; A-->C');
    expect(fitted()).toBe(true);
    expect(percent()).toBe('50%');
  });

  it('is the mermaid kind only: a diagram inside a stack has no zoom', async () => {
    render(<StackPanel panelId="st" sid="s1" content={{ items: [{ type: 'mermaid', src: 'graph TD; A-->B' }] }} />);
    await screen.findByTestId('mermaid-svg');
    expect(screen.queryByTestId('diagram-zoom')).toBeNull();
  });
});
