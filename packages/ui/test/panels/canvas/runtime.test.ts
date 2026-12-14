import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';
import { boardSrcdoc } from '../../../src/panels/kinds/canvas/frame/document';
import {
  frameMessage,
  knobMessage,
  MARKS_MAX,
  patchMessage,
  pickMessage,
  stylesMessage,
  type HostMessage,
} from '../../../src/panels/kinds/canvas/frame/messages';
import { canvasRuntime } from '../../../src/panels/kinds/canvas/frame/runtime';
import { parseDesign } from '../../../src/panels/kinds/canvas/parse';
import { patchBoard, type PatchOp } from '../../../src/panels/kinds/canvas/patch';
import { HTML_CSP } from '../../../src/panels/kinds/html/wrapper';

const COUNTER = `<main><h1>Cart</h1><button id="add">add</button><output id="n">0</output></main>
<script>
  let n = 0;
  document.getElementById('add').addEventListener('click', () => {
    n += 1;
    document.getElementById('n').textContent = String(n);
  });
  document.addEventListener('knob', (e) => { document.body.dataset.last = e.detail.name + '=' + e.detail.value; });
</script>`;

interface Board {
  dom: JSDOM;
  win: Window;
  doc: Document;
  sent: unknown[];
  command: (message: HostMessage) => void;
}

const opened: JSDOM[] = [];

/** The whole srcdoc, scripts on: the runtime and the board's own script run as they would in the frame. */
function open(source: string, knobs: Record<string, string> = {}, styles = '', sheets: Record<string, string> = {}): Board {
  const dom = new JSDOM(boardSrcdoc(source, styles, { knobs }, sheets), { runScripts: 'dangerously' });
  opened.push(dom);
  const win = dom.window as unknown as Window;
  const sent: unknown[] = [];
  // A top-level window is its own parent: what the runtime posts "up" lands here.
  win.postMessage = ((message: unknown) => sent.push(message)) as Window['postMessage'];
  const command = (message: HostMessage): void => {
    win.dispatchEvent(new dom.window.MessageEvent('message', { data: message, source: dom.window as never }));
  };
  return { dom, win, doc: win.document, sent, command };
}

function patch(board: Board, previous: string, next: string): void {
  const ops = patchBoard(previous, next);
  if (ops === 'reload') throw new Error('expected ops');
  board.command(patchMessage(ops));
}

afterEach(() => {
  for (const dom of opened.splice(0)) dom.window.close();
});

describe('frame document', () => {
  it('is the F17 cage: the CSP comes first, then the runtime, then the board under body', () => {
    const doc = boardSrcdoc('<p>hi</p>', 'p{margin:0}', { knobs: { theme: 'dark' } });
    expect(doc.indexOf(HTML_CSP)).toBeGreaterThan(0);
    expect(doc.indexOf(HTML_CSP)).toBeLessThan(doc.indexOf('canvas:patch'));
    expect(doc.indexOf('canvas:patch')).toBeLessThan(doc.indexOf('<body><p>hi</p>'));
    expect(doc).toContain('<style data-augdeck-shared>p{margin:0}</style>');
  });

  it('the injected script evaluates no text and calls no helper outside itself', () => {
    const source = canvasRuntime.toString();
    expect(source).not.toMatch(/\beval\s*\(|new\s+Function|setTimeout\s*\(\s*['"`]|import\s*\(/);
    expect(source).not.toMatch(/__name|__vite|_interop/);
  });

  it('sets the colour scheme on the root alone, so a theme knob that sets it on :root reaches the body', () => {
    const { doc } = open('<p>hi</p>');
    const rules = Array.from(doc.styleSheets).flatMap((sheet) => Array.from(sheet.cssRules)) as CSSStyleRule[];
    const scheming = rules.filter((rule) => (rule.style?.getPropertyValue('color-scheme') ?? '') !== '');
    expect(scheming.map((rule) => rule.selectorText)).toEqual(['html']);
  });

  it('a style or a knob value cannot end its element early', () => {
    const doc = boardSrcdoc('', '</style><script>bad()</script>', { knobs: { k: '</script><script>bad()' } });
    expect(doc).not.toContain('</style><script>bad()');
    expect(doc).not.toContain('</script><script>bad()');
  });
});

describe('frame runtime · commands', () => {
  it('knobs from boot are on the root before the board script runs', () => {
    const board = open('<script>document.body.dataset.seen = document.documentElement.dataset.theme</script>', { theme: 'light' });
    expect(board.doc.documentElement.getAttribute('data-theme')).toBe('light');
    expect(board.doc.body.dataset.seen).toBe('light');
  });

  it('knob: sets the attribute on the root and fires `knob` on document', () => {
    const board = open(COUNTER, { theme: 'dark' });
    board.command(knobMessage('theme', 'light'));
    expect(board.doc.documentElement.getAttribute('data-theme')).toBe('light');
    expect(board.doc.body.dataset.last).toBe('theme=light');
    board.command(knobMessage('theme', null));
    expect(board.doc.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('patch: a text change reaches the page and what its script set stays', () => {
    const board = open(COUNTER);
    const add = board.doc.getElementById('add') as HTMLButtonElement;
    add.click();
    add.click();
    expect(board.doc.getElementById('n')?.textContent).toBe('2');
    patch(board, COUNTER, COUNTER.replace('<h1>Cart</h1>', '<h1>Your cart</h1>'));
    expect(board.doc.querySelector('h1')?.textContent).toBe('Your cart');
    expect(board.doc.getElementById('n')?.textContent).toBe('2');
    add.click();
    expect(board.doc.getElementById('n')?.textContent).toBe('3');
    const changed = board.sent.map((data) => frameMessage(new MessageEvent('message', { data, origin: 'null', source: window }), window));
    expect(changed).toContainEqual(expect.objectContaining({ type: 'canvas:changed' }));
    expect(board.sent).not.toContainEqual({ type: 'canvas:restart' });
  });

  it('patch: attributes, a new element and a style change reach the page', () => {
    const before = '<style>p{margin:0}</style><p class="a">x</p><ul><li>1</li></ul>';
    const after = '<style>p{margin:2px}</style><p class="b">x</p><ul><li>1</li><li>2</li></ul>';
    const board = open(before);
    patch(board, before, after);
    expect(board.doc.querySelector('p')?.className).toBe('b');
    expect(board.doc.querySelectorAll('li')).toHaveLength(2);
    expect(board.doc.querySelector('body > style')?.textContent).toBe('p{margin:2px}');
  });

  it('patch: a path the live page no longer has asks for a restart and changes nothing more', () => {
    const board = open('<main><p>a</p></main>');
    board.doc.querySelector('main')?.remove();
    const ops: PatchOp[] = [{ op: 'data', path: [0, 0, 0], name: '#text', value: 'b' }];
    board.command(patchMessage(ops));
    expect(board.sent).toContainEqual({ type: 'canvas:restart' });
  });

  it('patch: a node of another name at the path is not touched', () => {
    const board = open('<p>a</p>');
    board.command(patchMessage([{ op: 'attrs', path: [0], name: 'DIV', set: [['class', 'x']], remove: [] }]));
    expect(board.doc.querySelector('p')?.className).toBe('');
    expect(board.sent).toContainEqual({ type: 'canvas:restart' });
  });

  it(`patch: reports at most ${MARKS_MAX} changed elements`, () => {
    const before = Array.from({ length: 8 }, (_, i) => `<p>${i}</p>`).join('');
    const board = open(before);
    for (const p of Array.from(board.doc.querySelectorAll('p'))) {
      p.getBoundingClientRect = () => ({ left: 1, top: 2, width: 3, height: 4 }) as DOMRect;
    }
    patch(board, before, before.replace(/>(\d)</g, '>n$1<'));
    const last = board.sent.at(-1) as { type: string; rects: unknown[] };
    expect(last.type).toBe('canvas:changed');
    expect(last.rects).toHaveLength(MARKS_MAX);
    expect(last.rects[0]).toEqual({ x: 1, y: 2, w: 3, h: 4 });
  });

  it('styles: replaces the shared styles in place', () => {
    const board = open('<p>a</p>', {}, 'p{color:red}');
    board.command(stylesMessage('p{color:blue}'));
    expect(board.doc.querySelector('style[data-augdeck-shared]')?.textContent).toBe('p{color:blue}');
  });

  it('styles: each stylesheet placeholder takes its CSS by key, from the start and on every update', () => {
    const page = parseDesign({
      html: '',
      pages: [{ file: 'a.html', html: '<link rel="stylesheet" href="kit.css"><link rel="stylesheet" href="gone.css"><p>a</p>' }],
      styles: [{ file: 'kit.css', css: 'p{color:red}</style><script>bad()</script>' }],
    }).boards[0];
    if (page === undefined) throw new Error('no page');
    const board = open(page.source, {}, '', page.sheets);
    const sheet = (key: string): string | null | undefined => board.doc.querySelector(`style[data-augdeck-link="${key}"]`)?.textContent;
    expect(sheet('kit.css')).toBe('p{color:red}<\\/style><script>bad()</script>');
    expect([...board.doc.querySelectorAll('script')].some((script) => script.textContent?.includes('bad()'))).toBe(false);
    board.command(stylesMessage('', { 'kit.css': 'p{color:blue}', 'gone.css': 'p{margin:0}' }));
    expect([sheet('kit.css'), sheet('gone.css')]).toEqual(['p{color:blue}', 'p{margin:0}']);
    board.command(stylesMessage('', { constructor: 'x' }));
    expect([sheet('kit.css'), sheet('gone.css')]).toEqual(['', '']);
  });

  it('a page: its <html> and <body> attributes join the root and the body after the runtime set the knobs; it patches as a board does', () => {
    const page = (text: string): string =>
      `<!doctype html><html data-w="390" data-knob-theme="light|dark"><head><title>Cart</title></head><body class="shop"><h1>${text}</h1>${COUNTER.replace('<main><h1>Cart</h1>', '<main>')}</body></html>`;
    const first = parseDesign({ html: '', pages: [{ file: 'cart.html', html: page('Cart') }] }).boards[0]?.source ?? '';
    const board = open(first, { theme: 'dark' });
    expect(board.doc.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(board.doc.documentElement.getAttribute('data-w')).toBe('390');
    expect(board.doc.body.className).toBe('shop');
    board.doc.getElementById('add')?.dispatchEvent(new board.dom.window.MouseEvent('click', { bubbles: true }));
    const next = parseDesign({ html: '', pages: [{ file: 'cart.html', html: page('Your cart').replace('"shop"', '"shop open"') }] }).boards[0]?.source ?? '';
    patch(board, first, next);
    expect(board.doc.querySelector('h1')?.textContent).toBe('Your cart');
    expect(board.doc.body.className).toBe('shop open');
    expect(board.doc.getElementById('n')?.textContent).toBe('1');
  });

  it('ignores commands from any window but its parent', () => {
    const board = open('<p>a</p>');
    const other = new JSDOM('').window;
    board.win.dispatchEvent(
      new board.dom.window.MessageEvent('message', { data: knobMessage('theme', 'x'), source: other as never }),
    );
    expect(board.doc.documentElement.hasAttribute('data-theme')).toBe(false);
    other.close();
  });
});

describe('frame runtime · reports', () => {
  it('a relative link is reported as written; every link is kept from navigating', () => {
    const board = open(
      '<a id="to" href="#pay">pay</a><a id="out" href="https://example.com"><b>out</b></a>' +
        '<a id="page" href="../02-pay.html?x=1#top">page</a><a id="far" href="//cdn.example.com/x">far</a>',
    );
    const to = new board.dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
    board.doc.getElementById('to')?.dispatchEvent(to);
    expect(to.defaultPrevented).toBe(true);
    expect(board.sent).toContainEqual({ type: 'canvas:link', href: '#pay' });
    for (const selector of ['#out b', '#far']) {
      const out = new board.dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
      board.doc.querySelector(selector)?.dispatchEvent(out);
      expect(out.defaultPrevented).toBe(true);
    }
    expect(board.sent).toHaveLength(1);
    board.doc.getElementById('page')?.dispatchEvent(new board.dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(board.sent.at(-1)).toEqual({ type: 'canvas:link', href: '../02-pay.html?x=1#top' });
  });

  it('a zoom gesture always goes to the canvas, even over a scroller', () => {
    const board = open('<div id="list" style="overflow-y:auto"><p>x</p></div>');
    const list = board.doc.getElementById('list') as HTMLElement;
    Object.defineProperties(list, { scrollHeight: { value: 500 }, clientHeight: { value: 100 } });
    const wheel = new board.dom.window.WheelEvent('wheel', { deltaY: 5, ctrlKey: true, clientX: 7, clientY: 9, bubbles: true, cancelable: true });
    list.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(board.sent).toEqual([{ type: 'canvas:wheel', dx: 0, dy: 5, mode: 0, zoom: true, x: 7, y: 9 }]);
  });

  it('a plain wheel scrolls what can scroll and otherwise pans the canvas', () => {
    const board = open('<div id="list" style="overflow-y:auto"><p>x</p></div><p id="flat">y</p>');
    const list = board.doc.getElementById('list') as HTMLElement;
    Object.defineProperties(list, { scrollHeight: { value: 500 }, clientHeight: { value: 100 } });
    const inList = new board.dom.window.WheelEvent('wheel', { deltaY: 5, bubbles: true, cancelable: true });
    list.querySelector('p')?.dispatchEvent(inList);
    expect(inList.defaultPrevented).toBe(false);
    expect(board.sent).toEqual([]);

    Object.defineProperty(list, 'scrollTop', { value: 400 });
    const atEnd = new board.dom.window.WheelEvent('wheel', { deltaY: 5, bubbles: true, cancelable: true });
    list.dispatchEvent(atEnd);
    expect(atEnd.defaultPrevented).toBe(true);
    const outside = new board.dom.window.WheelEvent('wheel', { deltaX: -3, bubbles: true, cancelable: true });
    board.doc.getElementById('flat')?.dispatchEvent(outside);
    expect(board.sent).toEqual([
      { type: 'canvas:wheel', dx: 0, dy: 5, mode: 0, zoom: false, x: 0, y: 0 },
      { type: 'canvas:wheel', dx: -3, dy: 0, mode: 0, zoom: false, x: 0, y: 0 },
    ]);
  });

  it('a wheel the board handled itself is left to it', () => {
    const board = open('<div id="own"></div><script>document.getElementById("own").addEventListener("wheel", (e) => e.preventDefault())</script>');
    const wheel = new board.dom.window.WheelEvent('wheel', { deltaY: 5, bubbles: true, cancelable: true });
    board.doc.getElementById('own')?.dispatchEvent(wheel);
    expect(board.sent).toEqual([]);
  });

  it('an esc the board left alone is reported', () => {
    const board = open('<p>a</p>');
    board.doc.body.dispatchEvent(new board.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(board.sent).toEqual([{ type: 'canvas:escape' }]);
  });

  it('an esc the board handled stays in the board', () => {
    const board = open(
      '<input id="f"><script>document.getElementById("f").addEventListener("keydown", (e) => e.preventDefault())</script>',
    );
    const key = new board.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    board.doc.getElementById('f')?.dispatchEvent(key);
    expect(board.sent).toEqual([]);
  });

  // A click on a label reaches its control as a second click: the control's is the step.
  it('a click on a control is a step named by its label or text; a click elsewhere is none', () => {
    const board = open(
      `<button id="add"> Add
        to cart </button><p id="plain">text</p><input id="go" type="submit" value="Go">
       <span id="icon" role="button" aria-label="Close"><b>x</b></span><label id="opt"><input type="checkbox"> Gift wrap</label>`,
    );
    for (const id of ['add', 'plain', 'go', 'icon', 'opt']) {
      board.doc.getElementById(id)?.dispatchEvent(new board.dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    }
    board.doc.querySelector('#icon b')?.dispatchEvent(new board.dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(board.sent).toEqual([
      { type: 'canvas:click', text: 'Add to cart' },
      { type: 'canvas:click', text: 'Go' },
      { type: 'canvas:click', text: 'Close' },
      { type: 'canvas:click', text: 'Gift wrap' },
      { type: 'canvas:click', text: 'Close' },
    ]);
  });

  it('a step is reported even when the board stops the click', () => {
    const board = open(
      '<button id="b">Buy</button><script>document.getElementById("b").addEventListener("click", (e) => e.stopPropagation())</script>',
    );
    (board.doc.getElementById('b') as HTMLButtonElement).click();
    expect(board.sent).toEqual([{ type: 'canvas:click', text: 'Buy' }]);
  });

  it('every report the runtime sends is a message the host accepts', () => {
    const reports = [
      { type: 'canvas:link', href: '#pay' },
      { type: 'canvas:link', href: 'errors/01-declined.html' },
      { type: 'canvas:wheel', dx: 0, dy: 5, mode: 0, zoom: false, x: 0, y: 0 },
      { type: 'canvas:changed', rects: [{ x: 1, y: 2, w: 3, h: 4 }] },
      { type: 'canvas:restart' },
      { type: 'canvas:escape' },
      { type: 'canvas:hover', rect: { x: 1, y: 2, w: 3, h: 4 } },
      { type: 'canvas:hover', rect: null },
      { type: 'canvas:picked', tag: '<button id="add">', text: 'add', rect: { x: 1, y: 2, w: 3, h: 4 } },
      { type: 'canvas:picked', rect: null },
      { type: 'canvas:click', text: 'add' },
    ];
    for (const data of reports) {
      expect(frameMessage(new MessageEvent('message', { data, origin: 'null', source: window }), window)).toEqual(data);
    }
    expect(frameMessage(new MessageEvent('message', { data: reports[0], origin: 'null', source: window }), null)).toBeNull();
    expect(frameMessage(new MessageEvent('message', { data: { type: 'canvas:eval', code: '1' }, origin: 'null', source: window }), window)).toBeNull();
  });

  it("a pick or a step from the board's own script is text, folded and cut to the C1 bounds", () => {
    const read = (data: unknown) => frameMessage(new MessageEvent('message', { data, origin: 'null', source: window }), window);
    const picked = read({ type: 'canvas:picked', tag: `<img\nsrc="${'x'.repeat(400)}">`, text: 'y'.repeat(500), rect: null });
    expect(picked).toMatchObject({ type: 'canvas:picked', rect: null });
    if (picked?.type !== 'canvas:picked') throw new Error('expected a pick');
    expect(picked.tag?.startsWith('<img src="xx')).toBe(true);
    expect(picked.tag).toHaveLength(300);
    expect(picked.text).toHaveLength(120);
    const step = read({ type: 'canvas:click', text: `a\n${'b'.repeat(500)}` });
    expect(step?.type === 'canvas:click' ? step.text : null).toHaveLength(120);
    expect(read({ type: 'canvas:picked', tag: '   ', rect: null })).toBeNull();
    expect(read({ type: 'canvas:picked', tag: 7, rect: null })).toBeNull();
    expect(read({ type: 'canvas:click', text: { toString: () => 'x' } })).toBeNull();
  });
});

describe('frame runtime · pick', () => {
  /** A board whose script counts clicks and presses, and marks any focus. */
  const COUNTING = `<main><button id="add" class="primary" data-x='a"b'>add
    one</button><output id="n">0</output><a id="to" href="#pay">pay</a></main>
<script>
  let n = 0;
  const add = document.getElementById('add');
  add.addEventListener('click', () => { n += 1; document.getElementById('n').textContent = String(n); });
  add.addEventListener('mousedown', () => { document.body.dataset.pressed = 'yes'; });
  window.addEventListener('click', () => { document.body.dataset.window = 'yes'; }, true);
</script>`;

  const click = (board: Board, element: Element | null | undefined): MouseEvent => {
    const event = new board.dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
    element?.dispatchEvent(event);
    return event;
  };

  it('a click picks the element: tag as rendered, text, rect; the board never sees it', () => {
    const board = open(COUNTING);
    const add = board.doc.getElementById('add') as HTMLButtonElement;
    add.click();
    expect(board.doc.getElementById('n')?.textContent).toBe('1');
    delete board.doc.body.dataset.window;
    board.sent.length = 0;
    add.getBoundingClientRect = () => ({ left: 5, top: 6, width: 70, height: 20 }) as DOMRect;

    board.command(pickMessage(true));
    add.dispatchEvent(new board.dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    const event = click(board, add);
    expect(event.defaultPrevented).toBe(true);
    expect(board.sent).toEqual([
      {
        type: 'canvas:picked',
        tag: '<button id="add" class="primary" data-x="a&quot;b">',
        text: 'add one',
        rect: { x: 5, y: 6, w: 70, h: 20 },
      },
    ]);
    expect(board.doc.getElementById('n')?.textContent).toBe('1');
    expect(board.doc.body.dataset.pressed).toBeUndefined();
    expect(board.doc.body.dataset.window).toBeUndefined();
  });

  it('a link is picked, not followed; the page background picks the whole board', () => {
    const board = open(COUNTING);
    board.command(pickMessage(true));
    click(board, board.doc.getElementById('to'));
    click(board, board.doc.body);
    expect(board.sent).toEqual([
      { type: 'canvas:picked', tag: '<a id="to" href="#pay">', text: 'pay', rect: null },
      { type: 'canvas:picked', rect: null },
    ]);
  });

  it('the element under the pointer is reported for the host to outline, once per element', () => {
    const board = open(COUNTING);
    const add = board.doc.getElementById('add') as HTMLButtonElement;
    add.getBoundingClientRect = () => ({ left: 1, top: 2, width: 3, height: 4 }) as DOMRect;
    const over = (target: Element | null): void => {
      target?.dispatchEvent(new board.dom.window.MouseEvent('mouseover', { bubbles: true }));
    };
    over(add);
    expect(board.sent).toEqual([]);
    board.command(pickMessage(true));
    over(add);
    over(add);
    over(board.doc.body);
    board.doc.dispatchEvent(new board.dom.window.MouseEvent('mouseout', { bubbles: true, relatedTarget: null }));
    expect(board.sent).toEqual([
      { type: 'canvas:hover', rect: { x: 1, y: 2, w: 3, h: 4 } },
      { type: 'canvas:hover', rect: null },
    ]);
  });

  it('pick off: clicks reach the board again and are steps; what its script holds survived', () => {
    const board = open(COUNTING);
    const add = board.doc.getElementById('add') as HTMLButtonElement;
    add.click();
    board.command(pickMessage(true));
    click(board, add);
    board.command(pickMessage(false));
    board.sent.length = 0;
    add.click();
    expect(board.doc.getElementById('n')?.textContent).toBe('2');
    expect(board.sent).toEqual([{ type: 'canvas:click', text: 'add one' }]);
  });
});
