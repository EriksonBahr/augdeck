import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseServerMessage, type ClientMessage, type PanelContent, type SessionState } from '@augdeck/shared';
import { CanvasPanel } from '../../../src/panels/kinds/canvas';
import { COMPACT_PX, WIDE_PX } from '../../../src/panels/kinds/canvas/Toolbar';
import { makeSession } from '../../../src/shell/__fixtures__/fakeServices';
import { useAugDeckStore } from '../../../src/state';
import * as store from '../../../src/state/store';
import { resetPanels } from '../harness';

const DOCK = 380;
const EXPANDED = 1200;

let toolbarWidth = DOCK;
/** What each knob control measures on screen; jsdom lays nothing out. */
let knobWidth = 0;

/** A file whose root knobs are `fileKnobs` and whose one board has `boardKnobs`. */
function design(fileKnobs = '', boardKnobs = ''): string {
  return `<!doctype html><html ${fileKnobs}>
<template data-board="cart" data-title="Cart" data-w="390" data-h="844" ${boardKnobs}><h1>Cart</h1></template>
</html>`;
}

const TWO_KNOBS = 'data-knob-theme="dark|light" data-knob-size="s|m|l"';

function content(html: string, more: Partial<PanelContent['canvas']> = {}): PanelContent['canvas'] {
  return { path: '/tmp/drafts/checkout.html', draft: true, html, ...more };
}

const SAVED = { savedTo: '/work/app/design/checkout.html', savedHash: 'a'.repeat(64), saved: true };

function renderCanvas(html: string, more: Partial<PanelContent['canvas']> = {}) {
  return render(<CanvasPanel panelId="design" sid="s1" content={content(html, more)} />);
}

function session(state: SessionState): void {
  act(() => useAugDeckStore.setState({ sessions: new Map([['s1', makeSession({ sid: 's1', cwd: '/work/app', state })]]) }));
}

const toolbar = (): HTMLElement => screen.getByRole('toolbar', { name: 'Canvas' });
const firstRow = (): HTMLElement => screen.getByTestId('canvas-toolbar-row');
const zone = (name: 'view' | 'vary' | 'act'): HTMLElement | null => toolbar().querySelector(`[data-zone="${name}"]`);
const variations = (): HTMLElement | null => screen.queryByRole('group', { name: 'Variations' });
const toggle = (): HTMLElement => screen.getByTestId('canvas-comment');

let sentRaw: string[] = [];
function sentSaves(): ClientMessage[] {
  return sentRaw.map((raw) => JSON.parse(raw) as ClientMessage).filter((m) => m.t === 'canvas.save');
}

beforeEach(() => {
  toolbarWidth = DOCK;
  knobWidth = 200;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('canvas-toolbar')) return toolbarWidth;
    return this.classList.contains('canvas-viewport') ? 1000 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('canvas-viewport') ? 700 : 0;
  });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const width = this.classList.contains('canvas-knob') ? knobWidth : 0;
    return { x: 0, y: 0, top: 0, left: 0, bottom: 0, right: width, width, height: 0, toJSON: () => ({}) };
  });
  sentRaw = [];
  vi.spyOn(store, 'getClient').mockReturnValue({
    send: (t: string, data: unknown) => sentRaw.push(JSON.stringify({ t, data })),
  } as unknown as ReturnType<typeof store.getClient>);
  session('idle');
});

afterEach(() => {
  act(() => resetPanels());
  cleanup();
  vi.restoreAllMocks();
});

describe('canvas toolbar · zones', () => {
  it('view on the left holds the zoom group and Fit; act on the right holds Comment, then Save', () => {
    renderCanvas(design());
    const [first, last] = [firstRow().firstElementChild, firstRow().lastElementChild];
    expect(first).toBe(zone('view'));
    expect(last).toBe(zone('act'));
    const view = zone('view') as HTMLElement;
    expect(within(view).getByRole('group', { name: 'Canvas zoom' }).className).toBe('panel-zoom');
    expect(within(view).getByRole('button', { name: 'Fit' })).toBe(screen.getByTestId('canvas-fit'));
    const act = zone('act') as HTMLElement;
    expect([...act.querySelectorAll('button')]).toEqual([toggle(), screen.getByTestId('canvas-save')]);
  });

  it('at dock width the file knobs and the presence take a second row named Variations', () => {
    session('working');
    renderCanvas(design(TWO_KNOBS));
    const vary = variations() as HTMLElement;
    expect(vary).toBe(zone('vary'));
    expect(firstRow().contains(vary)).toBe(false);
    expect(toolbar().contains(vary)).toBe(true);
    expect(within(vary).getAllByRole('radiogroup')).toHaveLength(2);
    expect(vary.lastElementChild).toBe(screen.getByTestId('canvas-presence'));
  });

  it('wide enough for all three zones, Variations sits in the first row between view and act', () => {
    toolbarWidth = EXPANDED;
    session('working');
    renderCanvas(design(TWO_KNOBS));
    expect([...firstRow().children]).toEqual([zone('view'), zone('vary'), zone('act')]);
    expect(within(firstRow()).getByTestId('canvas-presence')).toBeTruthy();
  });

  it('a dock wide enough for its one small knob takes it into the first row', () => {
    toolbarWidth = 520;
    renderCanvas(design('data-knob-theme="dark|light"'));
    expect([...firstRow().children]).toEqual([zone('view'), zone('vary'), zone('act')]);
    expect(screen.getByTestId('canvas-save').textContent).toBe('Save');
  });

  it('wide but with knobs that do not fit beside view and act, Variations keeps its own row', () => {
    toolbarWidth = EXPANDED;
    knobWidth = 700;
    renderCanvas(design(TWO_KNOBS));
    expect(firstRow().contains(variations())).toBe(false);
    expect(variations()).not.toBeNull();
  });

  it('no knob and no work: no Variations row; work with no knob: the row holds the presence alone', () => {
    const view = renderCanvas(design());
    expect(zone('vary')).toBeNull();
    expect(screen.queryByText('Variations')).toBeNull();

    session('working');
    view.rerender(<CanvasPanel panelId="design" sid="s1" content={content(design())} />);
    const vary = zone('vary') as HTMLElement;
    expect([...vary.children]).toEqual([screen.getByTestId('canvas-presence')]);
    expect(screen.getByTestId('canvas-presence').textContent).toBe('Claude is working');
  });

  it("board knobs stay beside the board's title, not in the toolbar", () => {
    renderCanvas(design('', 'data-knob-state="empty|full"'));
    expect(zone('vary')).toBeNull();
    const head = document.querySelector('.canvas-board-head') as HTMLElement;
    expect(within(head).getByRole('radiogroup', { name: 'state' })).toBeTruthy();
  });
});

describe('canvas toolbar · labels by its own width', () => {
  it(`under ${WIDE_PX} px: Save, then Saved with the project path as its tooltip`, () => {
    const view = renderCanvas(design());
    const save = screen.getByTestId('canvas-save');
    expect(save.textContent).toBe('Save');
    expect(screen.getByRole('button', { name: 'Save to project' })).toBe(save);

    view.rerender(<CanvasPanel panelId="design" sid="s1" content={content(design(), SAVED)} />);
    const saved = screen.getByTestId('canvas-saved');
    expect(saved.textContent).toBe('Saved');
    expect(saved.getAttribute('title')).toBe('design/checkout.html');
  });

  it(`from ${WIDE_PX} px: Save to project, then Saved · design/<file>`, () => {
    toolbarWidth = WIDE_PX;
    const view = renderCanvas(design());
    expect(screen.getByTestId('canvas-save').textContent).toBe('Save to project');

    view.rerender(<CanvasPanel panelId="design" sid="s1" content={content(design(), SAVED)} />);
    expect(screen.getByTestId('canvas-saved').textContent).toBe('Saved · design/checkout.html');
  });

  it(`under ${COMPACT_PX} px Fit shows its icon alone and keeps its name; Save keeps its label`, () => {
    toolbarWidth = 300;
    renderCanvas(design());
    expect(toolbar().getAttribute('data-size')).toBe('compact');
    expect(screen.getByRole('button', { name: 'Fit' })).toBe(screen.getByTestId('canvas-fit'));
    expect(screen.getByTestId('canvas-save').textContent).toBe('Save');
  });
});

describe('canvas toolbar · comment toggle and strip', () => {
  it('pressed, it reads Commenting and a polite strip under the first row says how to pick and cancel', () => {
    renderCanvas(design(TWO_KNOBS));
    const strip = screen.getByTestId('canvas-strip');
    expect(strip.getAttribute('role')).toBe('status');
    expect(strip.getAttribute('aria-live')).toBe('polite');
    expect(strip.textContent).toBe('');
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    expect(toggle().textContent).toBe('Comment');

    fireEvent.click(toggle());
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    expect(toggle().textContent).toBe('Commenting');
    expect(strip.textContent).toBe('Click an element or a board title to comment · Esc cancels');
    expect(firstRow().nextElementSibling).toBe(strip);
    expect(firstRow().contains(strip)).toBe(false);

    fireEvent.click(toggle());
    expect(strip.textContent).toBe('');
    expect(toggle().textContent).toBe('Comment');
  });
});

describe('canvas toolbar · knob control', () => {
  it('2 or 3 options are a segmented control; 4 or more a select', () => {
    renderCanvas(design('data-knob-theme="dark|light" data-knob-size="s|m|l" data-knob-step="a|b|c|d"'));
    const vary = variations() as HTMLElement;
    const theme = within(vary).getByRole('radiogroup', { name: 'theme' });
    expect(within(theme).getAllByRole('radio').map((r) => r.textContent)).toEqual(['dark', 'light']);
    expect(within(within(vary).getByRole('radiogroup', { name: 'size' })).getAllByRole('radio')).toHaveLength(3);
    const step = within(vary).getByRole('combobox', { name: 'step' }) as HTMLSelectElement;
    expect(step.tagName).toBe('SELECT');
    expect([...step.options].map((o) => o.value)).toEqual(['a', 'b', 'c', 'd']);
    expect(within(vary).queryByRole('radiogroup', { name: 'step' })).toBeNull();
  });

  it('a click checks an option; one tab stop, the checked one', () => {
    renderCanvas(design(TWO_KNOBS));
    const size = screen.getByRole('radiogroup', { name: 'size' });
    const [s, m, l] = within(size).getAllByRole('radio') as [HTMLElement, HTMLElement, HTMLElement];
    expect([s, m, l].map((r) => [r.getAttribute('aria-checked'), r.tabIndex])).toEqual([
      ['true', 0],
      ['false', -1],
      ['false', -1],
    ]);
    fireEvent.click(m);
    expect([s, m, l].map((r) => [r.getAttribute('aria-checked'), r.tabIndex])).toEqual([
      ['false', -1],
      ['true', 0],
      ['false', -1],
    ]);
  });

  it('arrow keys move the choice and the focus, wrapping at the ends; Home and End jump', () => {
    renderCanvas(design(TWO_KNOBS));
    const size = screen.getByRole('radiogroup', { name: 'size' });
    const radios = within(size).getAllByRole('radio');
    const checked = (): string | undefined => radios.find((r) => r.getAttribute('aria-checked') === 'true')?.textContent ?? undefined;
    act(() => radios[0]?.focus());

    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' });
    expect(checked()).toBe('m');
    expect(document.activeElement).toBe(radios[1]);
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' });
    expect(checked()).toBe('s');
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowLeft' });
    expect(checked()).toBe('l');
    expect(document.activeElement).toBe(radios[2]);
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowUp' });
    expect(checked()).toBe('m');
    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' });
    expect(checked()).toBe('s');
    fireEvent.keyDown(document.activeElement as Element, { key: 'End' });
    expect(checked()).toBe('l');
  });

  it('the select of a long knob changes its value', () => {
    renderCanvas(design('data-knob-step="a|b|c|d"'));
    const step = screen.getByRole('combobox', { name: 'step' }) as HTMLSelectElement;
    fireEvent.change(step, { target: { value: 'c' } });
    expect(step.value).toBe('c');
  });
});

describe('canvas toolbar · draft, saved and target_changed', () => {
  function reply(data: Record<string, unknown>): void {
    const parsed = parseServerMessage(JSON.stringify({ v: 1, seq: 1, ts: 1, t: 'error', data }));
    if (!parsed.ok) throw new Error(parsed.error);
    act(() => useAugDeckStore.getState().apply(parsed.value));
  }
  const lastReqId = (): string => (sentSaves().at(-1)?.data as { reqId: string }).reqId;

  it('a draft has Save as the one primary button; saved, a mark and no button', () => {
    const view = renderCanvas(design(TWO_KNOBS));
    expect([...toolbar().querySelectorAll('.canvas-primary')]).toEqual([screen.getByTestId('canvas-save')]);

    view.rerender(<CanvasPanel panelId="design" sid="s1" content={content(design(TWO_KNOBS), SAVED)} />);
    expect(screen.queryByTestId('canvas-save')).toBeNull();
    expect(toolbar().querySelectorAll('.canvas-primary')).toHaveLength(0);
    expect(within(zone('act') as HTMLElement).getByTestId('canvas-saved')).toBeTruthy();
  });

  it('a file in the project shows neither', () => {
    renderCanvas(design(), { draft: false, path: '/work/app/design/checkout.html' });
    expect(screen.queryByTestId('canvas-save')).toBeNull();
    expect(screen.queryByTestId('canvas-saved')).toBeNull();
  });

  it('the target_changed question and a save error sit under the first row, never in it', () => {
    renderCanvas(design(TWO_KNOBS));
    fireEvent.click(screen.getByTestId('canvas-save'));
    reply({ code: 'target_changed', msg: 'design/checkout.html was changed since the last save', reqId: lastReqId() });
    const question = screen.getByTestId('canvas-save-refused');
    expect(firstRow().contains(question)).toBe(false);
    expect(toolbar().contains(question)).toBe(true);
    expect(within(question).getByRole('button', { name: 'Overwrite' })).toBeTruthy();
    expect(within(question).getByRole('button', { name: 'Keep it' })).toBeTruthy();
    fireEvent.click(within(question).getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByTestId('canvas-save-refused')).toBeNull();

    fireEvent.click(screen.getByTestId('canvas-save'));
    reply({ code: 'write_failed', msg: 'the session folder /work/app is gone', reqId: lastReqId() });
    const error = screen.getByTestId('canvas-save-refused');
    expect(error.getAttribute('role')).toBe('alert');
    expect(firstRow().contains(error)).toBe(false);
    expect(within(error).queryByRole('button')).toBeNull();
  });
});
