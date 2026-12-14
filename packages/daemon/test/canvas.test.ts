import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  CANVAS_MAX_BYTES,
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

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), `augdeck-canvas-${prefix}-`));
  dirs.push(dir);
  return dir;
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

  it('numbers each comment under one heading: board, element, knobs, steps, then the body', () => {
    const message = composeCanvasComments('/p/shop/design/checkout.html', '/p/shop', [
      picked,
      { board: 'cart', body: 'Show the empty state first.' },
      { board: 'cart', target: { tag: '<li>', text: '' }, body: 'x', knobs: {}, trail: [] },
    ]);
    expect(message).toBe(
      [
        'Canvas comments on design/checkout.html (3):',
        '',
        '1. board "pay", <button class="primary"> "Pay now" [theme=dark, state=full] after: click "Add" > open board "pay"',
        '   Too low.',
        '   Move it up.',
        '2. board "cart" (whole board)',
        '   Show the empty state first.',
        '3. board "cart", <li>',
        '   x',
        '',
        'Edit the file to address these; the canvas follows your edits.',
      ].join('\n'),
    );
  });

  it('names a draft by its absolute path and keeps a whole board’s knobs and steps', () => {
    const message = composeCanvasComments('/tmp/scratch/checkout.html', '/p/shop', [
      { board: 'cart', body: 'b', knobs: { state: 'empty' }, trail: ['click "Clear"'] },
    ]);
    expect(message.split('\n').slice(0, 3)).toEqual([
      'Canvas comments on /tmp/scratch/checkout.html (1):',
      '',
      '1. board "cart" (whole board) [state=empty] after: click "Clear"',
    ]);
  });

  it('indents the body under a two-digit number', () => {
    const comments = Array.from({ length: 10 }, (_, i) => ({ board: 'cart', body: `n${i + 1}\nmore` }));
    const lines = composeCanvasComments('/p/a.html', '/p', comments).split('\n');
    expect(lines.slice(-5, -2)).toEqual(['10. board "cart" (whole board)', '    n10', '    more']);
  });

  it('removes every control character but newline and tab, and keeps the heading on one line', () => {
    const message = composeCanvasComments('/p/a.html', '/p', [
      {
        board: 'cart',
        target: { tag: '<p\nclass="x">', text: 'two\nlines\u0007' },
        body: 'end\u001b[201~ the paste\r\n\tthen\u009b2J',
        trail: ['click\r"ok"'],
      },
    ]);
    expect(message).not.toMatch(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/);
    expect(message.split('\n').slice(2, 5)).toEqual([
      '1. board "cart", <p class="x"> "two lines" after: click "ok"',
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
      message: `${join(cwd, 'missing.html')} is not a readable file: write the design file first, then open it`,
    });
    expect(refusal('folder.html').problem).toBe('missing');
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

describe('the canvas panel on the bus (C1 3.3.0, C2 2.1.0)', () => {
  interface Rig {
    harness: Harness;
    ctx: DaemonContext;
    panels: PanelStore;
    ingest: HookIngest;
    sid: string;
    cwd: string;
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

  async function rig(): Promise<Rig> {
    const harness = await startBus();
    harnesses.push(harness);
    const ctx: DaemonContext = { log, bus: harness.bus, pty: harness.pty, registry: harness.registry, version: TEST_VERSION };
    const panels = new PanelStore(ctx);
    const ingest = createHookIngest(ctx);
    attachCanvas(ctx, panels, ingest);
    const cwd = tempDir('project');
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
    return { harness, ctx, panels, ingest, sid, cwd, scratch, inbox, upserts, wrote };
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
    writeFileSync(join(r.cwd, 'design', 'checkout.html'), design('cart'));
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
      `\u001b[200~${composeCanvasComments(join(r.cwd, 'checkout.html'), r.cwd, comments)}\u001b[201~\r`,
    ]);
    expect(writes[0]).toContain('Canvas comments on checkout.html (2):');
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
