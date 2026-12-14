import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';
import { boardSrcdoc } from '../../../src/panels/kinds/canvas/frame/document';
import { frameMessage, knobMessage, MARKS_MAX, patchMessage, stylesMessage, type HostMessage } from '../../../src/panels/kinds/canvas/frame/messages';
import { canvasRuntime } from '../../../src/panels/kinds/canvas/frame/runtime';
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
function open(source: string, knobs: Record<string, string> = {}, styles = ''): Board {
  const dom = new JSDOM(boardSrcdoc(source, styles, { knobs }), { runScripts: 'dangerously' });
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
    expect(changed.at(-1)).toMatchObject({ type: 'canvas:changed' });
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
  it('a link to a board is reported; every link is kept from navigating', () => {
    const board = open('<a id="to" href="#pay">pay</a><a id="out" href="https://example.com"><b>out</b></a>');
    const to = new board.dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
    board.doc.getElementById('to')?.dispatchEvent(to);
    expect(to.defaultPrevented).toBe(true);
    expect(board.sent).toContainEqual({ type: 'canvas:link', board: 'pay' });
    const out = new board.dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
    board.doc.querySelector('#out b')?.dispatchEvent(out);
    expect(out.defaultPrevented).toBe(true);
    expect(board.sent).toHaveLength(1);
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

  it('every report the runtime sends is a message the host accepts', () => {
    const reports = [
      { type: 'canvas:link', board: 'pay' },
      { type: 'canvas:wheel', dx: 0, dy: 5, mode: 0, zoom: false, x: 0, y: 0 },
      { type: 'canvas:changed', rects: [{ x: 1, y: 2, w: 3, h: 4 }] },
      { type: 'canvas:restart' },
      { type: 'canvas:escape' },
    ];
    for (const data of reports) {
      expect(frameMessage(new MessageEvent('message', { data, origin: 'null', source: window }), window)).toEqual(data);
    }
    expect(frameMessage(new MessageEvent('message', { data: reports[0], origin: 'null', source: window }), null)).toBeNull();
    expect(frameMessage(new MessageEvent('message', { data: { type: 'canvas:eval', code: '1' }, origin: 'null', source: window }), window)).toBeNull();
  });
});
