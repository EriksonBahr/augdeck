import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  parseServerMessage,
  type CanvasDesign,
  type CanvasPage,
  type ClientData,
  type ClientMessage,
  type PanelContent,
  type ServerMessageType,
} from '@augdeck/shared';
import { usePanelExpand } from '../../../src/panels/expand';
import { CanvasPanel } from '../../../src/panels/kinds/canvas';
import { fit } from '../../../src/panels/kinds/canvas/camera';
import { GAP, ROW_GAP } from '../../../src/panels/kinds/canvas/layout';
import { makeSession } from '../../../src/shell/__fixtures__/fakeServices';
import { useAugDeckStore } from '../../../src/state';
import * as store from '../../../src/state/store';
import { makePanel, renderHost, resetPanels, setPanels, upsert } from '../harness';

const VIEW = { w: 1000, h: 700 };
const KIT = { file: 'kit.css', css: 'h1{color:red}' };

function page(file: string, title: string, body: string, root = 'data-w="390" data-h="844"', link = true): CanvasPage {
  const head = `<title>${title}</title>${link ? '<link rel="stylesheet" href="kit.css">' : ''}`;
  return { file, html: `<!doctype html><html ${root}><head>${head}</head><body>${body}</body></html>` };
}

const CART = page('01-cart.html', 'Cart', '<h1>Cart</h1><a href="02-pay.html">Pay</a>', 'data-w="390" data-h="844" data-knob-theme="light|dark"');
const PAY = page('02-pay.html', 'Payment', '<h1>Pay</h1>', 'data-w="390" data-h="844" data-knob-theme="light|dark"');
const DECLINED = page('errors/01-declined.html', 'Declined', '<p>Declined</p>', 'data-w="390" data-h="600"', false);
const PAGES = [CART, PAY, DECLINED];
const IDS = PAGES.map((p) => p.file);

function content(pages = PAGES, more: Partial<PanelContent['canvas']> = {}): PanelContent['canvas'] {
  return { path: '/work/app/design/checkout', draft: false, html: '', pages, styles: [KIT], ...more };
}

const view = (more: Partial<PanelContent['canvas']> = {}, pages = PAGES) => <CanvasPanel panelId="design" sid="s1" content={content(pages, more)} />;

function frameOf(board: string): HTMLIFrameElement {
  const element = document.querySelector(`[data-board="${board}"] iframe`);
  if (!(element instanceof HTMLIFrameElement)) throw new Error(`no frame for ${board}`);
  return element;
}
const boardOf = (id: string): HTMLElement => document.querySelector(`[data-testid="canvas-board"][data-board="${id}"]`) as HTMLElement;

function postFrom(source: Window | null, data: unknown): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data, origin: 'null', source }));
  });
}

function loadAll(ids = IDS): Map<string, ReturnType<typeof vi.fn>> {
  const spies = new Map<string, ReturnType<typeof vi.fn>>();
  for (const id of ids) {
    const frame = frameOf(id);
    const spy = vi.fn();
    (frame.contentWindow as Window).postMessage = spy as unknown as Window['postMessage'];
    fireEvent.load(frame);
    spy.mockClear();
    spies.set(id, spy);
  }
  return spies;
}

const transform = (): string => (screen.getByTestId('canvas-layer') as HTMLElement).style.transform;

let sentRaw: string[] = [];
function sent(t: ClientMessage['t']): ClientMessage[] {
  return sentRaw.map((raw) => JSON.parse(raw) as ClientMessage).filter((m) => m.t === t);
}
function lastData<T extends 'canvas.send' | 'canvas.save' | 'canvas.list' | 'canvas.open'>(t: T): ClientData[T] {
  const message = sent(t).at(-1);
  if (message === undefined) throw new Error(`no ${t} was sent`);
  return message.data as ClientData[T];
}
function reply(t: ServerMessageType, data: Record<string, unknown>): void {
  const parsed = parseServerMessage(JSON.stringify({ v: 1, seq: 1, ts: 1, t, data }));
  if (!parsed.ok) throw new Error(parsed.error);
  act(() => useAugDeckStore.getState().apply(parsed.value));
}
function listed(designs: CanvasDesign[]): void {
  reply('canvas.list.ok', { reqId: lastData('canvas.list').reqId, designs });
}

const SHOWN: CanvasDesign = { name: 'checkout', path: 'design/checkout', folder: true };
const OTHER: CanvasDesign = { name: 'onboarding.html', path: 'design/onboarding.html', folder: false };
const THIRD: CanvasDesign = { name: 'settings', path: 'design/settings', folder: true };

const designsButton = (): HTMLElement | null => screen.queryByRole('button', { name: 'Designs' });
const menu = (): HTMLElement | null => screen.queryByRole('menu', { name: 'Designs' });

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('canvas-viewport') ? VIEW.w : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('canvas-viewport') ? VIEW.h : 0;
  });
  sentRaw = [];
  vi.spyOn(store, 'getClient').mockReturnValue({
    send: (t: string, data: unknown) => sentRaw.push(JSON.stringify({ t, data })),
  } as unknown as ReturnType<typeof store.getClient>);
  act(() => useAugDeckStore.setState({ sessions: new Map([['s1', makeSession({ sid: 's1', cwd: '/work/app' })]]) }));
});

afterEach(() => {
  act(() => resetPanels());
  cleanup();
  vi.restoreAllMocks();
});

describe('canvas folder · boards', () => {
  it('three pages and one section: three boards in two rows, the section titled above its first board', () => {
    render(view());
    const boards = screen.getAllByTestId('canvas-board');
    expect(boards.map((b) => b.getAttribute('data-board'))).toEqual(IDS);
    expect(boards.map((b) => b.querySelector('.canvas-board-title')?.textContent)).toEqual(['Cart', 'Payment', 'Declined']);
    expect(boards.map((b) => [b.style.left, b.style.top])).toEqual([
      ['0px', '0px'],
      [`${390 + GAP}px`, '0px'],
      ['0px', `${844 + ROW_GAP}px`],
    ]);
    expect(screen.getAllByTestId('canvas-section').map((s) => s.textContent)).toEqual(['errors']);
    expect(within(boardOf(DECLINED.file)).getByTestId('canvas-section')).toBeTruthy();
  });

  it('a page is its own caged frame: the cage first, then the runtime, then the whole page with its stylesheet in place', () => {
    render(view());
    const doc = frameOf(CART.file).getAttribute('srcdoc') ?? '';
    expect(doc.indexOf("default-src 'none'")).toBeGreaterThan(0);
    expect(doc.indexOf("default-src 'none'")).toBeLessThan(doc.indexOf('canvas:patch'));
    expect(doc.indexOf('canvas:patch')).toBeLessThan(doc.indexOf('<body><html'));
    expect(doc).toContain('<style data-augdeck-link="kit.css">h1{color:red}</style>');
    expect(doc).not.toContain('<link');
    expect(frameOf(DECLINED.file).getAttribute('srcdoc')).not.toContain('h1{color:red}');
  });

  it('the file knob drives the pages that declare it, from the toolbar; the others do not see it', () => {
    render(view({}, [...PAGES, page('03-done.html', 'Done', 'ok', 'data-knob-theme="light|dark"')]));
    const spies = loadAll([...IDS, '03-done.html']);
    const knob = within(screen.getByRole('toolbar', { name: 'Canvas' })).getByRole('radio', { name: 'dark' });
    fireEvent.click(knob);
    for (const id of [CART.file, PAY.file, '03-done.html']) {
      expect(spies.get(id)).toHaveBeenCalledWith({ type: 'canvas:knob', name: 'theme', value: 'dark' }, '*');
    }
    expect(spies.get(DECLINED.file)).not.toHaveBeenCalled();
  });
});

describe('canvas folder · live update', () => {
  it('an edit of one page patches that board alone; the others get nothing and keep their frame', () => {
    const rendered = render(view());
    const spies = loadAll();
    const frames = IDS.map(frameOf);
    const docs = frames.map((f) => f.getAttribute('srcdoc'));
    const edited = { ...PAY, html: PAY.html.replace('<h1>Pay</h1>', '<h1>Pay now</h1>') };
    rendered.rerender(view({}, [CART, edited, DECLINED]));
    expect(IDS.map(frameOf)).toEqual(frames);
    expect(IDS.map((id) => frameOf(id).getAttribute('srcdoc'))).toEqual(docs);
    expect(spies.get(CART.file)).not.toHaveBeenCalled();
    expect(spies.get(DECLINED.file)).not.toHaveBeenCalled();
    const messages = spies.get(PAY.file)?.mock.calls.map(([m]) => (m as { type: string }).type);
    expect(messages?.[0]).toBe('canvas:patch');
  });

  it('a page added or removed adds or removes its board; the others are not touched', () => {
    const rendered = render(view());
    const spies = loadAll();
    const frames = IDS.map(frameOf);
    rendered.rerender(view({}, [...PAGES, page('errors/02-expired.html', 'Expired', '<p>Expired</p>')]));
    expect(screen.getAllByTestId('canvas-board')).toHaveLength(4);
    expect(boardOf('errors/02-expired.html').style.left).toBe(`${390 + GAP}px`);
    rendered.rerender(view({}, [CART, DECLINED]));
    expect(screen.getAllByTestId('canvas-board').map((b) => b.getAttribute('data-board'))).toEqual([CART.file, DECLINED.file]);
    expect([frameOf(CART.file), frameOf(DECLINED.file)]).toEqual([frames[0], frames[2]]);
    for (const spy of spies.values()) expect(spy).not.toHaveBeenCalled();
  });

  it('a changed stylesheet reaches the pages that link it as styles, without a restart', () => {
    const rendered = render(view());
    const spies = loadAll();
    const frames = IDS.map(frameOf);
    rendered.rerender(<CanvasPanel panelId="design" sid="s1" content={{ ...content(), styles: [{ ...KIT, css: 'h1{color:blue}' }] }} />);
    expect(IDS.map(frameOf)).toEqual(frames);
    for (const id of [CART.file, PAY.file]) {
      expect(spies.get(id)).toHaveBeenCalledTimes(1);
      expect(spies.get(id)).toHaveBeenCalledWith({ type: 'canvas:styles', css: '', sheets: { 'kit.css': 'h1{color:blue}' } }, '*');
    }
    expect(spies.get(DECLINED.file)).not.toHaveBeenCalled();
  });
});

describe('canvas folder · links', () => {
  it('a relative link fits the camera to that page and is a step; a fragment, a page it lacks or a remote href do nothing', () => {
    render(view());
    loadAll();
    const before = transform();
    for (const href of ['#top', '03-gone.html', 'https://example.com/02-pay.html', '../02-pay.html']) {
      postFrom(frameOf(CART.file).contentWindow, { type: 'canvas:link', href });
    }
    expect(transform()).toBe(before);
    postFrom(frameOf(DECLINED.file).contentWindow, { type: 'canvas:link', href: '../02-pay.html?from=declined#top' });
    const camera = fit({ x: 390 + GAP, y: 0, w: 390, h: 844 }, VIEW);
    expect(transform()).toBe(`translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`);

    fireEvent.click(screen.getByTestId('canvas-comment'));
    postFrom(frameOf(PAY.file).contentWindow, { type: 'canvas:picked', rect: null });
    fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'Shorter.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add comment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 comment' }));
    expect(lastData('canvas.send').comments[0]?.trail).toEqual(['open board "02-pay.html"']);
  });
});

describe('canvas folder · comments, notes, save', () => {
  it('a comment names the page file; the pending list shows the page title', () => {
    render(view());
    loadAll();
    fireEvent.click(screen.getByTestId('canvas-comment'));
    postFrom(frameOf(DECLINED.file).contentWindow, { type: 'canvas:picked', tag: '<p>', text: 'Declined', rect: { x: 1, y: 2, w: 3, h: 4 } });
    expect(screen.getByTestId('canvas-comment-box').textContent).toContain('Declined');
    fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'Say why.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add comment' }));
    const item = screen.getByTestId('canvas-comment-item');
    expect(item.textContent).toContain('Declined');
    expect(item.textContent).not.toContain('errors/');
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 comment' }));
    expect(lastData('canvas.send').comments).toEqual([
      { board: 'errors/01-declined.html', target: { tag: '<p>', text: 'Declined' }, body: 'Say why.' },
    ]);
  });

  it("the daemon's notes join the parser's problems in the one notice", () => {
    render(view({ notes: ['kit2.css: not found; left out'] }, [...PAGES, page('bad.html', 'Bad', '', 'data-w="9"')]));
    const notice = screen.getByTestId('canvas-notice').textContent ?? '';
    expect(notice).toContain('kit2.css: not found; left out');
    expect(notice).toContain('page "bad.html": data-w "9"');
  });

  it('a gone folder says so over the last render', () => {
    const rendered = render(view());
    rendered.rerender(view({ problem: 'missing' }, []));
    expect(screen.getAllByTestId('canvas-board')).toHaveLength(3);
    expect(screen.getByTestId('canvas-notice').textContent).toContain('The folder is gone');
  });

  it('a draft folder saves with the same button; saved, it reads design/<folder>', () => {
    const draft = { path: '/tmp/drafts/checkout', draft: true };
    const rendered = render(view(draft));
    const button = screen.getByRole('button', { name: 'Save to project' });
    expect(button.getAttribute('title')).toContain('folder');
    fireEvent.click(button);
    expect(lastData('canvas.save')).toEqual({ sid: 's1', panelId: 'design', reqId: expect.any(String) });
    rendered.rerender(view({ ...draft, savedTo: '/work/app/design/checkout/', savedHash: 'a'.repeat(64), saved: true }));
    expect(screen.getByTestId('canvas-saved').getAttribute('title')).toBe('design/checkout');
  });
});

describe('canvas · designs menu', () => {
  it('asks on mount; shown only when the list holds a design other than the one shown', () => {
    render(view());
    expect(sent('canvas.list').map((m) => m.data)).toEqual([{ sid: 's1', reqId: expect.any(String) }]);
    expect(designsButton()).toBeNull();
    listed([SHOWN]);
    expect(designsButton()).toBeNull();
    cleanup();
    render(view());
    listed([SHOWN, OTHER]);
    const button = designsButton();
    expect(button).not.toBeNull();
    const zone = screen.getByRole('toolbar', { name: 'Canvas' }).querySelector('[data-zone="view"]');
    expect(zone?.firstElementChild).toBe(button);
  });

  it('asks again after a save succeeds', () => {
    render(view({ path: '/tmp/drafts/checkout', draft: true }));
    listed([]);
    expect(designsButton()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save to project' }));
    reply('canvas.save.ok', { reqId: lastData('canvas.save').reqId, path: 'design/checkout' });
    expect(sent('canvas.list')).toHaveLength(2);
    listed([SHOWN]);
    expect(designsButton()).not.toBeNull();
  });

  it('opens a menu of the designs by name, the shown one marked, asking again; arrows walk; a choice sends canvas.open', () => {
    render(view());
    listed([SHOWN, OTHER, THIRD]);
    const button = designsButton() as HTMLElement;
    fireEvent.click(button);
    expect(sent('canvas.list')).toHaveLength(2);
    const items = within(menu() as HTMLElement).getAllByRole('menuitemradio');
    expect(items.map((i) => [i.textContent, i.getAttribute('aria-checked')])).toEqual([
      ['checkout', 'true'],
      ['onboarding.html', 'false'],
      ['settings', 'false'],
    ]);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0] as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1] as HTMLElement, { key: 'ArrowUp' });
    fireEvent.keyDown(items[0] as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[2]);
    fireEvent.click(items[1] as HTMLElement);
    expect(menu()).toBeNull();
    expect(sent('canvas.open').map((m) => m.data)).toEqual([{ sid: 's1', reqId: expect.any(String), path: 'design/onboarding.html' }]);
  });

  it('the shown design sends nothing; the button closes its own menu', () => {
    render(view());
    listed([SHOWN, OTHER]);
    fireEvent.click(designsButton() as HTMLElement);
    fireEvent.click(within(menu() as HTMLElement).getByRole('menuitemradio', { name: 'checkout' }));
    expect(menu()).toBeNull();
    expect(sent('canvas.open')).toEqual([]);
    const button = designsButton() as HTMLElement;
    fireEvent.click(button);
    fireEvent.mouseDown(button);
    fireEvent.click(button);
    expect(menu()).toBeNull();
  });

  it('a refused open shows its error in the menu', () => {
    render(view());
    listed([SHOWN, OTHER]);
    fireEvent.click(designsButton() as HTMLElement);
    fireEvent.click(within(menu() as HTMLElement).getByRole('menuitemradio', { name: 'onboarding.html' }));
    reply('error', { code: 'not_a_design', msg: 'not_a_design: no board', reqId: lastData('canvas.open').reqId });
    expect(within(menu() as HTMLElement).getByRole('alert').textContent).toContain('no board');
    expect(useAugDeckStore.getState().lastError).toBeNull();
  });

  it('expanded, esc closes the menu first and leaves the panel expanded; the next esc closes the panel', () => {
    setPanels([makePanel({ panelId: 'design', sid: 's1', kind: 'canvas', content: content() })], 's1');
    renderHost();
    act(() => usePanelExpand.getState().open());
    listed([SHOWN, OTHER]);
    const button = designsButton() as HTMLElement;
    act(() => button.focus());
    fireEvent.click(button);
    const item = within(menu() as HTMLElement).getAllByRole('menuitemradio')[0] as HTMLElement;
    fireEvent.keyDown(item, { key: 'Escape', code: 'Escape' });
    expect(menu()).toBeNull();
    expect(screen.getByTestId('panel-host').getAttribute('data-expanded')).toBe('true');
    expect(document.activeElement).toBe(button);
    fireEvent.keyDown(button, { key: 'Escape', code: 'Escape' });
    expect(screen.getByTestId('panel-host').getAttribute('data-expanded')).toBe('false');
  });

  it('the panel that answers canvas.open comes to the front of its dock', () => {
    const notes = makePanel({ panelId: 'notes', sid: 's1' });
    setPanels([makePanel({ panelId: 'design', sid: 's1', kind: 'canvas', content: content() }), notes], 's1');
    renderHost();
    listed([SHOWN, OTHER]);
    fireEvent.click(designsButton() as HTMLElement);
    fireEvent.click(within(menu() as HTMLElement).getByRole('menuitemradio', { name: 'onboarding.html' }));
    const onboarding = makePanel({
      panelId: 'design-onboarding-html',
      sid: 's1',
      kind: 'canvas',
      content: { path: '/work/app/design/onboarding.html', draft: false, html: '<template data-board="a"></template>' },
    });
    upsert(onboarding);
    const selected = (): string | null =>
      document.querySelector('.panel-tab[data-active="true"]')?.getAttribute('data-panel-id') ?? null;
    expect(selected()).toBe('design');
    reply('canvas.open.ok', { reqId: lastData('canvas.open').reqId, panelId: 'design-onboarding-html' });
    expect(selected()).toBe('design-onboarding-html');
    fireEvent.click(screen.getByRole('tab', { name: 'design' }));
    expect(selected()).toBe('design');
  });
});
