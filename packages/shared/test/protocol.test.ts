import { describe, expect, it } from 'vitest';
import {
  clientDataSchemas,
  decodePtyFrame,
  encodeClientMessage,
  encodePtyFrame,
  encodeServerMessage,
  parseClientMessage,
  parseServerMessage,
  serverDataSchemas,
} from '../src/protocol.js';
import { augdeckHome, augdeckPort, DEFAULT_PORT } from '../src/constants.js';
import {
  CANVAS_BODY_MAX,
  CANVAS_BOARDS_MAX,
  CANVAS_COMMENTS_MAX,
  CANVAS_DESIGN_MAX_BYTES,
  CANVAS_DESIGNS_MAX,
  CANVAS_MAX_BYTES,
  CANVAS_NOTES_MAX,
  CANVAS_STYLE_MAX_BYTES,
  CANVAS_STYLES_MAX,
  CANVAS_TRAIL_MAX,
  panelKindSchema,
  parsePanelContent,
  toolPanelKindSchema,
} from '../src/types.js';

describe('envelope roundtrip', () => {
  it('encodes and parses a server message', () => {
    const raw = encodeServerMessage('pong', {}, 12, 1754150400000);
    const parsed = parseServerMessage(raw);
    expect(parsed).toEqual({
      ok: true,
      value: { v: 1, seq: 12, ts: 1754150400000, t: 'pong', data: {} },
    });
  });

  it('encodes client messages with seq 0', () => {
    const raw = encodeClientMessage('attach', { sid: 's_1', cols: 80, rows: 24 }, 1);
    const parsed = parseClientMessage(raw);
    expect(parsed.ok && parsed.value.seq).toBe(0);
  });

  it('reports invalid json instead of throwing', () => {
    expect(parseServerMessage('{nope')).toEqual({ ok: false, error: 'invalid json' });
  });

  it('rejects an unknown message type', () => {
    const raw = JSON.stringify({ v: 1, seq: 1, ts: 1, t: 'nope', data: {} });
    expect(parseServerMessage(raw).ok).toBe(false);
  });

  it('rejects a wrong protocol version', () => {
    const raw = JSON.stringify({ v: 2, seq: 1, ts: 1, t: 'pong', data: {} });
    expect(parseServerMessage(raw).ok).toBe(false);
  });
});

describe('message registries', () => {
  it('keeps every union member reachable by type', () => {
    for (const t of Object.keys(clientDataSchemas)) {
      const raw = JSON.stringify({ v: 1, seq: 0, ts: 1, t, data: {} });
      const parsed = parseClientMessage(raw);
      expect(parsed.ok || parsed.error).not.toBe('invalid json');
    }
    expect(Object.keys(serverDataSchemas)).toContain('hello');
  });

  it('reads a hello from a daemon older than C1 2.7.0 as one with no reports', () => {
    const parsed = serverDataSchemas.hello.parse({
      serverVersion: '0.6.0',
      daemonId: 'd1',
      hostName: 'h',
      seq: 0,
      sessions: [],
      panels: [],
      layouts: [],
      keybindings: null,
    });
    expect(parsed.feedback).toEqual([]);
  });

  it('reads a hello from a daemon older than C1 3.7.0 as one with no glossaries', () => {
    const parsed = serverDataSchemas.hello.parse({
      serverVersion: '0.12.0',
      daemonId: 'd1',
      hostName: 'h',
      seq: 0,
      sessions: [],
      panels: [],
      layouts: [],
      keybindings: null,
    });
    expect(parsed.glossaries).toEqual([]);
  });
});

describe('pty frames', () => {
  it('roundtrips payload and streamId', () => {
    const payload = new TextEncoder().encode('hello pty');
    const frame = encodePtyFrame(4242, payload);
    const decoded = decodePtyFrame(frame);
    expect(decoded?.streamId).toBe(4242);
    expect(new TextDecoder().decode(decoded?.payload)).toBe('hello pty');
  });

  it('returns null for a foreign frame kind', () => {
    expect(decodePtyFrame(new Uint8Array([0x09, 0, 1, 65]))).toBeNull();
  });

  it('returns null for a truncated frame', () => {
    expect(decodePtyFrame(new Uint8Array([0x01, 0]))).toBeNull();
  });
});

describe('panel content', () => {
  it('validates per kind', () => {
    expect(parsePanelContent('markdown', '# hi').success).toBe(true);
    expect(parsePanelContent('tasklist', { tasks: [] }).success).toBe(true);
    expect(parsePanelContent('tasklist', '# hi').success).toBe(false);
    expect(parsePanelContent('diff', { unified: '--- a\n+++ b\n' }).success).toBe(true);
    expect(parsePanelContent('table', { columns: ['a'], rows: [['1']] }).success).toBe(true);
  });

  // C3 4.1.0: the per-file fields are optional, and only the daemon's own diff may be empty.
  it('reads a diff with per-file fields, and an empty one only when git wrote it', () => {
    const file = {
      path: 'src/a.ts',
      oldPath: 'src/b.ts',
      unified: '',
      status: 'renamed',
      additions: 0,
      deletions: 0,
      generated: false,
      binary: false,
      omitted: true,
    };
    expect(parsePanelContent('diff', { files: [file] }).success).toBe(true);
    expect(parsePanelContent('diff', { files: [{ path: 'a', unified: '' }] }).success).toBe(true);
    expect(
      parsePanelContent('diff', { files: [], source: { kind: 'git', scope: 'uncommitted' } }).success,
    ).toBe(true);
    expect(parsePanelContent('diff', { files: [] }).success).toBe(false);
    expect(parsePanelContent('diff', { files: [{ ...file, status: 'copied' }] }).success).toBe(false);
    expect(
      parsePanelContent('diff', { files: [file], source: { kind: 'git', scope: 'staged' } }).success,
    ).toBe(false);
  });

  // C3 4.2.0: comments beside either shape, the daemon's review beside them.
  it('reads comments and a review on both diff shapes, within the limits', () => {
    const comment = { id: 'c1', path: 'a.ts', line: 3, body: 'why?' };
    const draft = { id: 'draft-1', path: 'a.ts', line: 2, side: 'old', body: 'gone', createdAt: 1 };
    const review = { drafts: [draft], dismissed: ['c1'], sent: [] };
    expect(parsePanelContent('diff', { unified: '', comments: [comment], review }).success).toBe(true);
    expect(parsePanelContent('diff', { files: [{ path: 'a', unified: '' }], comments: [comment], review }).success).toBe(true);

    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...comment, id: `c${i}` }));
    expect(parsePanelContent('diff', { unified: '', comments: many(200) }).success).toBe(true);
    expect(parsePanelContent('diff', { unified: '', comments: many(201) }).success).toBe(false);
    expect(parsePanelContent('diff', { unified: '', comments: [comment, comment] }).success).toBe(false);
    expect(parsePanelContent('diff', { unified: '', comments: [{ ...comment, body: 'x'.repeat(2001) }] }).success).toBe(false);
    expect(parsePanelContent('diff', { unified: '', comments: [{ ...comment, id: 'not a slug' }] }).success).toBe(false);
    expect(parsePanelContent('diff', { unified: '', comments: [{ ...comment, side: 'both' }] }).success).toBe(false);
    expect(parsePanelContent('diff', { unified: '', review: { drafts: [], dismissed: [] } }).success).toBe(false);
    const drafts = Array.from({ length: 201 }, (_, i) => ({ ...draft, id: `d${i}` }));
    expect(parsePanelContent('diff', { unified: '', review: { ...review, drafts } }).success).toBe(false);
  });

  it('keeps the source beside the files', () => {
    const parsed = parsePanelContent('diff', {
      files: [{ path: 'a', unified: '' }],
      source: { kind: 'git', scope: 'branch', base: 'origin/main' },
    });
    expect(parsed.success && 'files' in parsed.data ? parsed.data.source : null).toEqual({
      kind: 'git',
      scope: 'branch',
      base: 'origin/main',
    });
  });
});

// C3 4.4.0, C1 3.4.0 (F46).
describe('canvas', () => {
  const content = { path: '/tmp/d/checkout.html', draft: true, html: '<template data-board="a"></template>' };
  const comment = { board: 'cart', body: 'why here?' };

  it('is a panel kind on the wire and not a value of ui_panel_upsert', () => {
    expect(panelKindSchema.safeParse('canvas').success).toBe(true);
    expect(toolPanelKindSchema.safeParse('canvas').success).toBe(false);
    expect(toolPanelKindSchema.safeParse('app').success).toBe(false);
    expect(toolPanelKindSchema.safeParse('html').success).toBe(true);
  });

  it('holds the file as last read, within 512 KB', () => {
    expect(parsePanelContent('canvas', content).success).toBe(true);
    expect(parsePanelContent('canvas', { ...content, html: 'x'.repeat(CANVAS_MAX_BYTES) }).success).toBe(true);
    expect(parsePanelContent('canvas', { ...content, html: 'x'.repeat(CANVAS_MAX_BYTES + 1) }).success).toBe(false);
    expect(parsePanelContent('canvas', { ...content, problem: 'no_boards' }).success).toBe(true);
    expect(parsePanelContent('canvas', { ...content, problem: 'unreadable' }).success).toBe(false);
    expect(parsePanelContent('canvas', { ...content, savedHash: 'F'.repeat(64) }).success).toBe(false);
    expect(parsePanelContent('canvas', { html: content.html }).success).toBe(false);
  });

  it('takes 1..50 comments of the C1 shape on canvas.send', () => {
    const send = (comments: unknown[]) =>
      clientDataSchemas['canvas.send'].safeParse({ sid: 's_1', panelId: 'p', reqId: 'r', comments }).success;
    const full = {
      ...comment,
      target: { tag: `<${'b'.repeat(298)}>`, text: 't'.repeat(120) },
      knobs: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`k${i}`, 'v'.repeat(24)])),
      trail: Array.from({ length: CANVAS_TRAIL_MAX }, () => 's'.repeat(120)),
    };
    expect(send([full])).toBe(true);
    expect(send(Array.from({ length: CANVAS_COMMENTS_MAX }, () => comment))).toBe(true);
    expect(send([])).toBe(false);
    expect(send(Array.from({ length: CANVAS_COMMENTS_MAX + 1 }, () => comment))).toBe(false);
    expect(send([{ ...comment, body: 'x'.repeat(CANVAS_BODY_MAX + 1) }])).toBe(false);
    expect(send([{ ...full, target: { tag: '' } }])).toBe(false);
    expect(send([{ ...full, target: { tag: '<b>', text: 't'.repeat(121) } }])).toBe(false);
    expect(send([{ ...full, knobs: { ...full.knobs, k12: 'a' } }])).toBe(false);
    expect(send([{ ...full, knobs: { theme: 'v'.repeat(25) } }])).toBe(false);
    expect(send([{ ...full, trail: [...full.trail, 'one more'] }])).toBe(false);
    expect(send([{ ...full, trail: [''] }])).toBe(false);
  });

  // C3 4.5.0, C1 3.5.0.
  it('holds a folder of up to 24 pages, 8 stylesheets and 8 notes', () => {
    const folder = { path: '/tmp/d/checkout', draft: true, html: '' };
    const pages = (n: number) => Array.from({ length: n }, (_, i) => ({ file: `errors/0${i}-x.html`, html: '<p>x</p>' }));
    const styles = (n: number) => Array.from({ length: n }, (_, i) => ({ file: `../../src/${i}.css`, css: 'p{}' }));
    const ok = (value: object) => parsePanelContent('canvas', { ...folder, ...value }).success;

    expect(ok({ pages: pages(CANVAS_BOARDS_MAX), styles: styles(CANVAS_STYLES_MAX), notes: ['n'.repeat(200)] })).toBe(true);
    expect(ok({ pages: [{ file: 'a.html', html: 'x'.repeat(CANVAS_DESIGN_MAX_BYTES) }] })).toBe(true);
    expect(ok({ styles: [{ file: 'kit.css', css: 'x'.repeat(CANVAS_STYLE_MAX_BYTES) }] })).toBe(true);
    expect(ok({ notes: Array.from({ length: CANVAS_NOTES_MAX }, () => 'left out') })).toBe(true);
    expect(ok({ pages: pages(CANVAS_BOARDS_MAX + 1) })).toBe(false);
    expect(ok({ pages: [{ file: '', html: 'x' }] })).toBe(false);
    expect(ok({ pages: [{ file: 'p'.repeat(201), html: 'x' }] })).toBe(false);
    expect(ok({ pages: [{ file: 'a.html' }] })).toBe(false);
    expect(ok({ pages: [{ file: 'a.html', html: 'x'.repeat(CANVAS_DESIGN_MAX_BYTES + 1) }] })).toBe(false);
    expect(ok({ styles: styles(CANVAS_STYLES_MAX + 1) })).toBe(false);
    expect(ok({ styles: [{ file: 's'.repeat(301), css: '' }] })).toBe(false);
    expect(ok({ styles: [{ file: 'kit.css', css: 'x'.repeat(CANVAS_STYLE_MAX_BYTES + 1) }] })).toBe(false);
    expect(ok({ notes: Array.from({ length: CANVAS_NOTES_MAX + 1 }, () => 'left out') })).toBe(false);
    expect(ok({ notes: ['n'.repeat(201)] })).toBe(false);
  });

  it("names a folder's page by its file on canvas.send: any string of 1..200", () => {
    const send = (board: string) =>
      clientDataSchemas['canvas.send'].safeParse({ sid: 's_1', panelId: 'p', reqId: 'r', comments: [{ ...comment, board }] })
        .success;
    expect(send('errors/01-declined.html')).toBe(true);
    expect(send('b'.repeat(200))).toBe(true);
    expect(send('')).toBe(false);
    expect(send('b'.repeat(201))).toBe(false);
  });

  it('lists up to 100 designs and opens one by path', () => {
    const design = { name: 'checkout', path: 'design/checkout', folder: true };
    const list = (designs: unknown[]) => serverDataSchemas['canvas.list.ok'].safeParse({ reqId: 'r', designs }).success;
    expect(list([])).toBe(true);
    expect(list(Array.from({ length: CANVAS_DESIGNS_MAX }, () => design))).toBe(true);
    expect(list(Array.from({ length: CANVAS_DESIGNS_MAX + 1 }, () => design))).toBe(false);
    expect(list([{ ...design, name: 'n'.repeat(121) }])).toBe(false);
    expect(list([{ ...design, name: '' }])).toBe(false);
    expect(list([{ name: 'checkout', path: 'design/checkout' }])).toBe(false);
    expect(clientDataSchemas['canvas.list'].safeParse({ sid: 's_1', reqId: 'r' }).success).toBe(true);
    expect(clientDataSchemas['canvas.open'].safeParse({ sid: 's_1', reqId: 'r', path: 'design/a.html' }).success).toBe(true);
    expect(clientDataSchemas['canvas.open'].safeParse({ sid: 's_1', reqId: 'r', path: '' }).success).toBe(false);
    expect(serverDataSchemas['canvas.open.ok'].safeParse({ reqId: 'r', panelId: 'design-checkout' }).success).toBe(true);
    expect(serverDataSchemas['canvas.open.ok'].safeParse({ reqId: 'r', panelId: 'design/checkout' }).success).toBe(false);
  });
});

describe('constants', () => {
  it('falls back to defaults for missing or bogus env', () => {
    expect(augdeckPort({})).toBe(DEFAULT_PORT);
    expect(augdeckPort({ AUGDECK_PORT: 'nope' })).toBe(DEFAULT_PORT);
    expect(augdeckPort({ AUGDECK_PORT: '9001' })).toBe(9001);
    expect(augdeckHome({ HOME: '/Users/dev' })).toBe('/Users/dev/.augdeck');
    expect(augdeckHome({ AUGDECK_HOME: '/tmp/ck' })).toBe('/tmp/ck');
  });
});
