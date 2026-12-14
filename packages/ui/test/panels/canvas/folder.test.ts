import { describe, expect, it } from 'vitest';
import { CANVAS_BOARDS_MAX, type CanvasPage, type CanvasStyle } from '@augdeck/shared';
import { bounds, GAP, placeRows, ROW_GAP } from '../../../src/panels/kinds/canvas/layout';
import { DEFAULT_H, DEFAULT_W, linkTarget, parseDesign, resolvePath } from '../../../src/panels/kinds/canvas/parse';
import { patchBoard } from '../../../src/panels/kinds/canvas/patch';

function page(file: string, body: string, root = '', head = ''): CanvasPage {
  return { file, html: `<!doctype html>\n<html ${root}>\n<head>${head}</head>\n<body>${body}</body>\n</html>` };
}

const CART = page('01-cart.html', '<h1>Cart</h1><a href="02-pay.html">Pay</a>', 'data-w="390" data-h="844" data-knob-theme="light|dark"', '<title>Your cart</title><link rel="stylesheet" href="kit.css">');
const PAY = page('02-pay.html', '<h1>Pay</h1>', 'data-w="390" data-h="844" data-knob-theme="light|dark" data-knob-card="visa|amex"');
const DECLINED = page('errors/01-declined.html', '<p>Declined</p>', 'data-w="390" data-knob-theme="dark|light"', '<link rel="stylesheet" href="../kit.css"><link rel="icon" href="x.png">');

const folder = (pages: CanvasPage[], styles?: CanvasStyle[]) => ({ html: '', pages, ...(styles === undefined ? {} : { styles }) });

describe('parse · design folder → one board per page', () => {
  it('ids are the files; titles from <title> or the file name; sections from the subfolder', () => {
    const design = parseDesign(folder([CART, PAY, DECLINED, page('03-done.html', 'ok')]));
    expect(design.folder).toBe(true);
    expect(design.boards.map((b) => [b.id, b.title, b.section?.title ?? null])).toEqual([
      ['01-cart.html', 'Your cart', null],
      ['02-pay.html', 'pay', null],
      ['errors/01-declined.html', 'declined', 'errors'],
      ['03-done.html', 'done', null],
    ]);
    expect(design.boards[2]?.section).toEqual({ name: 'errors', title: 'errors' });
    expect(design.problems).toEqual([]);
  });

  it('a section title drops a leading NN- of its folder; a name that is all prefix keeps it', () => {
    const design = parseDesign(folder([page('02-errors/01-a.htm', 'a'), page('01-.html', 'b')]));
    expect(design.boards.map((b) => [b.title, b.section?.title ?? null])).toEqual([
      ['a', 'errors'],
      ['01-', null],
    ]);
  });

  it('sizes come from <html data-w data-h>; data-x and data-y are not read and are said so', () => {
    const design = parseDesign(folder([CART, DECLINED, page('x.html', '', 'data-w="10" data-x="5" data-y="5"')]));
    expect(design.boards.map((b) => [b.w, b.h, b.x, b.y])).toEqual([
      [390, 844, null, null],
      [390, DEFAULT_H, null, null],
      [DEFAULT_W, DEFAULT_H, null, null],
    ]);
    const text = design.problems.join('\n');
    expect(text).toContain('page "x.html": data-w "10"');
    expect(text).toContain('page "x.html": data-x and data-y are not read');
  });

  it('a knob on two or more pages is one file knob for those pages, with the first page options', () => {
    const design = parseDesign(folder([CART, PAY, DECLINED, page('03-done.html', 'ok')]));
    expect(design.knobs).toEqual([{ name: 'theme', options: ['light', 'dark'] }]);
    expect(design.boards.map((b) => [b.id, b.fileKnobs, b.knobs.map((k) => k.name)])).toEqual([
      ['01-cart.html', ['theme'], []],
      ['02-pay.html', ['theme'], ['card']],
      ['errors/01-declined.html', ['theme'], []],
      ['03-done.html', [], []],
    ]);
  });

  it('up to 6 knobs are shared across pages; the rest are left out of every page and listed', () => {
    const knobs = (...names: string[]) => names.map((name) => `data-knob-${name}="a|b"`).join(' ');
    const six = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6'];
    const design = parseDesign(
      folder([
        page('a.html', '', knobs(...six)),
        page('b.html', '', knobs(...six)),
        page('c.html', '', knobs('k7', 'k8', 'own')),
        page('d.html', '', knobs('k7', 'k8')),
      ]),
    );
    expect(design.knobs.map((k) => k.name)).toEqual(six);
    expect(design.boards.map((b) => [b.fileKnobs.length, b.knobs.map((k) => k.name)])).toEqual([
      [6, []],
      [6, []],
      [0, ['own']],
      [0, []],
    ]);
    expect(design.problems).toEqual([
      'knob "k7": over 6 knobs shared across pages; left out',
      'knob "k8": over 6 knobs shared across pages; left out',
    ]);
  });

  it('a design file still gives every board its root knobs', () => {
    const design = parseDesign({ html: '<html data-knob-theme="a|b"><template data-board="x"></template></html>' });
    expect(design.folder).toBe(false);
    expect(design.boards[0]?.fileKnobs).toEqual(['theme']);
  });

  it('a page source is its whole document; bad values fall back and are listed by page', () => {
    const design = parseDesign(folder([CART, page('bad.html', '', 'data-knob-x="only"')]));
    expect(design.boards[0]?.source).toContain('<title>Your cart</title>');
    expect(design.boards[0]?.source).toContain('<body><h1>Cart</h1>');
    expect(design.problems.join('\n')).toContain('page "bad.html" knob "x"');
  });

  it('no page, too many pages and a file twice are problems, never a throw', () => {
    expect(parseDesign(folder([])).problems[0]).toContain('no page');
    const many = Array.from({ length: CANVAS_BOARDS_MAX + 1 }, (_, i) => page(`p${String(i).padStart(2, '0')}.html`, ''));
    const capped = parseDesign(folder(many));
    expect(capped.boards).toHaveLength(CANVAS_BOARDS_MAX);
    expect(capped.problems.join('\n')).toContain(`first ${CANVAS_BOARDS_MAX}`);
    const twice = parseDesign(folder([CART, CART]));
    expect(twice.boards).toHaveLength(1);
    expect(twice.problems.join('\n')).toContain('twice');
    expect(() => parseDesign(folder([{ file: 'x.html', html: '<<<\u0000' }]))).not.toThrow();
  });

  it('a page whose text did not change keeps its board object; only the edited one is new', () => {
    const before = parseDesign(folder([CART, PAY, DECLINED]));
    const edited = { ...PAY, html: PAY.html.replace('Pay</h1>', 'Payment</h1>') };
    const after = parseDesign(folder([CART, edited, DECLINED]), before);
    expect(after.boards[0]).toBe(before.boards[0]);
    expect(after.boards[1]).not.toBe(before.boards[1]);
    expect(after.boards[2]).toBe(before.boards[2]);
    const added = parseDesign(folder([CART, edited, DECLINED, page('03-done.html', 'ok')]), after);
    expect(added.boards.slice(0, 3)).toEqual(after.boards);
    expect(added.boards[0]).toBe(after.boards[0]);
  });
});

describe('parse · stylesheets by link', () => {
  const KIT: CanvasStyle = { file: 'kit.css', css: 'body{color:red}' };
  const APP: CanvasStyle = { file: '../src/app.css', css: '.app{margin:0}' };

  it('resolves an href against the page folder, ../ included; absolute and remote hrefs resolve to nothing', () => {
    expect(resolvePath('', 'kit.css')).toBe('kit.css');
    expect(resolvePath('', './a/../kit.css')).toBe('kit.css');
    expect(resolvePath('errors', '../kit.css')).toBe('kit.css');
    expect(resolvePath('errors', '../../src/app.css')).toBe('../src/app.css');
    expect(resolvePath('errors/deep', 'x/./y.css')).toBe('errors/deep/x/y.css');
    for (const href of ['', '/kit.css', 'https://cdn/x.css', '//cdn/x.css', 'data:text/css,x']) expect(resolvePath('', href)).toBeNull();
  });

  it('each stylesheet link of a page becomes its CSS in place; no match, or another link, is dropped', () => {
    const design = parseDesign(folder([CART, DECLINED, page('03-app.html', '', '', '<link rel="stylesheet" href="../src/app.css"><link rel="stylesheet" href="gone.css">')], [KIT, APP]));
    const [cart, declined, app] = design.boards;
    expect(cart?.sheets).toEqual({ 'kit.css': KIT.css });
    expect(declined?.sheets).toEqual({ 'kit.css': KIT.css });
    expect(app?.sheets).toEqual({ '..%2Fsrc%2Fapp.css': APP.css, 'gone.css': '' });
    expect(cart?.source).toContain('<style data-augdeck-link="kit.css"></style>');
    expect(declined?.source).not.toContain('<link');
    expect(app?.source).not.toContain('<link');
  });

  it('a changed stylesheet changes the boards that link it and no other', () => {
    const before = parseDesign(folder([CART, PAY], [KIT]));
    const after = parseDesign(folder([CART, PAY], [{ ...KIT, css: 'body{color:blue}' }]), before);
    expect(after.boards[0]?.sheets).toEqual({ 'kit.css': 'body{color:blue}' });
    expect(after.boards[0]?.source).toBe(before.boards[0]?.source);
    expect(after.boards[1]).toBe(before.boards[1]);
  });

  it('a design file: links outside the boards join the shared styles in place, keyed by the href normalised', () => {
    const html = `<html><link rel="stylesheet" href="./shared/../kit.css"><style>p{margin:0}</style>
      <template data-board="a"><link rel="stylesheet" href="kit.css"><p>a</p></template></html>`;
    const design = parseDesign({ html, styles: [KIT] });
    expect(design.styles.indexOf(KIT.css)).toBeGreaterThanOrEqual(0);
    expect(design.styles.indexOf(KIT.css)).toBeLessThan(design.styles.indexOf('p{margin:0}'));
    expect(design.boards[0]?.sheets).toEqual({ 'kit.css': KIT.css });
    expect(parseDesign({ html }).styles).not.toContain('color');
  });
});

describe('parse · links between pages', () => {
  it('a folder link resolves against the page and drops a query or fragment; a design file takes #<board>', () => {
    expect(linkTarget('02-pay.html', '01-cart.html', true)).toBe('02-pay.html');
    expect(linkTarget('02-pay.html#top', '01-cart.html', true)).toBe('02-pay.html');
    expect(linkTarget('../01-cart.html?x=1', 'errors/01-declined.html', true)).toBe('01-cart.html');
    expect(linkTarget('01-declined.html', 'errors/02-other.html', true)).toBe('errors/01-declined.html');
    expect(linkTarget('#top', '01-cart.html', true)).toBeNull();
    expect(linkTarget('../outside.html', '01-cart.html', true)).toBeNull();
    expect(linkTarget('https://example.com/02-pay.html', '01-cart.html', true)).toBeNull();
    expect(linkTarget('#pay', 'cart', false)).toBe('pay');
    expect(linkTarget('pay.html', 'cart', false)).toBeNull();
  });
});

describe('layout · a folder is rows', () => {
  const board = (id: string, h: number, section: string | null = null) => ({
    id,
    w: 100,
    h,
    section: section === null ? null : { name: section, title: section.replace(/^\d+-/, '') },
  });

  it('own pages first, then one row per section in arrival order, headed by its title', () => {
    const placed = placeRows([board('a', 50), board('s1/x', 300, '01-one'), board('b', 80), board('s2/y', 40, '02-two'), board('s1/z', 10, '01-one')]);
    const at = new Map(placed.map((p) => [p.id, p]));
    expect([at.get('a'), at.get('b')].map((p) => [p?.x, p?.y, p?.heading])).toEqual([
      [0, 0, undefined],
      [100 + GAP, 0, undefined],
    ]);
    const second = 80 + ROW_GAP;
    expect([at.get('s1/x'), at.get('s1/z')].map((p) => [p?.x, p?.y, p?.heading])).toEqual([
      [0, second, 'one'],
      [100 + GAP, second, undefined],
    ]);
    expect([at.get('s2/y')?.y, at.get('s2/y')?.heading]).toEqual([second + 300 + ROW_GAP, 'two']);
  });

  it('rows never overlap whatever the heights, and the bounds cover every row', () => {
    const placed = placeRows([board('a', 4000), board('s/b', 120, 's'), board('s/c', 3000, 's'), board('t/d', 500, 't')]);
    const rows = [...new Set(placed.map((p) => p.y))].sort((x, y) => x - y);
    for (let i = 1; i < rows.length; i += 1) {
      const above = placed.filter((p) => p.y === rows[i - 1]);
      expect(rows[i]).toBeGreaterThanOrEqual(Math.max(...above.map((p) => p.y + p.h)) + ROW_GAP);
    }
    const all = bounds(placed);
    expect(all).toEqual({ x: 0, y: 0, w: 100 + GAP + 100, h: (rows.at(-1) ?? 0) + 500 });
  });
});

describe('patch · a page', () => {
  it('its body attributes are patched like any element', () => {
    const ops = patchBoard('<html><body class="a"><p>x</p></body></html>', '<html><body class="b"><p>x</p></body></html>');
    expect(ops).toEqual([{ op: 'attrs', path: [], name: 'BODY', set: [['class', 'b']], remove: [] }]);
  });
});
