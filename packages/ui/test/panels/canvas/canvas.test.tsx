import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CANVAS_COMMENTS_MAX,
  parseServerMessage,
  type ClientData,
  type ClientMessage,
  type PanelContent,
  type ServerMessageType,
} from '@augdeck/shared';
import { MARK_MS } from '../../../src/panels/kinds/canvas/Board';
import { fit } from '../../../src/panels/kinds/canvas/camera';
import { usePanelExpand } from '../../../src/panels/expand';
import { CanvasPanel } from '../../../src/panels/kinds/canvas';
import { GAP } from '../../../src/panels/kinds/canvas/layout';
import { makeSession } from '../../../src/shell/__fixtures__/fakeServices';
import { useAugDeckStore } from '../../../src/state';
import * as store from '../../../src/state/store';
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
  // The store forgets the panel first, so its canvas forgets the viewer's state on unmount.
  act(() => resetPanels());
  cleanup();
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
    fireEvent.click(within(within(board).getByRole('radiogroup', { name: 'state' })).getByRole('radio', { name: 'full' }));
    expect(spies.get('cart')).toHaveBeenCalledWith({ type: 'canvas:knob', name: 'state', value: 'full' }, '*');
    expect(spies.get('pay')).not.toHaveBeenCalled();

    fireEvent.click(within(within(screen.getByRole('toolbar')).getByRole('radiogroup', { name: 'theme' })).getByRole('radio', { name: 'light' }));
    for (const name of ['cart', 'pay', 'done']) {
      expect(spies.get(name)).toHaveBeenCalledWith({ type: 'canvas:knob', name: 'theme', value: 'light' }, '*');
    }
    expect(ws).not.toHaveBeenCalled();

    postFrom(frameOf('cart').contentWindow, { type: 'canvas:restart' });
    expect(frameOf('cart').getAttribute('srcdoc')).toContain('{"knobs":{"theme":"light","state":"full"}}');
  });

  it('the module reaches the daemon only by canvas.send, .save, .list and .open, through the store', () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../src/panels/kinds/canvas');
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f));
    const used = new Set<string>();
    for (const name of files) {
      const text = readFileSync(join(dir, name), 'utf8');
      expect(text).not.toMatch(/getClient|emitPanelAction|fetch\(|WebSocket/);
      for (const match of text.matchAll(/\bactions\.(\w+)/g)) used.add(match[1] ?? '');
    }
    expect([...used].sort()).toEqual(['listCanvas', 'openCanvas', 'saveCanvas', 'sendCanvas']);
  });
});

describe('canvas · camera', () => {
  it('#<board> fits that board; a link anywhere else, or from another window, does nothing', () => {
    renderCanvas(file());
    loadAll();
    const before = transform();
    postFrom(frameOf('cart').contentWindow, { type: 'canvas:link', href: '#nowhere' });
    postFrom(frameOf('cart').contentWindow, { type: 'canvas:link', href: 'pay' });
    expect(transform()).toBe(before);
    postFrom(window, { type: 'canvas:link', href: '#pay' });
    expect(transform()).toBe(before);
    postFrom(frameOf('cart').contentWindow, { type: 'canvas:link', href: '#pay' });
    const camera = fit({ x: 390 + GAP, y: 0, w: 390, h: 844 }, VIEW);
    expect(transform()).toBe(`translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`);
  });

  it('a plain wheel pans; ctrl or cmd with the wheel zooms about the pointer', () => {
    renderCanvas(file());
    const viewport = screen.getByTestId('canvas-viewport');
    fireEvent.click(screen.getByTestId('canvas-zoom'));
    const start = transform();
    fireEvent.wheel(viewport, { deltaX: 10, deltaY: 20 });
    const [x0, y0] = start.match(/-?[\d.]+/g)?.map(Number) ?? [];
    expect(transform()).toBe(`translate(${(x0 ?? 0) - 10}px, ${(y0 ?? 0) - 20}px) scale(1)`);
    fireEvent.wheel(viewport, { deltaY: -50, ctrlKey: true });
    expect(screen.getByTestId('canvas-zoom').textContent).not.toBe('100%');
    fireEvent.wheel(viewport, { deltaY: 50, metaKey: true });
    expect(screen.getByTestId('canvas-zoom').textContent).toBe('100%');
  });

  it('a wheel a board passed up pans or zooms the canvas as if it were over the background', () => {
    renderCanvas(file());
    loadAll();
    fireEvent.click(screen.getByTestId('canvas-zoom'));
    const before = transform();
    postFrom(frameOf('pay').contentWindow, { type: 'canvas:wheel', dx: 0, dy: 30, mode: 0, zoom: false, x: 5, y: 5 });
    expect(transform()).not.toBe(before);
    postFrom(frameOf('pay').contentWindow, { type: 'canvas:wheel', dx: 0, dy: -100, mode: 0, zoom: true, x: 5, y: 5 });
    expect(screen.getByTestId('canvas-zoom').textContent).not.toBe('100%');
  });

  it('−, the percentage, + and then Fit lead the toolbar, drawn as the panel zoom', () => {
    renderCanvas(file());
    const toolbar = screen.getByRole('toolbar', { name: 'Canvas' });
    const group = within(toolbar).getByRole('group', { name: 'Canvas zoom' });
    expect(group.className).toBe('panel-zoom');
    const fitted = fit({ x: 0, y: 0, w: 390 * 2 + GAP, h: 1300 }, VIEW).zoom;
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['−', `${Math.round(fitted * 100)}%`, '+']);
    expect(group.nextElementSibling).toBe(screen.getByTestId('canvas-fit'));
    expect(screen.getByTestId('canvas-zoom').className).toBe('panel-zoom-level');
    expect(within(toolbar).queryByText('100 %')).toBeNull();
  });

  it('− and + go to the next stop from where the wheel left the zoom, about the centre of the view', () => {
    renderCanvas(file());
    fireEvent.click(screen.getByTestId('canvas-zoom'));
    const viewport = screen.getByTestId('canvas-viewport');
    // exp(-0.01 · 47.8) ≈ 0.62
    fireEvent.wheel(viewport, { deltaY: 47.8, ctrlKey: true, clientX: 0, clientY: 0 });
    expect(screen.getByTestId('canvas-zoom').textContent).toBe('62%');
    const centre = { x: VIEW.w / 2, y: VIEW.h / 2 };
    const at = (): { x: number; y: number; zoom: number } => {
      const [, x, y, zoom] = /^translate\((.+)px, (.+)px\) scale\((.+)\)$/.exec(transform()) ?? [];
      return { x: Number(x), y: Number(y), zoom: Number(zoom) };
    };
    const under = (camera: { x: number; y: number; zoom: number }) => ({
      x: (centre.x - camera.x) / camera.zoom,
      y: (centre.y - camera.y) / camera.zoom,
    });
    const before = under(at());

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByTestId('canvas-zoom').textContent).toBe('67%');
    expect(at().zoom).toBe(0.67);
    expect(under(at()).x).toBeCloseTo(before.x);
    expect(under(at()).y).toBeCloseTo(before.y);

    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(screen.getByTestId('canvas-zoom').textContent).toBe('33%');
    expect(under(at()).x).toBeCloseTo(before.x);
  });

  it('− and + are disabled at 5 % and 400 %; the percentage goes back to 100 % about the centre', () => {
    renderCanvas(file());
    const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
    const zoomOut = screen.getByRole('button', { name: 'Zoom out' });
    for (let i = 0; i < 20; i += 1) fireEvent.click(zoomIn);
    expect(screen.getByTestId('canvas-zoom').textContent).toBe('400%');
    expect(zoomIn).toHaveProperty('disabled', true);
    expect(zoomOut).toHaveProperty('disabled', false);
    for (let i = 0; i < 20; i += 1) fireEvent.click(zoomOut);
    expect(screen.getByTestId('canvas-zoom').textContent).toBe('5%');
    expect(zoomOut).toHaveProperty('disabled', true);
    expect(zoomIn).toHaveProperty('disabled', false);

    const reset = screen.getByRole('button', { name: 'Reset zoom (5%)' });
    fireEvent.click(reset);
    expect(screen.getByTestId('canvas-zoom').textContent).toBe('100%');
    expect(reset.getAttribute('aria-label')).toBe('Reset zoom (100%)');
    expect(transform()).toMatch(/scale\(1\)$/);
  });

  it('dragging the background pans', () => {
    renderCanvas(file());
    fireEvent.click(screen.getByTestId('canvas-zoom'));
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
    fireEvent.click(screen.getByTestId('canvas-zoom'));
    fireEvent.wheel(screen.getByTestId('canvas-viewport'), { deltaX: 40, deltaY: 0 });
    fireEvent.click(within(screen.getByRole('toolbar')).getByRole('radio', { name: 'light' }));
    const camera = transform();

    fireEvent.click(screen.getByText('md'));
    expect(view.container.querySelectorAll('iframe')).toHaveLength(0);
    fireEvent.click(screen.getByText('design'));
    expect(view.container.querySelectorAll('iframe')).toHaveLength(3);
    expect(transform()).toBe(camera);
    expect(within(screen.getByRole('toolbar')).getByRole('radio', { name: 'light' }).getAttribute('aria-checked')).toBe('true');
  });
});

describe('canvas · esc', () => {
  function renderExpanded(): void {
    setPanels([makePanel({ panelId: 'design', sid: 's1', kind: 'canvas', content: content(file()) })], 's1');
    renderHost();
    act(() => usePanelExpand.getState().open());
    expect(expanded()).toBe(true);
  }
  const expanded = (): boolean => screen.getByTestId('panel-host').getAttribute('data-expanded') === 'true';
  const escape = (target: Element | null): void => {
    if (target === null) throw new Error('nothing to press esc on');
    fireEvent.keyDown(target, { key: 'Escape', code: 'Escape' });
  };
  const root = (): HTMLElement => screen.getByTestId('panel-canvas');

  // A browser focuses the nearest focusable ancestor of what was pressed; outside the host, that
  // was dockview's container, which the host's esc did not count as its own (e2e @canvas @expand).
  it('a press on nothing focusable in the canvas keeps the focus in it, and esc from there closes', () => {
    renderExpanded();
    expect(root().getAttribute('tabindex')).toBe('-1');
    act(() => root().focus());
    expect(document.activeElement).toBe(root());
    escape(root());
    expect(expanded()).toBe(false);
  });

  it('closes from the toolbar, a knob, the zoom and inside a board', () => {
    renderExpanded();
    escape(screen.getByTestId('canvas-fit'));
    expect(expanded()).toBe(false);

    act(() => usePanelExpand.getState().open());
    escape(within(screen.getByRole('toolbar')).getByRole('radio', { name: 'light' }));
    expect(expanded()).toBe(false);

    act(() => usePanelExpand.getState().open());
    escape(within(boardOf('cart')).getByRole('radio', { name: 'full' }));
    expect(expanded()).toBe(false);

    act(() => usePanelExpand.getState().open());
    fireEvent.click(toggle());
    escape(screen.getByTestId('canvas-strip'));
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    expect(expanded()).toBe(true);
    escape(screen.getByTestId('canvas-strip'));
    expect(expanded()).toBe(false);

    act(() => usePanelExpand.getState().open());
    escape(screen.getByRole('button', { name: 'Zoom in' }));
    expect(expanded()).toBe(false);

    act(() => usePanelExpand.getState().open());
    loadAll();
    postFrom(frameOf('cart').contentWindow, { type: 'canvas:escape' });
    expect(expanded()).toBe(false);
  });

  it('with the comment toggle on, the first esc turns it off and the next closes, from the canvas or a board', () => {
    renderExpanded();
    loadAll();
    fireEvent.click(toggle());
    escape(root());
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    expect(expanded()).toBe(true);
    escape(root());
    expect(expanded()).toBe(false);

    act(() => usePanelExpand.getState().open());
    fireEvent.click(toggle());
    postFrom(frameOf('pay').contentWindow, { type: 'canvas:escape' });
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    expect(expanded()).toBe(true);
    postFrom(frameOf('pay').contentWindow, { type: 'canvas:escape' });
    expect(expanded()).toBe(false);
  });

  it('an open comment box takes the first esc, wherever the focus went since', () => {
    renderExpanded();
    loadAll();
    fireEvent.click(toggle());
    pickIn('cart', { tag: '<h1>', text: 'Cart', rect: null });
    escape(screen.getByRole('textbox', { name: 'Comment' }));
    expect(screen.queryByTestId('canvas-comment-box')).toBeNull();
    expect(expanded()).toBe(true);

    fireEvent.click(toggle());
    pickIn('cart', { tag: '<h1>', text: 'Cart', rect: null });
    act(() => root().focus());
    escape(root());
    expect(screen.queryByTestId('canvas-comment-box')).toBeNull();
    expect(expanded()).toBe(true);
    escape(root());
    expect(expanded()).toBe(false);
  });

  it('in the dock, esc from the canvas turns the comment toggle off', () => {
    renderCanvas(file());
    fireEvent.click(toggle());
    act(() => root().focus());
    escape(root());
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
  });

  it('an esc meant for where the operator types outside the panel stays there', () => {
    renderExpanded();
    const terminal = document.body.appendChild(document.createElement('textarea'));
    act(() => terminal.focus());
    escape(terminal);
    expect(expanded()).toBe(true);
    terminal.remove();
  });
});

let sentRaw: string[] = [];
function sent(t: ClientMessage['t']): ClientMessage[] {
  return sentRaw.map((raw) => JSON.parse(raw) as ClientMessage).filter((m) => m.t === t);
}
function lastData<T extends 'canvas.send' | 'canvas.save'>(t: T): ClientData[T] {
  const message = sent(t).at(-1);
  if (message === undefined) throw new Error(`no ${t} was sent`);
  return message.data as ClientData[T];
}
function reply(t: ServerMessageType, data: Record<string, unknown>): void {
  const parsed = parseServerMessage(JSON.stringify({ v: 1, seq: 1, ts: 1, t, data }));
  if (!parsed.ok) throw new Error(parsed.error);
  act(() => useAugDeckStore.getState().apply(parsed.value));
}
function mockClient(): void {
  sentRaw = [];
  vi.spyOn(store, 'getClient').mockReturnValue({
    send: (t: string, data: unknown) => sentRaw.push(JSON.stringify({ t, data })),
  } as unknown as ReturnType<typeof store.getClient>);
}

const toggle = (): HTMLElement => screen.getByTestId('canvas-comment');
const boardOf = (id: string): HTMLElement => document.querySelector(`[data-testid="canvas-board"][data-board="${id}"]`) as HTMLElement;
function pickIn(board: string, picked: { tag?: string; text?: string; rect: { x: number; y: number; w: number; h: number } | null }): void {
  postFrom(frameOf(board).contentWindow, { type: 'canvas:picked', ...picked });
}
function writeComment(body: string): void {
  fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: body } });
  fireEvent.click(screen.getByRole('button', { name: 'Add comment' }));
}
function commentOnBoard(board: string, body: string): void {
  fireEvent.click(toggle());
  pickIn(board, { rect: null });
  writeComment(body);
}

describe('canvas · comments', () => {
  beforeEach(mockClient);

  it('a comment made mid-flow carries board, element, knobs and trail; Send sends it once and .ok empties it all', () => {
    renderCanvas(file());
    const spies = loadAll();
    const [cart, pay] = [frameOf('cart'), frameOf('pay')];
    fireEvent.click(within(boardOf('cart')).getByRole('radio', { name: 'full' }));
    postFrom(cart.contentWindow, { type: 'canvas:click', text: 'Add to cart' });
    postFrom(cart.contentWindow, { type: 'canvas:link', href: '#pay' });
    postFrom(cart.contentWindow, { type: 'canvas:link', href: '#nowhere' });
    for (const spy of spies.values()) spy.mockClear();

    fireEvent.click(toggle());
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    for (const spy of spies.values()) expect(spy).toHaveBeenCalledWith({ type: 'canvas:pick', on: true }, '*');
    const rect = { x: 10, y: 20, w: 100, h: 30 };
    postFrom(pay.contentWindow, { type: 'canvas:hover', rect });
    expect(within(boardOf('pay')).getByTestId('canvas-hover').style.left).toBe('10px');
    pickIn('pay', { tag: '<button id="pay">', text: 'Pay now', rect });

    for (const spy of spies.values()) {
      expect(spy).toHaveBeenLastCalledWith({ type: 'canvas:pick', on: false }, '*');
      expect(spy.mock.calls.every(([message]) => (message as { type: string }).type === 'canvas:pick')).toBe(true);
    }
    expect([frameOf('cart'), frameOf('pay')]).toEqual([cart, pay]);
    expect(screen.queryByTestId('canvas-hover')).toBeNull();
    const box = screen.getByTestId('canvas-comment-box');
    expect(box.textContent).toContain('Payment');
    expect(box.textContent).toContain('<button id="pay">');
    expect(box.textContent).toContain('Pay now');

    writeComment('  Make it green.  ');
    expect(screen.queryByTestId('canvas-comment-box')).toBeNull();
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    const pin = within(boardOf('pay')).getByTestId('canvas-pin');
    expect([pin.textContent, pin.style.left, pin.style.top]).toEqual(['1', '10px', '20px']);
    expect(screen.getByTestId('canvas-comment-item').textContent).toContain('Make it green.');
    expect(sent('canvas.send')).toEqual([]);

    const send = screen.getByRole('button', { name: 'Send 1 comment' });
    fireEvent.click(send);
    expect(sent('canvas.send')).toHaveLength(1);
    const data = lastData('canvas.send');
    expect(data).toEqual({
      sid: 's1',
      panelId: 'design',
      reqId: expect.any(String),
      comments: [
        {
          board: 'pay',
          target: { tag: '<button id="pay">', text: 'Pay now' },
          body: 'Make it green.',
          knobs: { theme: 'dark' },
          trail: ['set state=full', 'click "Add to cart"', 'open board "pay"'],
        },
      ],
    });
    expect(send.hasAttribute('disabled')).toBe(true);

    reply('canvas.send.ok', { reqId: data.reqId, count: 1 });
    expect(screen.queryByTestId('canvas-comment-item')).toBeNull();
    expect(screen.queryByTestId('canvas-pin')).toBeNull();

    commentOnBoard('cart', 'Again.');
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 comment' }));
    expect(lastData('canvas.send').comments).toEqual([{ board: 'cart', body: 'Again.', knobs: { theme: 'dark', state: 'full' } }]);
  });

  it('a refusal of the send keeps every comment and says why; sending again works', () => {
    renderCanvas(file());
    loadAll();
    commentOnBoard('cart', 'One.');
    commentOnBoard('pay', 'Two.');
    fireEvent.click(screen.getByRole('button', { name: 'Send 2 comments' }));
    const msg = 'the session is not running: start it and send again';
    reply('error', { code: 'session_not_running', msg, reqId: lastData('canvas.send').reqId });
    expect(screen.getByTestId('canvas-send-refused').textContent).toBe(msg);
    expect(screen.getAllByTestId('canvas-comment-item')).toHaveLength(2);
    expect(useAugDeckStore.getState().lastError).toBeNull();
    const again = screen.getByRole('button', { name: 'Send 2 comments' });
    expect(again.hasAttribute('disabled')).toBe(false);
    fireEvent.click(again);
    expect(sent('canvas.send')).toHaveLength(2);
  });

  it("the board's title picks the whole board; Esc or Cancel adds nothing and turns the toggle off", () => {
    renderCanvas(file());
    const spies = loadAll();
    expect(within(boardOf('cart')).queryByRole('button', { name: 'Cart' })).toBeNull();
    fireEvent.click(toggle());
    fireEvent.click(within(boardOf('cart')).getByRole('button', { name: 'Cart' }));
    expect(spies.get('cart')).toHaveBeenLastCalledWith({ type: 'canvas:pick', on: false }, '*');
    expect(screen.getByTestId('canvas-comment-box').textContent).toContain('whole board');
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Comment' }), { key: 'Escape' });
    expect(screen.queryByTestId('canvas-comment-box')).toBeNull();
    expect(toggle().getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(toggle());
    pickIn('pay', { tag: '<h1>', text: 'Payment', rect: null });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('canvas-comment-item')).toBeNull();
    expect(toggle().getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(toggle());
    fireEvent.keyDown(screen.getByTestId('panel-canvas'), { key: 'Escape' });
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    expect(spies.get('pay')).toHaveBeenLastCalledWith({ type: 'canvas:pick', on: false }, '*');
  });

  it('a pick from any other window is ignored; what a board names is shown as text', () => {
    renderCanvas(file());
    loadAll();
    fireEvent.click(toggle());
    postFrom(window, { type: 'canvas:picked', tag: '<p>', rect: null });
    expect(screen.queryByTestId('canvas-comment-box')).toBeNull();
    pickIn('cart', { tag: '<img src=x onerror="alert(1)">', text: '<b>bold</b>', rect: null });
    const box = screen.getByTestId('canvas-comment-box');
    expect(box.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(box.querySelector('img, b')).toBeNull();
  });

  it('delete takes one comment out and the numbers follow the list', () => {
    renderCanvas(file());
    loadAll();
    commentOnBoard('cart', 'First.');
    commentOnBoard('pay', 'Second.');
    expect(screen.getAllByTestId('canvas-pin').map((p) => p.textContent)).toEqual(['1', '2']);
    fireEvent.click(screen.getByRole('button', { name: 'Delete comment 1' }));
    const items = screen.getAllByTestId('canvas-comment-item');
    expect(items.map((item) => item.textContent?.includes('Second.'))).toEqual([true]);
    expect(within(boardOf('pay')).getByTestId('canvas-pin').textContent).toBe('1');
    expect(screen.getByRole('button', { name: 'Send 1 comment' })).toBeTruthy();
  });

  it('a restart is a step, and a board restarted while picking picks again', () => {
    renderCanvas(file());
    loadAll();
    postFrom(frameOf('cart').contentWindow, { type: 'canvas:restart' });
    fireEvent.click(toggle());
    const fresh = frameOf('cart');
    const spy = vi.fn();
    (fresh.contentWindow as Window).postMessage = spy as unknown as Window['postMessage'];
    fireEvent.load(fresh);
    expect(spy).toHaveBeenCalledWith({ type: 'canvas:pick', on: true }, '*');
    pickIn('cart', { rect: null });
    writeComment('After a restart.');
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 comment' }));
    expect(lastData('canvas.send').comments[0]?.trail).toEqual(['board "cart" restarted']);
  });

  it(`holds up to ${CANVAS_COMMENTS_MAX} comments`, () => {
    renderCanvas(file());
    loadAll();
    for (let i = 0; i < CANVAS_COMMENTS_MAX; i += 1) commentOnBoard('done', `c${i}`);
    expect(screen.getAllByTestId('canvas-comment-item')).toHaveLength(CANVAS_COMMENTS_MAX);
    expect(toggle().hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: `Send ${CANVAS_COMMENTS_MAX} comments` })).toBeTruthy();
  });

  it('comments and the trail stay while the panel is hidden', () => {
    setPanels(
      [
        makePanel({ panelId: 'design', sid: 's1', kind: 'canvas', content: content(file()) }),
        makePanel({ panelId: 'md', sid: 's1', kind: 'markdown', content: '# hi' }),
      ],
      's1',
    );
    renderHost();
    loadAll();
    postFrom(frameOf('cart').contentWindow, { type: 'canvas:click', text: 'Add' });
    commentOnBoard('cart', 'Kept.');
    fireEvent.click(screen.getByText('md'));
    fireEvent.click(screen.getByText('design'));
    expect(screen.getByTestId('canvas-comment-item').textContent).toContain('Kept.');
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 comment' }));
    expect(lastData('canvas.send').comments[0]?.trail).toEqual(['click "Add"']);
  });
});

describe('canvas · save', () => {
  beforeEach(() => {
    mockClient();
    act(() => useAugDeckStore.setState({ sessions: new Map([['s1', makeSession({ sid: 's1', cwd: '/work/app' })]]) }));
  });

  const SAVED = { savedTo: '/work/app/design/checkout.html', savedHash: 'a'.repeat(64), saved: true };

  it('a file in the project shows no save', () => {
    renderCanvas(file(), { draft: false, path: '/work/app/design/checkout.html' });
    expect(screen.queryByTestId('canvas-save')).toBeNull();
    expect(screen.queryByTestId('canvas-saved')).toBeNull();
  });

  it('Save to project sends canvas.save; once saved the project path shows, relative; a later change offers it again', () => {
    const view = renderCanvas(file());
    const button = screen.getByRole('button', { name: 'Save to project' });
    fireEvent.click(button);
    const data = lastData('canvas.save');
    expect(data).toEqual({ sid: 's1', panelId: 'design', reqId: expect.any(String) });
    expect(button.hasAttribute('disabled')).toBe(true);

    view.rerender(<CanvasPanel panelId="design" sid="s1" content={content(file(), SAVED)} />);
    reply('canvas.save.ok', { reqId: data.reqId, path: 'design/checkout.html' });
    expect(screen.getByTestId('canvas-saved').textContent).toBe('Saved');
    expect(screen.getByTestId('canvas-saved').getAttribute('title')).toBe('design/checkout.html');
    expect(screen.queryByRole('button', { name: 'Save to project' })).toBeNull();

    view.rerender(<CanvasPanel panelId="design" sid="s1" content={content(file(PAY, CART), { ...SAVED, saved: false })} />);
    expect(screen.getByRole('button', { name: 'Save to project' }).hasAttribute('disabled')).toBe(false);
  });

  it('a cwd spelled through a symbolic link still shows the saved path as design/<file name>', () => {
    act(() => useAugDeckStore.setState({ sessions: new Map([['s1', makeSession({ sid: 's1', cwd: '/tmp/app' })]]) }));
    renderCanvas(file(), { savedTo: '/private/tmp/app/design/checkout.html', savedHash: 'a'.repeat(64), saved: true });
    expect(screen.getByTestId('canvas-saved').getAttribute('title')).toBe('design/checkout.html');
  });

  it('target_changed asks before force: Keep sends nothing, Overwrite sends force', () => {
    renderCanvas(file());
    fireEvent.click(screen.getByRole('button', { name: 'Save to project' }));
    const msg = 'design/checkout.html was changed since the last save';
    reply('error', { code: 'target_changed', msg, reqId: lastData('canvas.save').reqId });
    expect(screen.getByTestId('canvas-save-refused').textContent).toContain(msg);
    expect(useAugDeckStore.getState().lastError).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByTestId('canvas-save-refused')).toBeNull();
    expect(sent('canvas.save')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Save to project' }));
    reply('error', { code: 'target_changed', msg, reqId: lastData('canvas.save').reqId });
    fireEvent.click(screen.getByRole('button', { name: 'Overwrite' }));
    expect(sent('canvas.save')).toHaveLength(3);
    expect(lastData('canvas.save')).toEqual({ sid: 's1', panelId: 'design', reqId: expect.any(String), force: true });
  });

  it('another refusal shows, and Save stays', () => {
    renderCanvas(file());
    fireEvent.click(screen.getByRole('button', { name: 'Save to project' }));
    const msg = 'the session folder /work/app is gone';
    reply('error', { code: 'write_failed', msg, reqId: lastData('canvas.save').reqId });
    expect(screen.getByTestId('canvas-save-refused').textContent).toBe(msg);
    expect(screen.queryByRole('button', { name: 'Overwrite' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save to project' }).hasAttribute('disabled')).toBe(false);
  });
});
