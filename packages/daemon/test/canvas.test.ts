import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  CANVAS_DESIGNS_MAX,
  CANVAS_MAX_BYTES,
  CANVAS_STYLE_MAX_BYTES,
  homePaths,
  SESSION_HEADER,
  type CanvasComment,
  type CanvasContent,
  type Panel,
  type ServerMessage,
} from '@augdeck/shared';
import { attachCanvas, composeCanvasComments, openCanvas, readDesign } from '../src/canvas/index.js';
import { createHookIngest, type HookIngest } from '../src/hooks/index.js';
import { log } from '../src/log.js';
import { PanelStore } from '../src/mcp/panels.js';
import type { DaemonContext } from '../src/seams.js';
import { startDaemon, type Daemon } from '../src/server.js';
import { connect, startBus, TEST_VERSION, type Harness, type Inbox } from './harness.js';

const dirs: string[] = [];

/** Resolved: the system temp folder is itself reached through a link on macOS. */
function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `augdeck-canvas-${prefix}-`)));
  dirs.push(dir);
  return dir;
}

/** A second spelling of `target`: a symbolic link to it, in a folder of its own. */
function linkTo(target: string): string {
  const link = join(tempDir('link'), 'via');
  symlinkSync(target, link, 'dir');
  return link;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function design(...boards: string[]): string {
  const templates = boards.map((id) => `<template data-board="${id}" data-title="${id}"><p>${id}</p></template>`);
  return ['<!doctype html>', '<html data-knob-theme="dark|light">', '<title>Checkout</title>', ...templates, '</html>'].join('\n');
}

describe('composeCanvasComments (C1 "Canvas")', () => {
  const picked: CanvasComment = {
    board: 'pay',
    target: { tag: '<button class="primary">', text: 'Pay now' },
    body: 'Too low.\nMove it up.',
    knobs: { theme: 'dark', state: 'full' },
    trail: ['click "Add"', 'open board "pay"'],
  };

  // `cart` opens on line 4, `pay` on line 5.
  const html = design('cart', 'pay');

  it('numbers each comment under one heading: board and its line, element, knobs, steps, then the body', () => {
    const message = composeCanvasComments({ path: '/p/shop/design/checkout.html', html }, '/p/shop', [
      picked,
      { board: 'cart', body: 'Show the empty state first.' },
      { board: 'cart', target: { tag: '<li>', text: '' }, body: 'x', knobs: {}, trail: [] },
    ]);
    expect(message).toBe(
      [
        'Canvas comments on design/checkout.html (3):',
        '',
        '1. board "pay" (line 5), <button class="primary"> "Pay now" [theme=dark, state=full] after: click "Add" > open board "pay"',
        '   Too low.',
        '   Move it up.',
        '2. board "cart" (line 4), whole board',
        '   Show the empty state first.',
        '3. board "cart" (line 4), <li>',
        '   x',
        '',
        'Edit the file to address these; the canvas follows your edits.',
      ].join('\n'),
    );
  });

  it('names the line an opening <template> tag starts on, however it is written, and none for a board the text lacks', () => {
    const text = [
      '<!doctype html>',
      `<template data-board="intro"></template><template data-title="a > b" data-board='second'>`,
      '</template>',
      '<TEMPLATE',
      '  DATA-BOARD=third data-w="390">',
      '</TEMPLATE>',
      '<template data-board="intro"></template>',
      '<template data-boards="plural"></template>',
      '<template data-title="x data-board=quoted"></template>',
    ].join('\r\n');
    const boards = ['intro', 'second', 'third', 'plural', 'quoted', 'absent'];
    const message = composeCanvasComments(
      { path: '/p/a.html', html: text },
      '/p',
      boards.map((board) => ({ board, target: { tag: '<p>' }, body: 'x' })),
    );
    expect(message.split('\n').filter((line) => /^\d/.test(line))).toEqual([
      '1. board "intro" (line 2), <p>',
      '2. board "second" (line 2), <p>',
      '3. board "third" (line 4), <p>',
      '4. board "plural", <p>',
      '5. board "quoted", <p>',
      '6. board "absent", <p>',
    ]);
  });

  it('names a draft by its absolute path and keeps a whole board’s knobs and steps', () => {
    const message = composeCanvasComments({ path: '/tmp/scratch/checkout.html', html }, '/p/shop', [
      { board: 'cart', body: 'b', knobs: { state: 'empty' }, trail: ['click "Clear"'] },
      { board: 'gone', body: 'c' },
    ]);
    expect(message.split('\n').slice(0, 6)).toEqual([
      'Canvas comments on /tmp/scratch/checkout.html (2):',
      '',
      '1. board "cart" (line 4), whole board [state=empty] after: click "Clear"',
      '   b',
      '2. board "gone", whole board',
      '   c',
    ]);
  });

  it('indents the body under a two-digit number', () => {
    const comments = Array.from({ length: 10 }, (_, i) => ({ board: 'cart', body: `n${i + 1}\nmore` }));
    const lines = composeCanvasComments({ path: '/p/a.html', html }, '/p', comments).split('\n');
    expect(lines.slice(-5, -2)).toEqual(['10. board "cart" (line 4), whole board', '    n10', '    more']);
  });

  it('removes every control character but newline and tab, and keeps the heading on one line', () => {
    const message = composeCanvasComments({ path: '/p/a.html', html }, '/p', [
      {
        board: 'cart',
        target: { tag: '<p\nclass="x">', text: 'two\nlines\u0007' },
        body: 'end\u001b[201~ the paste\r\n\tthen\u009b2J',
        trail: ['click\r"ok"'],
      },
    ]);
    expect(message).not.toMatch(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/);
    expect(message.split('\n').slice(2, 5)).toEqual([
      '1. board "cart" (line 4), <p class="x"> "two lines" after: click "ok"',
      '   end[201~ the paste',
      '   \tthen2J',
    ]);
  });
});

describe('readDesign (C3 "Design file")', () => {
  it('reads a file of boards, resolving a relative path against the session folder', () => {
    const cwd = tempDir('project');
    mkdirSync(join(cwd, 'design'));
    const text = design('cart', 'pay', 'done');
    writeFileSync(join(cwd, 'design', 'checkout.html'), text);

    expect(readDesign('design/checkout.html', cwd)).toEqual({
      ok: true,
      path: join(cwd, 'design', 'checkout.html'),
      draft: false,
      html: text,
      boards: 3,
    });
    const scratch = tempDir('scratch');
    writeFileSync(join(scratch, 'flow.HTM'), design('a'));
    expect(readDesign(join(scratch, 'flow.HTM'), cwd)).toMatchObject({ ok: true, draft: true, boards: 1 });
  });

  it('resolves symbolic links on both sides: the file and the session folder, even for a file that is not there', () => {
    const project = tempDir('real');
    const file = join(project, 'a.html');
    writeFileSync(file, design('a'));
    const via = linkTo(project);

    expect(readDesign(file, via)).toMatchObject({ ok: true, path: file, draft: false });
    expect(readDesign(join(via, 'a.html'), project)).toMatchObject({ ok: true, path: file, draft: false });
    expect(readDesign('a.html', via)).toMatchObject({ ok: true, path: file, draft: false });
    expect(readDesign(join(via, 'no', 'such.html'), project)).toMatchObject({ ok: false, problem: 'missing' });
  });

  it('counts an opening <template> that carries data-board, and nothing else', () => {
    const cwd = tempDir('count');
    const text = [
      '<template data-board="a"></template>',
      '<TEMPLATE id="x" DATA-BOARD=b></TEMPLATE>',
      '<template data-title="c"\n  data-board="c"></template>',
      '<template data-boards="d"></template>',
      '<template data-board-x="e"></template>',
      '<template></template>',
      '<div data-board="f"></div>',
    ].join('\n');
    writeFileSync(join(cwd, 'count.html'), text);
    expect(readDesign('count.html', cwd)).toMatchObject({ ok: true, boards: 3 });
  });

  it('names each refusal in one line', () => {
    const cwd = tempDir('refuse');
    writeFileSync(join(cwd, 'notes.md'), design('a'));
    mkdirSync(join(cwd, 'folder.html'));
    mkdirSync(join(cwd, 'big'));
    writeFileSync(join(cwd, 'big', '01-a.html'), 'x'.repeat(600 * 1024));
    writeFileSync(join(cwd, 'big', '02-b.html'), 'x'.repeat(600 * 1024));
    writeFileSync(join(cwd, 'big.html'), design('a') + 'x'.repeat(CANVAS_MAX_BYTES));
    writeFileSync(join(cwd, 'empty.html'), '<html><body>no boards</body></html>');
    const refusal = (path: string) => {
      const read = readDesign(path, cwd);
      if (read.ok) throw new Error(`${path} was read`);
      expect(read.message.split('\n')).toHaveLength(1);
      return { problem: read.problem, message: read.message };
    };

    expect(refusal('missing.html')).toEqual({
      problem: 'missing',
      message: `${join(cwd, 'missing.html')} is not a readable file or folder: write the design first, then open it`,
    });
    // A folder is a design folder, whatever its name.
    expect(refusal('folder.html')).toEqual({
      problem: 'no_boards',
      message: `${join(cwd, 'folder.html')} holds no page: write each screen as an .html file in it, such as 01-home.html`,
    });
    expect(refusal('big')).toEqual({
      problem: 'too_large',
      message: `${join(cwd, 'big')} is over 1 MB with its stylesheets: split the pages across smaller designs`,
    });
    expect(refusal('notes.md')).toEqual({
      problem: 'not_html',
      message: `${join(cwd, 'notes.md')} is not a design file: its name must end in .html or .htm`,
    });
    expect(refusal('big.html')).toMatchObject({ problem: 'too_large', message: expect.stringContaining('over 512 KB') });
    expect(refusal('empty.html')).toMatchObject({
      problem: 'no_boards',
      message: expect.stringContaining('<template data-board="home" data-title="Home">'),
    });
  });
});

function page(title: string, ...head: string[]): string {
  return ['<!doctype html>', '<html data-w="390" data-h="844">', `<title>${title}</title>`, ...head, `<body><p>${title}</p></body>`].join('\n');
}

const sheet = (href: string): string => `<link rel="stylesheet" href="${href}">`;

/** Writes each file at its path relative to `root`, folders included. */
function folderOf(root: string, files: Record<string, string>): string {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

describe('readDesign: a design folder (C3 4.4.0)', () => {
  it('reads every page of the folder and of its sections, in show order, one board each', () => {
    const cwd = tempDir('project');
    const folder = folderOf(join(cwd, 'design', 'checkout'), {
      '02-pay.html': page('Pay'),
      '01-cart.html': page('Cart'),
      'Z.htm': page('Z'),
      'a.HTML': page('a'),
      'README.md': '# checkout',
      'kit.css': 'p { margin: 0 }',
      'notes.txt': 'x',
      '_draft.html': page('draft'),
      '.hidden.html': page('hidden'),
      'errors/01-declined.html': page('Declined'),
      'errors/_old.html': page('old'),
      'errors/deep/01-x.html': page('deep'),
      'b-section/01.html': page('B'),
      '_parts/01.html': page('part'),
      '.git/01.html': page('git'),
    });

    const read = readDesign('design/checkout', cwd);
    if (!read.ok) throw new Error(read.message);
    expect(read).toMatchObject({ path: folder, draft: false, html: '', boards: 6 });
    expect(read.pages?.map((p) => p.file)).toEqual([
      '01-cart.html',
      '02-pay.html',
      'Z.htm',
      'a.HTML',
      'b-section/01.html',
      'errors/01-declined.html',
    ]);
    expect(read.pages?.[0]).toEqual({ file: '01-cart.html', html: page('Cart') });
    expect(read.styles).toBeUndefined();
    expect(read.notes).toBeUndefined();

    const scratch = folderOf(join(tempDir('scratch'), 'flow'), { '01.html': page('one') });
    expect(readDesign(scratch, cwd)).toMatchObject({ ok: true, path: scratch, draft: true, boards: 1 });
  });

  it('leaves out the pages past the 24th with a note, and cuts the notes at 8, the last saying how many more', () => {
    const cwd = tempDir('many');
    const pages = (n: number, prefix = '') =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [`${prefix}p${String(i).padStart(2, '0')}.html`, page(`p${i}`)]));
    const leftOut = (file: string) => `page ${file} left out: a design shows up to 24 pages`;
    folderOf(join(cwd, 'thirty'), pages(30));
    folderOf(join(cwd, 'forty'), pages(40, 's/'));

    const thirty = readDesign('thirty', cwd);
    if (!thirty.ok) throw new Error(thirty.message);
    expect(thirty.boards).toBe(24);
    expect(thirty.pages?.at(-1)?.file).toBe('p23.html');
    expect(thirty.notes).toEqual(Array.from({ length: 6 }, (_, i) => leftOut(`p${24 + i}.html`)));

    const forty = readDesign('forty', cwd);
    if (!forty.ok) throw new Error(forty.message);
    expect(forty.notes).toEqual([...Array.from({ length: 7 }, (_, i) => leftOut(`s/p${24 + i}.html`)), 'and 9 more left out']);
  });

  it('counts the pages and their stylesheets together against 1 MB', () => {
    const cwd = tempDir('heavy');
    folderOf(join(cwd, 'heavy'), { '01.html': sheet('kit.css') + 'x'.repeat(900 * 1024), 'kit.css': 'x'.repeat(200 * 1024) });
    folderOf(join(cwd, 'light'), { '01.html': sheet('kit.css') + 'x'.repeat(700 * 1024), 'kit.css': 'x'.repeat(200 * 1024) });
    expect(readDesign('heavy', cwd)).toMatchObject({ ok: false, problem: 'too_large' });
    expect(readDesign('light', cwd)).toMatchObject({ ok: true, boards: 1, styles: [{ file: 'kit.css' }] });
  });
});

describe('readDesign: stylesheets by link (C3 4.4.0)', () => {
  it("reads each linked stylesheet once, keyed by its path from the design's folder, the project's CSS included", () => {
    const cwd = tempDir('project');
    folderOf(cwd, { 'src/app.css': 'body { margin: 0 }' });
    const folder = folderOf(join(cwd, 'design', 'checkout'), {
      '01-cart.html': page('Cart', sheet('kit.css'), sheet('../../src/app.css')),
      '02-pay.html': page('Pay', sheet('./kit.css')),
      'errors/01-declined.html': page('Declined', sheet('../kit.css'), sheet('../theme/dark.css')),
      'kit.css': ':root { --gap: 8px }',
      'theme/dark.css': 'body { background: #111 }',
    });

    const read = readDesign(folder, cwd);
    if (!read.ok) throw new Error(read.message);
    expect(read.styles).toEqual([
      { file: 'kit.css', css: ':root { --gap: 8px }' },
      { file: '../../src/app.css', css: 'body { margin: 0 }' },
      { file: 'theme/dark.css', css: 'body { background: #111 }' },
    ]);
    expect(read.notes).toBeUndefined();

    // A design file's stylesheets are keyed from the folder that holds it.
    writeFileSync(join(cwd, 'design', 'flow.html'), [sheet('checkout/kit.css'), design('a')].join('\n'));
    expect(readDesign('design/flow.html', cwd)).toMatchObject({ ok: true, styles: [{ file: 'checkout/kit.css', css: ':root { --gap: 8px }' }] });

    // A draft links into its own folder or into the session folder.
    const scratch = tempDir('scratch');
    const project = relative(scratch, join(cwd, 'src', 'app.css'));
    writeFileSync(join(scratch, 'local.css'), 'a {}');
    writeFileSync(join(scratch, 'draft.html'), [sheet('local.css'), sheet(project), design('a')].join('\n'));
    expect(readDesign(join(scratch, 'draft.html'), cwd)).toMatchObject({
      ok: true,
      draft: true,
      styles: [
        { file: 'local.css', css: 'a {}' },
        { file: project, css: 'body { margin: 0 }' },
      ],
    });
  });

  it('finds a stylesheet link however it is written, outside every board, and nothing else', () => {
    const cwd = tempDir('links');
    for (const name of 'abcdefghij') writeFileSync(join(cwd, `${name}.css`), name);
    const text = [
      `<LINK REL="Stylesheet" HREF='a.css'>`,
      '<link href=b.css rel=stylesheet>',
      '<link rel="alternate stylesheet" href="c.css" />',
      `<link\n  data-x="1>2"\n  rel='stylesheet'\n  href="d.css">`,
      '<link rel="icon" href="e.css">',
      '<link rel="stylesheet">',
      '<!-- <link rel="stylesheet" href="f.css"> -->',
      '<link-card rel="stylesheet" href="g.css"></link-card>',
      `<script>const tag = '<link rel="stylesheet" href="h.css">';</script>`,
      '<template data-board="a"><link rel="stylesheet" href="i.css"><template><link rel="stylesheet" href="i.css"></template></template>',
      '<link rel="stylesheet" href="a.css">',
      '<template data-board="b"></template>',
      '<link rel="stylesheet" href="j.css">',
    ].join('\n');
    writeFileSync(join(cwd, 'links.html'), text);

    const read = readDesign('links.html', cwd);
    expect(read.ok && read.styles?.map((s) => s.file)).toEqual(['a.css', 'b.css', 'c.css', 'd.css', 'j.css']);
  });

  it('leaves out each stylesheet that fails with a note, and the boards still draw', () => {
    const cwd = tempDir('project');
    const outside = tempDir('outside');
    writeFileSync(join(outside, 'theirs.css'), 'p {}');
    writeFileSync(join(cwd, 'shared.css'), 'shared');
    const folder = folderOf(join(cwd, 'design', 'checkout'), {
      'big.css': 'x'.repeat(CANVAS_STYLE_MAX_BYTES + 1),
      'ok.css': 'ok',
      'dir.css/README.md': 'a folder, not a stylesheet',
    });
    symlinkSync(join(outside, 'theirs.css'), join(folder, 'linked.css'));
    symlinkSync(join(cwd, 'shared.css'), join(folder, 'shared.css'));
    const escape = relative(folder, join(outside, 'theirs.css'));
    const links = ['shared.css', 'missing.css', escape, 'linked.css', 'big.css', 'dir.css', 'theme.scss', 'https://cdn.example/x.css', '/abs.css', 'ok.css'];
    writeFileSync(join(folder, '01.html'), page('one', ...links.map(sheet)));

    const read = readDesign(folder, cwd);
    if (!read.ok) throw new Error(read.message);
    expect(read.boards).toBe(1);
    expect('problem' in read).toBe(false);
    expect(read.styles).toEqual([
      { file: 'shared.css', css: 'shared' },
      { file: 'ok.css', css: 'ok' },
    ]);
    expect(escape.startsWith('../')).toBe(true);
    expect(read.notes).toEqual([
      'stylesheet missing.css left out: not a readable file',
      `stylesheet ${escape} left out: outside the design's folder and the session folder`,
      "stylesheet linked.css left out: outside the design's folder and the session folder",
      'stylesheet big.css left out: over 256 KB',
      'stylesheet dir.css left out: not a readable file',
      'stylesheet theme.scss left out: not a relative path to a .css file',
      'stylesheet https://cdn.example/x.css left out: not a relative path to a .css file',
      'stylesheet /abs.css left out: not a relative path to a .css file',
    ]);
  });

  it('counts a design file and its stylesheets together against 1 MB, refused as too large', () => {
    const cwd = tempDir('heavy-file');
    const half = 'x'.repeat(250 * 1024);
    folderOf(cwd, { 'a.css': half, 'b.css': half, 'c.css': half });
    writeFileSync(join(cwd, 'heavy.html'), design('a') + ['a.css', 'b.css', 'c.css'].map(sheet).join('') + 'x'.repeat(300 * 1024));
    writeFileSync(join(cwd, 'light.html'), design('a') + ['a.css', 'b.css'].map(sheet).join('') + 'x'.repeat(300 * 1024));

    const heavy = readDesign('heavy.html', cwd);
    expect(heavy).toMatchObject({ ok: false, problem: 'too_large' });
    if (heavy.ok) throw new Error('heavy.html was read');
    expect(heavy.message).toBe(`${join(cwd, 'heavy.html')} is over 1 MB with its stylesheets: link fewer or smaller stylesheets`);
    expect(readDesign('light.html', cwd)).toMatchObject({ ok: true, boards: 1, styles: [{ file: 'a.css' }, { file: 'b.css' }] });
  });

  it('reads up to 8 stylesheets a design links', () => {
    const cwd = tempDir('ten');
    const files = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`s${i}.css`, `.s${i} {}`]));
    const names = Object.keys(files);
    folderOf(join(cwd, 'ten'), { ...files, '01.html': page('one', ...names.slice(0, 5).map(sheet)), '02.html': page('two', ...names.map(sheet)) });

    const read = readDesign('ten', cwd);
    if (!read.ok) throw new Error(read.message);
    expect(read.styles?.map((s) => s.file)).toEqual(names.slice(0, 8));
    expect(read.notes).toEqual([
      'stylesheet s8.css left out: a design links up to 8 stylesheets',
      'stylesheet s9.css left out: a design links up to 8 stylesheets',
    ]);
  });
});

describe('composeCanvasComments: the page form (C1 3.4.0)', () => {
  it("names a page by its file with no line, under the folder's path, and closes on the pages", () => {
    const folder = { path: '/p/design/checkout', html: '', pages: [{ file: '01-cart.html', html: '<template data-board="x">' }] };
    const message = composeCanvasComments(folder, '/p', [
      { board: 'errors/01-declined.html', target: { tag: '<a href="../01-cart.html">', text: 'Back' }, body: 'Say why.', trail: ['click "Pay"'] },
      { board: '01-cart.html', body: 'Fine.\nReally.' },
      { board: 'two\nlines.html', body: 'x' },
    ]);

    expect(message).toBe(
      [
        'Canvas comments on design/checkout (3):',
        '',
        '1. page "errors/01-declined.html", <a href="../01-cart.html"> "Back" after: click "Pay"',
        '   Say why.',
        '2. page "01-cart.html", whole page',
        '   Fine.',
        '   Really.',
        '3. page "two lines.html", whole page',
        '   x',
        '',
        'Edit the pages to address these; the canvas follows your edits.',
      ].join('\n'),
    );
    const draft = composeCanvasComments({ ...folder, path: '/tmp/s/checkout' }, '/p', [{ board: '01-cart.html', body: 'x' }]);
    expect(draft.split('\n')[0]).toBe('Canvas comments on /tmp/s/checkout (1):');
  });
});

describe('the canvas panel on the bus (C1 3.3.0, C2 2.1.0)', () => {
  interface Rig {
    harness: Harness;
    ctx: DaemonContext;
    panels: PanelStore;
    ingest: HookIngest;
    sid: string;
    /** The session's folder as the session spells it; a link to `project` when the rig is linked. */
    cwd: string;
    project: string;
    scratch: string;
    inbox: Inbox;
    upserts: Panel[];
    wrote: (filePath: string, tool?: string, sid?: string, cwd?: string) => Promise<void>;
  }

  const harnesses: Harness[] = [];
  const inboxes: Inbox[] = [];

  afterEach(async () => {
    for (const inbox of inboxes.splice(0)) await inbox.close();
    for (const harness of harnesses.splice(0)) await harness.close();
  });

  async function rig(linked = false): Promise<Rig> {
    const harness = await startBus();
    harnesses.push(harness);
    const ctx: DaemonContext = { log, bus: harness.bus, pty: harness.pty, registry: harness.registry, version: TEST_VERSION };
    const panels = new PanelStore(ctx);
    const ingest = createHookIngest(ctx);
    attachCanvas(ctx, panels, ingest);
    const project = tempDir('project');
    const cwd = linked ? linkTo(project) : project;
    const scratch = tempDir('scratch');
    const sid = harness.registry.create({ cwd, name: 'canvas' }).sid;
    const inbox = await connect(harness.port);
    inboxes.push(inbox);
    const upserts: Panel[] = [];
    harness.bus.observe('panel.upsert', ({ panel }) => upserts.push(panel));
    const wrote = async (filePath: string, tool = 'Edit', from = sid, at = cwd): Promise<void> => {
      const body = { hook_event_name: 'PostToolUse', tool_name: tool, tool_input: { file_path: filePath }, cwd: at };
      ingest.enqueue({ event: 'PostToolUse', sid: from, raw: JSON.stringify(body), receivedAt: Date.now() });
      await ingest.drained();
    };
    return { harness, ctx, panels, ingest, sid, cwd, project, scratch, inbox, upserts, wrote };
  }

  const open = (r: Rig, path: string, panelId = 'checkout') =>
    openCanvas({ ctx: r.ctx, panels: r.panels }, r.sid, { panel_id: panelId, title: 'Checkout', path });

  const contentOf = (r: Rig, panelId = 'checkout'): CanvasContent =>
    r.panels.get(r.sid, panelId)?.content as CanvasContent;

  it('opens a file of three boards as one canvas panel, a draft when it is outside the project', async () => {
    const r = await rig();
    const file = join(r.cwd, 'checkout.html');
    writeFileSync(file, design('cart', 'pay', 'done'));

    expect(open(r, 'checkout.html')).toEqual({ ok: true, panel_id: 'checkout', boards: 3, draft: false });
    expect(r.upserts).toHaveLength(1);
    expect(r.upserts[0]).toMatchObject({ panelId: 'checkout', sid: r.sid, kind: 'canvas', title: 'Checkout', placement: 'context', pin: false });
    expect(r.upserts[0]?.content).toEqual({ path: file, draft: false, html: design('cart', 'pay', 'done') });
    const sent = await r.inbox.waitFor((m) => m.t === 'panel.upsert');
    expect(sent.t === 'panel.upsert' && sent.data.panel.kind).toBe('canvas');

    writeFileSync(join(r.scratch, 'flow.html'), design('a'));
    expect(open(r, join(r.scratch, 'flow.html'), 'flow')).toEqual({ ok: true, panel_id: 'flow', boards: 1, draft: true });
    expect(open(r, 'gone.html', 'other')).toEqual({ ok: false, error: expect.stringContaining('not a readable file') });
    expect(r.panels.get(r.sid, 'other')).toBeUndefined();
  });

  it("reads the file again on the session's own Write, Edit or MultiEdit of it, and the same text sends nothing", async () => {
    const r = await rig();
    const file = join(r.cwd, 'checkout.html');
    writeFileSync(file, design('cart'));
    open(r, file);
    const other = r.harness.registry.create({ cwd: r.cwd, name: 'other' }).sid;

    writeFileSync(file, design('cart', 'pay'));
    await r.wrote(file, 'Read');
    await r.wrote(join(r.cwd, 'elsewhere.html'));
    await r.wrote(file, 'Edit', other);
    expect(r.upserts).toHaveLength(1);

    await r.wrote(file, 'Edit');
    expect(r.upserts).toHaveLength(2);
    expect(contentOf(r).html).toBe(design('cart', 'pay'));

    await r.wrote(file, 'Write');
    await r.wrote(file, 'MultiEdit');
    expect(r.upserts).toHaveLength(2);

    // Resolved against the payload's cwd.
    writeFileSync(file, design('cart', 'pay', 'done'));
    await r.wrote('checkout.html', 'MultiEdit');
    expect(contentOf(r).html).toBe(design('cart', 'pay', 'done'));
    writeFileSync(file, design('cart'));
    await r.wrote('../checkout.html', 'Write', r.sid, join(r.cwd, 'src'));
    expect(contentOf(r).html).toBe(design('cart'));
    expect(r.upserts).toHaveLength(4);

    // A payload without a string file_path is ignored.
    r.ingest.enqueue({
      event: 'PostToolUse',
      sid: r.sid,
      raw: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: 42 } }),
      receivedAt: Date.now(),
    });
    await r.ingest.drained();
    expect(r.upserts).toHaveLength(4);
  });

  it('keeps the last render with a notice while the file is gone, and clears it once written again', async () => {
    const r = await rig();
    const file = join(r.cwd, 'checkout.html');
    writeFileSync(file, design('cart'));
    open(r, file);

    rmSync(file);
    await r.wrote(file, 'Write');
    expect(contentOf(r)).toMatchObject({ html: design('cart'), problem: 'missing' });
    await r.wrote(file, 'Write');
    expect(r.upserts).toHaveLength(2);

    writeFileSync(file, '<p>no boards yet</p>');
    await r.wrote(file);
    expect(contentOf(r)).toMatchObject({ html: design('cart'), problem: 'no_boards' });
    writeFileSync(file, design('cart') + 'x'.repeat(CANVAS_MAX_BYTES));
    await r.wrote(file);
    expect(contentOf(r)).toMatchObject({ html: design('cart'), problem: 'too_large' });

    writeFileSync(file, design('cart', 'pay'));
    await r.wrote(file, 'Write');
    expect(contentOf(r)).toEqual({ path: file, draft: false, html: design('cart', 'pay') });
    expect(r.upserts).toHaveLength(5);
  });

  it('follows a write under either spelling of a symbolic link, the file gone included', async () => {
    const r = await rig();
    const file = join(r.scratch, 'checkout.html');
    const linked = join(linkTo(r.scratch), 'checkout.html');
    writeFileSync(file, design('cart'));
    open(r, linked);
    expect(contentOf(r).path).toBe(file);

    writeFileSync(file, design('cart', 'pay'));
    await r.wrote(file);
    expect(contentOf(r).html).toBe(design('cart', 'pay'));
    writeFileSync(file, design('cart'));
    await r.wrote(linked);
    expect(contentOf(r).html).toBe(design('cart'));
    rmSync(file);
    await r.wrote(linked, 'Write');
    expect(contentOf(r)).toMatchObject({ html: design('cart'), problem: 'missing' });
    expect(r.upserts).toHaveLength(4);
  });

  it('takes a file in a project reached through a link for a project file: no save, its comments name it relative', async () => {
    const r = await rig(true);
    r.harness.pty.setPid(r.sid, 4242);
    const file = join(r.project, 'design', 'checkout.html');
    mkdirSync(join(r.project, 'design'));
    writeFileSync(file, design('cart'));

    expect(open(r, file)).toEqual({ ok: true, panel_id: 'checkout', boards: 1, draft: false });
    expect(open(r, 'design/checkout.html')).toEqual({ ok: true, panel_id: 'checkout', boards: 1, draft: false });
    expect(contentOf(r).path).toBe(file);

    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'checkout', reqId: 'kept' });
    const refused = await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'kept');
    expect(refused.data).toMatchObject({ code: 'not_a_draft', msg: `${join('design', 'checkout.html')} is already in the project` });
    r.inbox.send('canvas.send', { sid: r.sid, panelId: 'checkout', reqId: 'send', comments: [{ board: 'cart', body: 'x' }] });
    await r.inbox.waitFor((m) => m.t === 'canvas.send.ok');
    expect(String(r.harness.pty.writes[0]?.data)).toContain(`Canvas comments on ${join('design', 'checkout.html')} (1):`);
  });

  it('saves the draft of a project reached through a link into the real design/ folder', async () => {
    const r = await rig(true);
    const draft = join(r.scratch, 'flow.html');
    writeFileSync(draft, design('a'));
    open(r, draft);

    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'checkout', reqId: 'linked' });
    const ok = await r.inbox.waitFor((m) => m.t === 'canvas.save.ok');
    expect(ok.data).toEqual({ reqId: 'linked', path: join('design', 'flow.html') });
    expect(contentOf(r)).toMatchObject({ savedTo: join(r.project, 'design', 'flow.html'), saved: true });
    expect(readFileSync(join(r.project, 'design', 'flow.html'), 'utf8')).toBe(design('a'));
  });

  it('saves without force onto a target that already holds the text being written', async () => {
    const r = await rig();
    const draft = join(r.scratch, 'checkout.html');
    const target = join(r.cwd, 'design', 'checkout.html');
    writeFileSync(draft, design('cart'));
    mkdirSync(join(r.cwd, 'design'));
    writeFileSync(target, design('cart'));
    open(r, draft);

    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'checkout', reqId: 'same' });
    const ok = await r.inbox.waitFor((m) => m.t === 'canvas.save.ok' || m.t === 'error');
    expect(ok).toMatchObject({ t: 'canvas.save.ok', data: { reqId: 'same', path: join('design', 'checkout.html') } });
    expect(contentOf(r)).toMatchObject({ savedTo: target, saved: true });
    expect(readFileSync(target, 'utf8')).toBe(design('cart'));
  });

  it('saves a draft into design/, overwrites its own copy, and keeps one changed by someone else until force', async () => {
    const r = await rig();
    const draft = join(r.scratch, 'checkout.html');
    writeFileSync(draft, design('cart'));
    open(r, draft);
    const target = join(r.cwd, 'design', 'checkout.html');
    const errors = (): ServerMessage[] => r.inbox.messages.filter((m) => m.t === 'error');
    const age = r.panels.get(r.sid, 'checkout')?.updatedAt;

    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'checkout', reqId: 'save-1' });
    const ok = await r.inbox.waitFor((m) => m.t === 'canvas.save.ok');
    expect(ok.data).toEqual({ reqId: 'save-1', path: join('design', 'checkout.html') });
    expect(r.panels.get(r.sid, 'checkout')?.updatedAt).toBe(age);
    expect(readFileSync(target, 'utf8')).toBe(design('cart'));
    const saved = contentOf(r);
    expect(saved).toMatchObject({ path: draft, draft: true, savedTo: target, saved: true });
    expect(saved.savedHash).toMatch(/^[0-9a-f]{64}$/);
    const marked = r.inbox.messages.findIndex((m) => m.t === 'panel.upsert' && (m.data.panel.content as CanvasContent).saved === true);
    expect(marked).toBeGreaterThanOrEqual(0);
    expect(marked).toBeLessThan(r.inbox.messages.indexOf(ok));
    // The agent keeps editing the draft: the copy is behind, and a second save overwrites it.
    writeFileSync(draft, design('cart', 'pay'));
    await r.wrote(draft);
    expect(contentOf(r)).toMatchObject({ savedTo: target, savedHash: saved.savedHash, saved: false });
    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'checkout', reqId: 'save-2' });
    await r.inbox.waitFor((m) => m.t === 'canvas.save.ok' && m.data.reqId === 'save-2');
    expect(readFileSync(target, 'utf8')).toBe(design('cart', 'pay'));
    expect(contentOf(r).saved).toBe(true);

    // Someone else changes the copy: kept, until the operator says force.
    writeFileSync(target, 'theirs');
    writeFileSync(draft, design('cart', 'pay', 'done'));
    await r.wrote(draft);
    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'checkout', reqId: 'save-3' });
    await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'save-3');
    expect(errors()[0]?.data).toMatchObject({ code: 'target_changed', reqId: 'save-3' });
    expect(readFileSync(target, 'utf8')).toBe('theirs');
    expect(contentOf(r).saved).toBe(false);
    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'checkout', reqId: 'save-4', force: true });
    await r.inbox.waitFor((m) => m.t === 'canvas.save.ok' && m.data.reqId === 'save-4');
    expect(readFileSync(target, 'utf8')).toBe(design('cart', 'pay', 'done'));
    expect(readFileSync(draft, 'utf8')).toBe(design('cart', 'pay', 'done'));
    expect(contentOf(r)).toMatchObject({ path: draft, saved: true });
  });

  it('will not overwrite a target it did not write, and forgets its copy when the panel shows another file', async () => {
    const r = await rig();
    const draft = join(r.scratch, 'checkout.html');
    writeFileSync(draft, design('cart'));
    mkdirSync(join(r.cwd, 'design'));
    writeFileSync(join(r.cwd, 'design', 'checkout.html'), design('theirs'));
    open(r, draft);

    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'checkout', reqId: 'first' });
    const refused = await r.inbox.waitFor((m) => m.t === 'error');
    expect(refused.data).toMatchObject({ code: 'target_changed', reqId: 'first' });
    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'checkout', reqId: 'forced', force: true });
    await r.inbox.waitFor((m) => m.t === 'canvas.save.ok');
    expect(contentOf(r).savedTo).toBe(join(r.cwd, 'design', 'checkout.html'));

    open(r, draft);
    expect(contentOf(r)).toMatchObject({ savedTo: join(r.cwd, 'design', 'checkout.html'), saved: true });
    const second = join(r.scratch, 'second.html');
    writeFileSync(second, design('a'));
    open(r, second);
    expect(contentOf(r)).toEqual({ path: second, draft: true, html: design('a') });
  });

  it('refuses a save with the reqId and writes nothing: unknown panel, not a draft, a session folder that is gone', async () => {
    const r = await rig();
    const errors = (): ServerMessage[] => r.inbox.messages.filter((m) => m.t === 'error');
    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'checkout', reqId: 'missing' });
    await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'missing');
    r.panels.upsert({ panelId: 'notes', sid: r.sid, title: 'Notes', kind: 'markdown', content: '# hi', placement: 'context', pin: false, updatedAt: 1 });
    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'notes', reqId: 'markdown' });
    await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'markdown');

    writeFileSync(join(r.cwd, 'inside.html'), design('a'));
    open(r, 'inside.html', 'inside');
    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'inside', reqId: 'inside' });
    await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'inside');

    writeFileSync(join(r.scratch, 'draft.html'), design('a'));
    open(r, join(r.scratch, 'draft.html'), 'draft');
    rmSync(r.cwd, { recursive: true });
    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'draft', reqId: 'gone' });
    await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'gone');

    expect(errors().map((m) => m.t === 'error' && m.data.code)).toEqual([
      'unknown_panel',
      'unknown_panel',
      'not_a_draft',
      'write_failed',
    ]);
    expect(errors()[3]?.data).toMatchObject({ msg: expect.stringContaining('is gone') });
    expect(existsSync(r.cwd)).toBe(false);
    expect(r.inbox.types()).not.toContain('canvas.save.ok');
  });

  it('types the comments into the session once, submits them, and answers the asker only', async () => {
    const r = await rig();
    r.harness.pty.setPid(r.sid, 4242);
    writeFileSync(join(r.cwd, 'checkout.html'), design('cart', 'pay'));
    open(r, 'checkout.html');
    const watcher = await connect(r.harness.port);
    inboxes.push(watcher);
    const comments: CanvasComment[] = [
      { board: 'pay', target: { tag: '<button>', text: 'Pay' }, body: 'Bigger.', knobs: { theme: 'dark' }, trail: ['click "Add"'] },
      { board: 'cart', body: 'Fine.' },
    ];

    r.inbox.send('canvas.send', { sid: r.sid, panelId: 'checkout', reqId: 'send-1', comments });
    const ok = await r.inbox.waitFor((m) => m.t === 'canvas.send.ok');
    expect(ok.data).toEqual({ reqId: 'send-1', count: 2 });
    const writes = r.harness.pty.writes.filter((w) => w.sid === r.sid).map((w) => String(w.data));
    expect(writes).toEqual([
      `\u001b[200~${composeCanvasComments({ path: join(r.cwd, 'checkout.html'), html: design('cart', 'pay') }, r.cwd, comments)}\u001b[201~\r`,
    ]);
    expect(writes[0]).toContain('Canvas comments on checkout.html (2):');
    expect(writes[0]).toContain('1. board "pay" (line 5), <button> "Pay"');
    await watcher.settle(100);
    expect(watcher.types()).not.toContain('canvas.send.ok');
    // The daemon keeps no comment.
    expect(contentOf(r)).toEqual({ path: join(r.cwd, 'checkout.html'), draft: false, html: design('cart', 'pay') });
  });

  it('refuses a send with the reqId and types nothing: unknown panel, session not running', async () => {
    const r = await rig();
    const comments: CanvasComment[] = [{ board: 'cart', body: 'x' }];
    const errors = (): ServerMessage[] => r.inbox.messages.filter((m) => m.t === 'error');
    r.inbox.send('canvas.send', { sid: r.sid, panelId: 'checkout', reqId: 'missing', comments });
    await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'missing');

    writeFileSync(join(r.cwd, 'checkout.html'), design('cart'));
    open(r, 'checkout.html');
    r.inbox.send('canvas.send', { sid: r.sid, panelId: 'checkout', reqId: 'down', comments });
    await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'down');
    r.harness.pty.setPid(r.sid, 4242);
    r.harness.registry.patch(r.sid, { state: 'parked' });
    r.inbox.send('canvas.send', { sid: r.sid, panelId: 'checkout', reqId: 'parking', comments });
    await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'parking');
    r.inbox.send('canvas.send', { sid: r.sid, panelId: 'checkout', reqId: 'none', comments: [] });
    await r.inbox.waitFor((m) => m.t === 'error' && m.data.code === 'bad_message');

    expect(errors().map((m) => m.t === 'error' && m.data.code)).toEqual([
      'unknown_panel',
      'session_not_running',
      'session_not_running',
      'bad_message',
    ]);
    expect(r.harness.pty.writes).toEqual([]);
  });

  // C3 4.4.0, C2 2.2.0.
  it('opens a folder as one panel of its pages, and follows a new page, an edited page and a linked stylesheet', async () => {
    const r = await rig();
    const folder = folderOf(join(r.cwd, 'design', 'checkout'), {
      '01-cart.html': page('Cart', sheet('../../src/app.css')),
      '02-pay.html': page('Pay'),
      'README.md': '# checkout',
    });

    expect(open(r, 'design/checkout')).toEqual({ ok: true, panel_id: 'checkout', boards: 2, draft: false });
    expect(contentOf(r)).toEqual({
      path: folder,
      draft: false,
      html: '',
      pages: [
        { file: '01-cart.html', html: page('Cart', sheet('../../src/app.css')) },
        { file: '02-pay.html', html: page('Pay') },
      ],
      notes: ['stylesheet ../../src/app.css left out: not a readable file'],
    });

    folderOf(folder, { 'errors/01-declined.html': page('Declined') });
    await r.wrote(join(folder, 'errors', '01-declined.html'), 'Write');
    expect(contentOf(r).pages?.map((p) => p.file)).toEqual(['01-cart.html', '02-pay.html', 'errors/01-declined.html']);
    expect(r.upserts).toHaveLength(2);

    writeFileSync(join(folder, '02-pay.html'), page('Payment'));
    await r.wrote('design/checkout/02-pay.html');
    expect(r.upserts).toHaveLength(3);
    const [before, after] = r.upserts.slice(1).map((p) => (p.content as CanvasContent).pages ?? []);
    expect(after?.filter((p, i) => p.html !== before?.[i]?.html).map((p) => p.file)).toEqual(['02-pay.html']);

    // Neither the README nor a stylesheet no page links is shown.
    writeFileSync(join(folder, 'README.md'), '# checkout\n- decided: two steps');
    await r.wrote(join(folder, 'README.md'));
    folderOf(r.cwd, { 'src/other.css': 'p {}' });
    await r.wrote(join(r.cwd, 'src', 'other.css'), 'Write');
    expect(r.upserts).toHaveLength(3);

    // The linked stylesheet, outside the folder, written at last: read, and its note gone.
    folderOf(r.cwd, { 'src/app.css': 'body { margin: 0 }' });
    await r.wrote('src/app.css', 'Write');
    expect(contentOf(r).styles).toEqual([{ file: '../../src/app.css', css: 'body { margin: 0 }' }]);
    expect(contentOf(r).notes).toBeUndefined();
    expect(r.upserts).toHaveLength(4);

    // A design file follows the stylesheet it links too.
    writeFileSync(join(r.cwd, 'design', 'flow.html'), [sheet('../src/app.css'), design('a')].join('\n'));
    open(r, 'design/flow.html', 'flow');
    writeFileSync(join(r.cwd, 'src', 'app.css'), 'body { margin: 4px }');
    await r.wrote(join(r.cwd, 'src', 'app.css'));
    expect(contentOf(r, 'flow').styles).toEqual([{ file: '../src/app.css', css: 'body { margin: 4px }' }]);
    expect(contentOf(r).styles).toEqual([{ file: '../../src/app.css', css: 'body { margin: 4px }' }]);

    rmSync(folder, { recursive: true });
    await r.wrote(join(folder, '02-pay.html'), 'Write');
    expect(contentOf(r)).toMatchObject({ problem: 'missing', pages: [{ file: '01-cart.html' }, { file: '02-pay.html' }, { file: 'errors/01-declined.html' }] });
  });

  it('saves a draft folder into design/<folder>/, hashing the copy it left, and keeps a changed copy until force', async () => {
    const r = await rig();
    const files = {
      '01-cart.html': page('Cart', sheet('kit.css')),
      'kit.css': 'p {}',
      'README.md': '# checkout',
      '_draft.html': page('d'),
      'errors/01-declined.html': page('Declined'),
    };
    const draft = folderOf(join(r.scratch, 'checkout'), { ...files, 'notes.txt': 'not a design file', 'errors/deep/x.html': 'too deep' });
    open(r, draft);
    const target = join(r.cwd, 'design', 'checkout');
    const listed = (): string[] => (readdirSync(target, { recursive: true }) as string[]).sort();

    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'checkout', reqId: 'save-1' });
    const ok = await r.inbox.waitFor((m) => m.t === 'canvas.save.ok');
    expect(ok.data).toEqual({ reqId: 'save-1', path: join('design', 'checkout') });
    expect(listed()).toEqual(['01-cart.html', 'README.md', '_draft.html', 'errors', 'errors/01-declined.html', 'kit.css']);
    expect(readFileSync(join(target, 'errors', '01-declined.html'), 'utf8')).toBe(page('Declined'));
    const hash = sha(Object.entries(files).map(([file, text]) => `${file}\t${sha(text)}\n`).sort().join(''));
    expect(contentOf(r)).toMatchObject({ path: draft, draft: true, savedTo: target, savedHash: hash, saved: true });

    // The README is no page, yet the copy is now behind.
    writeFileSync(join(draft, 'README.md'), '# checkout\n- open: errors');
    await r.wrote(join(draft, 'README.md'));
    expect(contentOf(r).saved).toBe(false);

    // Someone else changes the copy: nothing is written until force, and nothing is ever deleted.
    writeFileSync(join(target, '01-cart.html'), 'theirs');
    folderOf(draft, { '02-pay.html': page('Pay') });
    await r.wrote(join(draft, '02-pay.html'), 'Write');
    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'checkout', reqId: 'save-2' });
    const refused = await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'save-2');
    expect(refused.data).toMatchObject({ code: 'target_changed', msg: `${join('design', 'checkout')} was changed since the last save` });
    expect(readFileSync(join(target, '01-cart.html'), 'utf8')).toBe('theirs');
    expect(readFileSync(join(target, 'README.md'), 'utf8')).toBe('# checkout');
    expect(existsSync(join(target, '02-pay.html'))).toBe(false);

    writeFileSync(join(target, 'extra.html'), 'only theirs');
    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'checkout', reqId: 'save-3', force: true });
    await r.inbox.waitFor((m) => m.t === 'canvas.save.ok' && m.data.reqId === 'save-3');
    expect(readFileSync(join(target, '01-cart.html'), 'utf8')).toBe(page('Cart', sheet('kit.css')));
    expect(readFileSync(join(target, '02-pay.html'), 'utf8')).toBe(page('Pay'));
    expect(readFileSync(join(target, 'extra.html'), 'utf8')).toBe('only theirs');
    expect(contentOf(r).saved).toBe(true);

    // Its own copy is overwritten without asking; a file only the copy has stays.
    writeFileSync(join(draft, 'kit.css'), 'p { margin: 0 }');
    await r.wrote(join(draft, 'kit.css'));
    expect(contentOf(r).saved).toBe(false);
    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'checkout', reqId: 'save-4' });
    await r.inbox.waitFor((m) => m.t === 'canvas.save.ok' && m.data.reqId === 'save-4');
    expect(readFileSync(join(target, 'kit.css'), 'utf8')).toBe('p { margin: 0 }');
    expect(contentOf(r).saved).toBe(true);
    expect(listed().filter((file) => file.endsWith('.tmp'))).toEqual([]);
    expect(listed()).toContain('extra.html');
  });

  it('keeps a page removed from the draft in the copy, and saves again and again without asking', async () => {
    const r = await rig();
    const draft = folderOf(join(r.scratch, 'flow'), { '01.html': page('one'), '02.html': page('two'), '03.html': page('three') });
    open(r, draft, 'flow');
    const target = join(r.cwd, 'design', 'flow');
    const save = async (reqId: string, force = false): Promise<ServerMessage> => {
      r.inbox.send('canvas.save', { sid: r.sid, panelId: 'flow', reqId, ...(force ? { force: true } : {}) });
      return r.inbox.waitFor((m) => (m.t === 'canvas.save.ok' || m.t === 'error') && m.data.reqId === reqId);
    };
    const copyHash = (): string => {
      const files = (readdirSync(target, { recursive: true }) as string[]).filter((file) => file.endsWith('.html')).sort();
      return sha(files.map((file) => `${file}\t${sha(readFileSync(join(target, file), 'utf8'))}\n`).join(''));
    };
    expect((await save('first')).t).toBe('canvas.save.ok');

    // Removed from the draft, saved, then another page changed and saved again: the copy keeps it.
    rmSync(join(draft, '02.html'));
    await r.wrote(join(draft, '02.html'), 'Write');
    expect((await save('removed')).t).toBe('canvas.save.ok');
    writeFileSync(join(draft, '01.html'), page('one, again'));
    await r.wrote(join(draft, '01.html'));
    expect((await save('changed')).t).toBe('canvas.save.ok');
    expect(readFileSync(join(target, '01.html'), 'utf8')).toBe(page('one, again'));
    expect(readFileSync(join(target, '02.html'), 'utf8')).toBe(page('two'));
    expect(contentOf(r, 'flow')).toMatchObject({ savedHash: copyHash(), saved: true });

    // The page only the copy has leaves `saved` true; a changed draft page clears it; the save brings it back.
    writeFileSync(join(draft, '03.html'), page('three, again'));
    await r.wrote(join(draft, '03.html'));
    expect(contentOf(r, 'flow').saved).toBe(false);
    expect((await save('again')).t).toBe('canvas.save.ok');
    expect(contentOf(r, 'flow').saved).toBe(true);

    // A file someone added to the copy changes its hash: refused once a file being written differs.
    writeFileSync(join(target, 'notes.md'), '# theirs');
    writeFileSync(join(draft, '03.html'), page('three, at last'));
    await r.wrote(join(draft, '03.html'));
    expect((await save('added')).data).toMatchObject({ code: 'target_changed' });
    expect(readFileSync(join(target, '03.html'), 'utf8')).toBe(page('three, again'));
    expect((await save('forced', true)).t).toBe('canvas.save.ok');
    expect(readFileSync(join(target, '03.html'), 'utf8')).toBe(page('three, at last'));
    expect(readFileSync(join(target, 'notes.md'), 'utf8')).toBe('# theirs');

    // With nothing being written that differs, an added file refuses nothing.
    writeFileSync(join(target, 'theirs.css'), 'p {}');
    expect((await save('unchanged')).t).toBe('canvas.save.ok');
    expect(contentOf(r, 'flow').saved).toBe(true);
  });

  it('will not write a draft folder over a target it did not write, unless it already holds the copy', async () => {
    const r = await rig();
    const draft = folderOf(join(r.scratch, 'flow'), { '01.html': page('one'), '02.html': page('two') });
    const target = folderOf(join(r.cwd, 'design', 'flow'), { '01.html': 'not ours' });
    open(r, draft, 'flow');

    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'flow', reqId: 'theirs' });
    await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'theirs' && m.data.code === 'target_changed');
    expect(existsSync(join(target, '02.html'))).toBe(false);

    writeFileSync(join(target, '01.html'), page('one'));
    r.inbox.send('canvas.save', { sid: r.sid, panelId: 'flow', reqId: 'same' });
    await r.inbox.waitFor((m) => m.t === 'canvas.save.ok' && m.data.reqId === 'same');
    expect(readFileSync(join(target, '02.html'), 'utf8')).toBe(page('two'));
  });

  // C1 3.4.0.
  it('lists the designs of design/ by name, up to 100, and none without a design/', async () => {
    const r = await rig();
    r.inbox.send('canvas.list', { sid: r.sid, reqId: 'none' });
    const none = await r.inbox.waitFor((m) => m.t === 'canvas.list.ok' && m.data.reqId === 'none');
    expect(none.data).toEqual({ reqId: 'none', designs: [] });

    folderOf(join(r.cwd, 'design'), {
      'b.html': design('a'),
      'C.htm': design('a'),
      'notes.md': '# not a design',
      'a/01.html': page('one'),
      'sec/x/01.html': page('in a section'),
      'empty/README.md': '# no page',
      'drafts/_wip.html': page('skipped'),
    });
    folderOf(r.scratch, { '01.html': page('elsewhere') });
    symlinkSync(r.scratch, join(r.cwd, 'design', 'elsewhere'), 'dir');
    r.inbox.send('canvas.list', { sid: r.sid, reqId: 'list' });
    const list = await r.inbox.waitFor((m) => m.t === 'canvas.list.ok' && m.data.reqId === 'list');
    expect(list.data).toEqual({
      reqId: 'list',
      designs: [
        { name: 'C.htm', path: 'design/C.htm', folder: false },
        { name: 'a', path: 'design/a', folder: true },
        { name: 'b.html', path: 'design/b.html', folder: false },
        { name: 'sec', path: 'design/sec', folder: true },
      ],
    });

    for (let i = 0; i < CANVAS_DESIGNS_MAX; i++) writeFileSync(join(r.cwd, 'design', `z${String(i).padStart(3, '0')}.html`), design('a'));
    r.inbox.send('canvas.list', { sid: r.sid, reqId: 'many' });
    const many = await r.inbox.waitFor((m) => m.t === 'canvas.list.ok' && m.data.reqId === 'many');
    const designs = many.t === 'canvas.list.ok' ? many.data.designs : [];
    expect(designs).toHaveLength(CANVAS_DESIGNS_MAX);
    expect(designs.at(-1)?.name).toBe('z095.html');

    r.inbox.send('canvas.list', { sid: 'nobody', reqId: 'who' });
    const refused = await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'who');
    expect(refused.data).toMatchObject({ code: 'unknown_session' });
  });

  it('opens a design as panel design-<slug>, and answers with the panel already showing it', async () => {
    const r = await rig();
    const long = `${'Long name '.repeat(8)}.html`;
    folderOf(join(r.cwd, 'design'), {
      'onboarding/01.html': page('one'),
      'Check out.flow.html': design('a', 'b'),
      [long]: design('a'),
    });

    r.inbox.send('canvas.open', { sid: r.sid, reqId: 'open-1', path: 'design/onboarding' });
    const ok = await r.inbox.waitFor((m) => m.t === 'canvas.open.ok');
    expect(ok.data).toEqual({ reqId: 'open-1', panelId: 'design-onboarding' });
    const upserted = r.inbox.messages.findIndex((m) => m.t === 'panel.upsert' && m.data.panel.panelId === 'design-onboarding');
    expect(upserted).toBeGreaterThanOrEqual(0);
    expect(upserted).toBeLessThan(r.inbox.messages.indexOf(ok));
    expect(r.panels.get(r.sid, 'design-onboarding')).toMatchObject({
      title: 'onboarding',
      kind: 'canvas',
      placement: 'context',
      pin: false,
      content: { path: join(r.cwd, 'design', 'onboarding'), draft: false, html: '' },
    });

    const upserts = r.upserts.length;
    r.inbox.send('canvas.open', { sid: r.sid, reqId: 'open-2', path: join(r.cwd, 'design', 'onboarding') });
    const again = await r.inbox.waitFor((m) => m.t === 'canvas.open.ok' && m.data.reqId === 'open-2');
    expect(again.data).toEqual({ reqId: 'open-2', panelId: 'design-onboarding' });
    expect(r.upserts).toHaveLength(upserts);

    // The agent's own panel for that design answers.
    open(r, 'design/Check out.flow.html');
    r.inbox.send('canvas.open', { sid: r.sid, reqId: 'open-3', path: 'design/Check out.flow.html' });
    const agents = await r.inbox.waitFor((m) => m.t === 'canvas.open.ok' && m.data.reqId === 'open-3');
    expect(agents.data).toEqual({ reqId: 'open-3', panelId: 'checkout' });
    r.panels.remove(r.sid, 'checkout');
    r.inbox.send('canvas.open', { sid: r.sid, reqId: 'open-4', path: 'design/Check out.flow.html' });
    const slugged = await r.inbox.waitFor((m) => m.t === 'canvas.open.ok' && m.data.reqId === 'open-4');
    expect(slugged.data).toEqual({ reqId: 'open-4', panelId: 'design-check-out-flow-html' });
    expect(r.panels.get(r.sid, 'design-check-out-flow-html')?.title).toBe('Check out.flow.html');

    r.inbox.send('canvas.open', { sid: r.sid, reqId: 'open-5', path: `design/${long}` });
    const cut = await r.inbox.waitFor((m) => m.t === 'canvas.open.ok' && m.data.reqId === 'open-5');
    const panelId = cut.t === 'canvas.open.ok' ? cut.data.panelId : '';
    expect(panelId).toMatch(/^design-long-name-[a-z0-9-]*[a-z0-9]$/);
    expect(panelId.length).toBeLessThanOrEqual(64);
    expect(r.panels.get(r.sid, panelId)?.title).toHaveLength(60);
  });

  it('refuses to open anything but a direct child of design/ that is a design, with the reqId', async () => {
    const r = await rig();
    folderOf(join(r.cwd, 'design'), {
      'nested/inner/01.html': page('too deep'),
      'empty/README.md': '# no page',
      'big.html': design('a') + 'x'.repeat(CANVAS_MAX_BYTES),
      'blank.html': '<p>no board</p>',
      'notes.md': '# notes',
    });
    folderOf(r.cwd, { 'src/a.html': design('a'), 'top.html': design('a') });
    folderOf(r.scratch, { '01.html': page('elsewhere') });
    symlinkSync(r.scratch, join(r.cwd, 'design', 'elsewhere'), 'dir');
    const cases: Array<[string, string]> = [
      ['src/a.html', 'not a direct child of design/'],
      ['design/nested/inner', 'not a direct child of design/'],
      ['design/../top.html', 'not a direct child of design/'],
      ['design', 'not a direct child of design/'],
      ['design/elsewhere', 'not a direct child of design/'],
      ['design/empty', 'holds no page'],
      ['design/big.html', 'over 512 KB'],
      ['design/blank.html', '<template data-board="home"'],
      ['design/notes.md', 'must end in .html or .htm'],
      ['design/gone.html', 'not a readable file'],
    ];
    for (const [path, reason] of cases) {
      r.inbox.send('canvas.open', { sid: r.sid, reqId: path, path });
      const refused = await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === path);
      expect(refused.data).toMatchObject({ code: 'not_a_design', msg: expect.stringContaining(reason) });
    }
    r.inbox.send('canvas.open', { sid: 'nobody', reqId: 'who', path: 'design/a.html' });
    const unknown = await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'who');
    expect(unknown.data).toMatchObject({ code: 'unknown_session' });
    expect(r.upserts).toEqual([]);
    expect(r.inbox.types()).not.toContain('canvas.open.ok');
  });

  it('refuses canvas.open with panels_off while panels.html is off, as ui_canvas_open does', async () => {
    const r = await rig();
    const config = homePaths(process.env['AUGDECK_HOME'] as string).config;
    folderOf(join(r.cwd, 'design'), { 'a.html': design('a') });
    writeFileSync(config, JSON.stringify({ panels: { html: false } }));
    try {
      r.inbox.send('canvas.open', { sid: r.sid, reqId: 'off', path: 'design/a.html' });
      const refused = await r.inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'off');
      expect(refused.data).toEqual({ code: 'panels_off', msg: 'panels.html is off in config.json', reqId: 'off' });
    } finally {
      rmSync(config, { force: true });
    }
    expect(r.upserts).toEqual([]);
    r.inbox.send('canvas.open', { sid: r.sid, reqId: 'on', path: 'design/a.html' });
    await r.inbox.waitFor((m) => m.t === 'canvas.open.ok' && m.data.reqId === 'on');
  });
});

describe('ui_canvas_open and the refresh, through the daemon (C3 4.3.0, C2 2.1.0)', () => {
  let daemon: Daemon;
  let sid: string;
  let cwd: string;
  let inbox: Inbox;
  const clients: Client[] = [];
  const previousCmd = process.env['AUGDECK_CMD'];

  beforeAll(async () => {
    // The tab runs `cat`: nothing in it fires hooks or reads the paste while the test speaks.
    process.env['AUGDECK_CMD'] = 'cat';
    cwd = mkdtempSync(join(tmpdir(), 'augdeck-canvas-daemon-'));
    daemon = await startDaemon({ port: 0 });
    sid = daemon.context.registry.create({ cwd, name: 'canvas' }).sid;
    inbox = await connect(daemon.port);
  });

  afterAll(async () => {
    for (const client of clients) await client.close();
    await inbox.close();
    await daemon.close();
    rmSync(cwd, { recursive: true, force: true });
    if (previousCmd === undefined) delete process.env['AUGDECK_CMD'];
    else process.env['AUGDECK_CMD'] = previousCmd;
  });

  async function call(name: string, args: Record<string, unknown>): Promise<{ isError: boolean; text: string; structured: unknown }> {
    const client = new Client({ name: 'augdeck-test', version: '0.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${daemon.port}/mcp`), {
        requestInit: { headers: { [SESSION_HEADER]: sid } },
      }),
    );
    clients.push(client);
    const result = await client.callTool({ name, arguments: args });
    const [first] = (result.content ?? []) as Array<{ text?: string }>;
    return { isError: result.isError === true, text: first?.text ?? '', structured: result.structuredContent };
  }

  const canvasUpsert = (html: string) => (m: ServerMessage) =>
    m.t === 'panel.upsert' && m.data.panel.kind === 'canvas' && (m.data.panel.content as CanvasContent).html === html;

  it('opens three boards in one panel and follows an Edit of the file with no other call', async () => {
    writeFileSync(join(cwd, 'checkout.html'), design('cart', 'pay', 'done'));
    const opened = await call('ui_canvas_open', { panel_id: 'checkout', title: 'Checkout', path: 'checkout.html' });
    expect(opened).toMatchObject({ isError: false, structured: { ok: true, panel_id: 'checkout', boards: 3, draft: false } });
    await inbox.waitFor(canvasUpsert(design('cart', 'pay', 'done')));

    writeFileSync(join(cwd, 'checkout.html'), design('cart', 'pay'));
    const response = await fetch(`http://127.0.0.1:${daemon.port}/hooks/PostToolUse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [SESSION_HEADER]: sid },
      body: JSON.stringify({
        hook_event_name: 'PostToolUse',
        tool_name: 'Edit',
        tool_input: { file_path: join(cwd, 'checkout.html'), old_string: 'x', new_string: 'y' },
        cwd,
      }),
    });
    expect(response.status).toBe(200);
    const refreshed = await inbox.waitFor(canvasUpsert(design('cart', 'pay')));
    expect(refreshed.t === 'panel.upsert' && refreshed.data.panel.panelId).toBe('checkout');
  });

  it('refuses each unusable file and the reserved panel id with one isError line', async () => {
    writeFileSync(join(cwd, 'notes.txt'), design('a'));
    writeFileSync(join(cwd, 'big.html'), design('a') + 'x'.repeat(CANVAS_MAX_BYTES));
    writeFileSync(join(cwd, 'blank.html'), '<p>nothing</p>');
    writeFileSync(join(cwd, 'ok.html'), design('a'));
    const refusals: Array<[string, string, string]> = [
      ['gone', 'gone.html', 'is not a readable file'],
      ['notes', 'notes.txt', 'must end in .html or .htm'],
      ['big', 'big.html', 'is over 512 KB'],
      ['blank', 'blank.html', '<template data-board="home" data-title="Home">'],
      ['augdeck-diff', 'ok.html', 'augdeck-diff'],
    ];
    for (const [panelId, path, expected] of refusals) {
      const result = await call('ui_canvas_open', { panel_id: panelId, title: 'x', path });
      expect(result.isError).toBe(true);
      expect(result.text.split('\n')).toHaveLength(1);
      expect(result.text).toContain(expected);
    }
  });

  it('opens a folder of pages, and refuses a folder with no page in one isError line', async () => {
    folderOf(join(cwd, 'flow'), { '01.html': '<title>One</title>', 'errors/01.html': '<title>Declined</title>' });
    mkdirSync(join(cwd, 'hollow'));
    const opened = await call('ui_canvas_open', { panel_id: 'flow', title: 'Flow', path: 'flow' });
    expect(opened).toMatchObject({ isError: false, structured: { ok: true, panel_id: 'flow', boards: 2, draft: false } });
    const refused = await call('ui_canvas_open', { panel_id: 'hollow', title: 'Hollow', path: 'hollow' });
    expect(refused.isError).toBe(true);
    expect(refused.text.split('\n')).toHaveLength(1);
    expect(refused.text).toContain('holds no page');
  });

  // Boards run in the cage html and app run in: revoking panels.html revokes the canvas too.
  it('refuses ui_canvas_open with one isError line while panels.html is off, and opens once it is back', async () => {
    const config = homePaths(process.env['AUGDECK_HOME'] as string).config;
    writeFileSync(join(cwd, 'gated.html'), design('a'));
    writeFileSync(config, JSON.stringify({ panels: { html: false } }));
    try {
      const refused = await call('ui_canvas_open', { panel_id: 'gated', title: 'Gated', path: 'gated.html' });
      expect(refused).toMatchObject({ isError: true, text: 'panel kind "canvas" is not yet enabled' });
    } finally {
      rmSync(config, { force: true });
    }
    expect(inbox.messages.some((m) => m.t === 'panel.upsert' && m.data.panel.panelId === 'gated')).toBe(false);
    const opened = await call('ui_canvas_open', { panel_id: 'gated', title: 'Gated', path: 'gated.html' });
    expect(opened).toMatchObject({ isError: false, structured: { ok: true, panel_id: 'gated', boards: 1 } });
  });

  it('sends ui_panel_upsert with kind "canvas" to ui_canvas_open, whatever the content', async () => {
    for (const content of [{ path: 'ok.html' }, { html: '<p>hi</p>' }, '<p>hi</p>']) {
      const result = await call('ui_panel_upsert', { panel_id: 'door', title: 'Door', kind: 'canvas', content });
      expect(result.isError).toBe(true);
      expect(result.text.split('\n')).toHaveLength(1);
      expect(result.text).toContain('ui_canvas_open(panel_id, title, path)');
    }
    expect(inbox.messages.some((m) => m.t === 'panel.upsert' && m.data.panel.panelId === 'door')).toBe(false);
  });
});
