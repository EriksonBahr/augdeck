import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PanelContent } from '@augdeck/shared';
import { MARK_MS } from '../../../src/panels/kinds/canvas/Board';
import { fit } from '../../../src/panels/kinds/canvas/camera';
import { CanvasPanel } from '../../../src/panels/kinds/canvas';
import { GAP } from '../../../src/panels/kinds/canvas/layout';
import { makeSession } from '../../../src/shell/__fixtures__/fakeServices';
import { useAugDeckStore } from '../../../src/state';
import { makePanel, renderHost, resetPanels, setPanels } from '../harness';

const VIEW = { w: 1000, h: 700 };

const CART = '<main><h1>Cart</h1><output id="n">0</output></main><script>let n = 0</script>';
const PAY = '<main><h1>Payment</h1><a href="#cart">back</a></main>';

function file(cart = CART, pay = PAY, extra = ''): string {
  return `<!doctype html><html data-knob-theme="dark|light">
<style>main { padding: 8px }</style>
<template data-board="cart" data-title="Cart" data-w="390" data-h="844" data-knob-state="empty|full">${cart}</template>
<template data-board="pay" data-title="Payment" data-w="390" data-h="844">${pay}</template>
<template data-board="done" data-title="Done" data-x="0" data-y="1000" data-w="390" data-h="300"><p>ok</p></template>
${extra}</html>`;
}

function content(html: string, more: Partial<PanelContent['canvas']> = {}): PanelContent['canvas'] {
  return { path: '/tmp/design/checkout.html', draft: true, html, ...more };
}

function frameOf(board: string): HTMLIFrameElement {
  const element = document.querySelector(`[data-board="${board}"] iframe`);
  if (!(element instanceof HTMLIFrameElement)) throw new Error(`no frame for ${board}`);
  return element;
}

/** The frame's window is what the host trusts; a test posts as that window. */
function postFrom(source: Window | null, data: unknown): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data, origin: 'null', source }));
  });
}

/** Each frame loaded, and a spy on what the host sends it. */
function loadAll(): Map<string, ReturnType<typeof vi.fn>> {
  const spies = new Map<string, ReturnType<typeof vi.fn>>();
  for (const board of ['cart', 'pay', 'done']) {
    const frame = frameOf(board);
    const spy = vi.fn();
    (frame.contentWindow as Window).postMessage = spy as unknown as Window['postMessage'];
    fireEvent.load(frame);
    spy.mockClear();
    spies.set(board, spy);
  }
  return spies;
}

function transform(): string {
  return (screen.getByTestId('canvas-layer') as HTMLElement).style.transform;
}

function renderCanvas(html: string, more: Partial<PanelContent['canvas']> = {}) {
  return render(<CanvasPanel panelId="design" sid="s1" content={content(html, more)} />);
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('canvas-viewport') ? VIEW.w : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('canvas-viewport') ? VIEW.h : 0;
  });
});

afterEach(() => {
  cleanup();
  resetPanels();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('canvas · boards', () => {
  it('one board per template, titled, placed as the file says or left to right', () => {
    renderCanvas(file());
    const boards = screen.getAllByTestId('canvas-board');
    expect(boards.map((b) => b.getAttribute('data-board'))).toEqual(['cart', 'pay', 'done']);
    expect(boards.map((b) => b.querySelector('.canvas-board-title')?.textContent)).toEqual(['Cart', 'Payment', 'Done']);
    expect(boards.map((b) => [b.style.left, b.style.top])).toEqual([
      ['0px', '0px'],
      [`${390 + GAP}px`, '0px'],
      ['0px', '1000px'],
    ]);
  });

  it('each board is its own frame in the F17 cage', () => {
    renderCanvas(file());
    for (const frame of screen.getAllByTestId('canvas-frame')) {
      expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
      expect(frame.getAttribute('src')).toBeNull();
      expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'");
    }
    expect(frameOf('cart').getAttribute('srcdoc')).toContain('<body><main><h1>Cart</h1>');
    expect(frameOf('cart').getAttribute('srcdoc')).toContain('main { padding: 8px }');
  });

  it('the first show fits every board', () => {
    renderCanvas(file());
    const all = { x: 0, y: 0, w: 390 * 2 + GAP, h: 1300 };
    const camera = fit(all, VIEW);
    expect(transform()).toBe(`translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`);
  });
});

describe('canvas · live update', () => {
  it('a text change reaches that board as a patch: same frame, no restart, the camera stays', () => {
    const view = renderCanvas(file());
    const spies = loadAll();
    const frame = frameOf('cart');
    const before = transform();
    view.rerender(<CanvasPanel panelId="design" sid="s1" content={content(file(CART.replace('>Cart<', '>Your cart<')))} />);
    expect(frameOf('cart')).toBe(frame);
    expect(spies.get('cart')).toHaveBeenCalledTimes(1);
    expect(spies.get('cart')?.mock.calls[0]?.[0]).toEqual({
      type: 'canvas:patch',
      ops: [{ op: 'data', path: [0, 0, 0], name: '#text', value: 'Your cart' }],
    });
    expect(spies.get('pay')).not.toHaveBeenCalled();
    expect(spies.get('done')).not.toHaveBeenCalled();
    expect(transform()).toBe(before);
  });

  it('a script change restarts that board alone', () => {
    const view = renderCanvas(file());
    const spies = loadAll();
    const cart = frameOf('cart');
    const pay = frameOf('pay');
    view.rerender(<CanvasPanel panelId="design" sid="s1" content={content(file(CART.replace('let n = 0', 'let n = 1')))} />);
    expect(frameOf('cart')).not.toBe(cart);
    expect(frameOf('cart').getAttribute('srcdoc')).toContain('let n = 1');
    expect(frameOf('pay')).toBe(pay);
    expect(spies.get('pay')).not.toHaveBeenCalled();
  });

  it('a board the frame says it can no longer patch is started again', () => {
    renderCanvas(file());
    loadAll();
    const cart = frameOf('cart');
    postFrom(cart.contentWindow, { type: 'canvas:restart' });
    expect(frameOf('cart')).not.toBe(cart);
  });

  it('a board the file no longer has goes away; a new one appears', () => {
    const view = renderCanvas(file());
    const next = file().replace(/<template data-board="done"[^]*?<\/template>/, '<template data-board="new"><p>n</p></template>');
    view.rerender(<CanvasPanel panelId="design" sid="s1" content={content(next)} />);
    expect(screen.getAllByTestId('canvas-board').map((b) => b.getAttribute('data-board'))).toEqual(['cart', 'pay', 'new']);
  });

  it('changed elements are outlined and tagged Claude, then the outline goes', () => {
    vi.useFakeTimers();
    renderCanvas(file());
    loadAll();
    postFrom(frameOf('pay').contentWindow, { type: 'canvas:changed', rects: [{ x: 4, y: 8, w: 100, h: 20 }] });
    const mark = screen.getByTestId('canvas-mark');
    expect(mark.textContent).toBe('Claude');
    expect(mark.closest('[data-board]')?.getAttribute('data-board')).toBe('pay');
    expect([mark.style.left, mark.style.top, mark.style.width]).toEqual(['4px', '8px', '100px']);
    act(() => vi.advanceTimersByTime(MARK_MS));
    expect(screen.queryByTestId('canvas-mark')).toBeNull();
  });
});

describe('canvas · knobs', () => {
  it('a knob reaches only the frames, never the daemon, and survives a restart of the board', () => {
    const ws = vi.spyOn(WebSocket.prototype, 'send');
    renderCanvas(file());
    const spies = loadAll();
    const board = screen.getAllByTestId('canvas-board')[0] as HTMLElement;
    fireEvent.change(board.querySelector('select[aria-label="state"]') as HTMLSelectElement, { target: { value: 'full' } });
    expect(spies.get('cart')).toHaveBeenCalledWith({ type: 'canvas:knob', name: 'state', value: 'full' }, '*');
    expect(spies.get('pay')).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('toolbar').querySelector('select[aria-label="theme"]') as HTMLSelectElement, {
      target: { value: 'light' },
    });
    for (const name of ['cart', 'pay', 'done']) {
      expect(spies.get(name)).toHaveBeenCalledWith({ type: 'canvas:knob', name: 'theme', value: 'light' }, '*');
    }
    expect(ws).not.toHaveBeenCalled();

    postFrom(frameOf('cart').contentWindow, { type: 'canvas:restart' });
    expect(frameOf('cart').getAttribute('srcdoc')).toContain('{"knobs":{"theme":"light","state":"full"}}');
  });

  it('the module holds no way to the daemon', () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../src/panels/kinds/canvas');
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f));
    for (const name of files) {
      expect(readFileSync(join(dir, name), 'utf8')).not.toMatch(/getClient|emitPanelAction|fetch\(/);
    }
  });
});

describe('canvas · camera', () => {
  it('#<board> fits that board; a link anywhere else, or from another window, does nothing', () => {
    renderCanvas(file());
    loadAll();
    const before = transform();
    postFrom(frameOf('cart').contentWindow, { type: 'canvas:link', board: 'nowhere' });
    expect(transform()).toBe(before);
    postFrom(window, { type: 'canvas:link', board: 'pay' });
    expect(transform()).toBe(before);
    postFrom(frameOf('cart').contentWindow, { type: 'canvas:link', board: 'pay' });
    const camera = fit({ x: 390 + GAP, y: 0, w: 390, h: 844 }, VIEW);
    expect(transform()).toBe(`translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`);
  });

  it('a plain wheel pans; ctrl or cmd with the wheel zooms about the pointer', () => {
    renderCanvas(file());
    const viewport = screen.getByTestId('canvas-viewport');
    fireEvent.click(screen.getByTestId('canvas-actual'));
    const start = transform();
    fireEvent.wheel(viewport, { deltaX: 10, deltaY: 20 });
    const [x0, y0] = start.match(/-?[\d.]+/g)?.map(Number) ?? [];
    expect(transform()).toBe(`translate(${(x0 ?? 0) - 10}px, ${(y0 ?? 0) - 20}px) scale(1)`);
    fireEvent.wheel(viewport, { deltaY: -50, ctrlKey: true });
    expect(screen.getByTestId('canvas-zoom').textContent).not.toBe('100 %');
    fireEvent.wheel(viewport, { deltaY: 50, metaKey: true });
    expect(screen.getByTestId('canvas-zoom').textContent).toBe('100 %');
  });

  it('a wheel a board passed up pans or zooms the canvas as if it were over the background', () => {
    renderCanvas(file());
    loadAll();
    fireEvent.click(screen.getByTestId('canvas-actual'));
    const before = transform();
    postFrom(frameOf('pay').contentWindow, { type: 'canvas:wheel', dx: 0, dy: 30, mode: 0, zoom: false, x: 5, y: 5 });
    expect(transform()).not.toBe(before);
    postFrom(frameOf('pay').contentWindow, { type: 'canvas:wheel', dx: 0, dy: -100, mode: 0, zoom: true, x: 5, y: 5 });
    expect(screen.getByTestId('canvas-zoom').textContent).not.toBe('100 %');
  });

  it('dragging the background pans', () => {
    renderCanvas(file());
    fireEvent.click(screen.getByTestId('canvas-actual'));
    const viewport = screen.getByTestId('canvas-viewport');
    const [x0, y0] = transform().match(/-?[\d.]+/g)?.map(Number) ?? [];
    fireEvent.pointerDown(viewport, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    expect(viewport.getAttribute('data-dragging')).toBe('true');
    fireEvent.pointerMove(viewport, { pointerId: 1, clientX: 130, clientY: 90 });
    fireEvent.pointerUp(viewport, { pointerId: 1 });
    expect(transform()).toBe(`translate(${(x0 ?? 0) + 30}px, ${(y0 ?? 0) - 10}px) scale(1)`);
    expect(viewport.getAttribute('data-dragging')).toBe('false');
  });
});

describe('canvas · problems and presence', () => {
  it('a missing file keeps the last render under one notice; writing it again clears it', () => {
    const view = renderCanvas(file());
    view.rerender(<CanvasPanel panelId="design" sid="s1" content={content('', { problem: 'missing' })} />);
    expect(screen.getAllByTestId('canvas-board')).toHaveLength(3);
    expect(screen.getByTestId('canvas-notice').textContent).toContain('The file is gone');
    expect(screen.getByTestId('canvas-notice').textContent).not.toContain('no board');
    view.rerender(<CanvasPanel panelId="design" sid="s1" content={content(file())} />);
    expect(screen.queryByTestId('canvas-notice')).toBeNull();
  });

  it("the parser's problems show in the same notice, over what it could draw", () => {
    renderCanvas(file(CART, PAY, '<template data-board="cart" data-w="9">dup</template>'));
    expect(screen.getAllByTestId('canvas-board')).toHaveLength(4);
    const notice = screen.getByTestId('canvas-notice').textContent ?? '';
    expect(notice).toContain('used twice');
    expect(notice).toContain('data-w "9"');
  });

  it('says the agent is working while its session is working', () => {
    act(() => useAugDeckStore.setState({ sessions: new Map([['s1', makeSession({ sid: 's1', state: 'working' })]]) }));
    const view = renderCanvas(file());
    expect(screen.getByTestId('canvas-presence').textContent).toBe('Claude is working');
    act(() => useAugDeckStore.setState({ sessions: new Map([['s1', makeSession({ sid: 's1', state: 'idle' })]]) }));
    view.rerender(<CanvasPanel panelId="design" sid="s1" content={content(file())} />);
    expect(screen.queryByTestId('canvas-presence')).toBeNull();
  });
});

describe('canvas · lifecycle', () => {
  it('a hidden canvas keeps no frame in the DOM, and its camera and knobs come back with it', () => {
    setPanels(
      [
        makePanel({ panelId: 'design', sid: 's1', kind: 'canvas', content: content(file()) }),
        makePanel({ panelId: 'md', sid: 's1', kind: 'markdown', content: '# hi' }),
      ],
      's1',
    );
    const view = renderHost();
    expect(view.container.querySelectorAll('iframe')).toHaveLength(3);
    fireEvent.click(screen.getByTestId('canvas-actual'));
    fireEvent.wheel(screen.getByTestId('canvas-viewport'), { deltaX: 40, deltaY: 0 });
    fireEvent.change(screen.getByRole('toolbar').querySelector('select') as HTMLSelectElement, { target: { value: 'light' } });
    const camera = transform();

    fireEvent.click(screen.getByText('md'));
    expect(view.container.querySelectorAll('iframe')).toHaveLength(0);
    fireEvent.click(screen.getByText('design'));
    expect(view.container.querySelectorAll('iframe')).toHaveLength(3);
    expect(transform()).toBe(camera);
    expect((screen.getByRole('toolbar').querySelector('select') as HTMLSelectElement).value).toBe('light');
  });
});
