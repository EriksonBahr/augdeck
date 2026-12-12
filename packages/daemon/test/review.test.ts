import { afterEach, describe, expect, it } from 'vitest';
import type { DiffComment, Panel, PanelContent, ReviewDraft, ServerMessage } from '@augdeck/shared';
import { log } from '../src/log.js';
import { PanelStore } from '../src/mcp/panels.js';
import { attachReview, composeReview, keepReview } from '../src/review/index.js';
import type { DaemonContext } from '../src/seams.js';
import { connect, startBus, TEST_VERSION, type Harness, type Inbox } from './harness.js';

type DiffContent = PanelContent['diff'];

const UNIFIED_TWO =
  'diff --git a/src/b.ts b/src/b.ts\n--- a/src/b.ts\n+++ b/src/b.ts\n@@ -1,2 +1,2 @@\n-x\n+y\n z\n' +
  'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-p\n+q\n';

function comment(id: string, path: string, line: number, extra: Partial<DiffComment> = {}): DiffComment {
  return { id, path, line, body: `agent ${id}`, ...extra };
}

function draft(id: string, path: string, line: number, extra: Partial<ReviewDraft> = {}): ReviewDraft {
  return { id, path, line, side: 'new', body: `operator ${id}`, createdAt: 1, ...extra };
}

function review(drafts: ReviewDraft[] = [], dismissed: string[] = [], sent: string[] = []) {
  return { drafts, dismissed, sent };
}

describe('composeReview (C1 "Review")', () => {
  it('orders by the diff file order and then by line, numbered from one', () => {
    const content: DiffContent = {
      files: [
        { path: 'src/z.ts', unified: '' },
        { path: 'src/a.ts', unified: '' },
      ],
      comments: [comment('c1', 'src/a.ts', 9), comment('c2', 'src/z.ts', 40)],
      review: review([draft('d1', 'src/a.ts', 2), draft('d2', 'src/z.ts', 3)]),
    };
    const { message, ids } = composeReview('PR 42', content);
    expect(ids).toEqual(['d2', 'c2', 'd1', 'c1']);
    expect(message).toBe(
      [
        'Review comments on "PR 42" (4):',
        '',
        '1. src/z.ts:3 [operator] operator d2',
        '2. src/z.ts:40 [yours, kept by the operator] agent c2',
        '3. src/a.ts:2 [operator] operator d1',
        '4. src/a.ts:9 [yours, kept by the operator] agent c1',
        '',
        'Ask the operator whether to fix these in the code or post them as review comments, then do it.',
      ].join('\n'),
    );
  });

  it('reads the file order out of a unified text, and puts files outside the diff last', () => {
    const content: DiffContent = {
      unified: UNIFIED_TWO,
      comments: [comment('c1', 'src/a.ts', 1), comment('c2', 'gone/y.ts', 4), comment('c3', 'gone/x.ts', 8)],
      review: review([draft('d1', 'src/b.ts', 2)]),
    };
    expect(composeReview('t', content).ids).toEqual(['d1', 'c1', 'c3', 'c2']);
  });

  it("puts the agent's comment before the operator's on the same line", () => {
    const content: DiffContent = {
      unified: UNIFIED_TWO,
      comments: [comment('c1', 'src/b.ts', 1)],
      review: review([draft('d1', 'src/b.ts', 1)]),
    };
    expect(composeReview('t', content).ids).toEqual(['c1', 'd1']);
  });

  it('marks the old side and indents the further lines of a body under its first', () => {
    const content: DiffContent = {
      unified: UNIFIED_TWO,
      review: review([draft('d1', 'src/b.ts', 1, { side: 'old', body: 'why did this go?\nit was the guard' })]),
    };
    expect(composeReview('t', content).message).toContain(
      '1. src/b.ts:1 (old) [operator] why did this go?\n   it was the guard',
    );
  });

  it('closes on the working tree for a git panel', () => {
    const content: DiffContent = {
      files: [{ path: 'a.ts', unified: '' }],
      source: { kind: 'git', scope: 'uncommitted' },
      review: review([draft('d1', 'a.ts', 1)]),
    };
    const { message } = composeReview('Diff', content);
    expect(message.split('\n').at(-1)).toBe(
      "These are on the working tree's diff. Ask the operator whether to fix them now.",
    );
  });

  it('leaves out what is dismissed or already sent, and sends nothing when that is all', () => {
    const content: DiffContent = {
      unified: UNIFIED_TWO,
      comments: [comment('c1', 'src/a.ts', 1), comment('c2', 'src/a.ts', 2)],
      review: review([draft('d1', 'src/b.ts', 1), draft('d2', 'src/b.ts', 2)], ['c1'], ['d1']),
    };
    expect(composeReview('t', content).ids).toEqual(['d2', 'c2']);
    expect(composeReview('t', { ...content, review: review(content.review?.drafts, ['c1', 'c2'], ['d1', 'd2']) })).toEqual(
      { message: '', ids: [] },
    );
    expect(composeReview('t', { unified: UNIFIED_TWO })).toEqual({ message: '', ids: [] });
  });

  it('removes every control character but newline and tab, so a body cannot end the paste', () => {
    const hostile = 'a\u001b[201~b\u0007c\r\nd\te\u007ff\u009bg\u0000h';
    const content: DiffContent = {
      unified: UNIFIED_TWO,
      review: review([draft('d1', 'src/b.ts', 1, { body: hostile })]),
    };
    const { message } = composeReview('ti\u001btle', content);
    expect(message).not.toMatch(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/);
    expect(message).toContain('Review comments on "title" (1):');
    expect(message).toContain('1. src/b.ts:1 [operator] a[201~bc\n   d\tefgh');
  });
});

describe('keepReview (C3 4.2.0)', () => {
  const base = (content: unknown, kind: Panel['kind'] = 'diff'): Panel => ({
    panelId: 'pr-1',
    sid: 's_1',
    title: 'PR',
    kind,
    content,
    placement: 'context',
    pin: false,
    updatedAt: 1,
  });

  it('carries the stored review into an upsert without one', () => {
    const kept = review([draft('d1', 'a.ts', 1)], ['c1'], ['c2']);
    const next = keepReview(base({ unified: 'old', review: kept }), base({ unified: 'new', comments: [] }));
    expect(next.content).toEqual({ unified: 'new', comments: [], review: kept });
  });

  it('leaves alone a panel that brings its own review, a first upsert and any other kind', () => {
    const stored = base({ unified: 'old', review: review([draft('d1', 'a.ts', 1)]) });
    const own = base({ unified: 'new', review: review() });
    expect(keepReview(stored, own)).toBe(own);
    const first = base({ unified: 'new' });
    expect(keepReview(undefined, first)).toBe(first);
    const markdown = base('# hi', 'markdown');
    expect(keepReview(stored, markdown)).toBe(markdown);
  });
});

describe('review.save and review.send on the bus (C1 3.2.0)', () => {
  interface Rig {
    harness: Harness;
    panels: PanelStore;
    sid: string;
    inbox: Inbox;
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
    const ctx: DaemonContext = {
      log,
      bus: harness.bus,
      pty: harness.pty,
      registry: harness.registry,
      version: TEST_VERSION,
    };
    const panels = new PanelStore(ctx);
    attachReview(ctx, panels);
    const sid = harness.registry.create({ cwd: '/tmp/review', name: 'review' }).sid;
    const inbox = await connect(harness.port);
    inboxes.push(inbox);
    return { harness, panels, sid, inbox };
  }

  function diffPanel(sid: string, content: DiffContent, updatedAt = 1000): Panel {
    return { panelId: 'pr-42', sid, title: 'PR 42', kind: 'diff', content, placement: 'context', pin: false, updatedAt };
  }

  const upserts = (inbox: Inbox): Panel[] =>
    inbox.messages.flatMap((m: ServerMessage) => (m.t === 'panel.upsert' ? [m.data.panel] : []));

  it('saves drafts and dismissed ids into the panel, keeps its age, and keeps them on the next upsert', async () => {
    const { panels, sid, inbox } = await rig();
    panels.upsert(diffPanel(sid, { unified: UNIFIED_TWO, comments: [comment('c1', 'src/a.ts', 1)] }));
    await inbox.waitFor((m) => m.t === 'panel.upsert');

    inbox.send('review.save', { sid, panelId: 'pr-42', drafts: [draft('d1', 'src/b.ts', 2)], dismissed: ['c1'] });
    const saved = await inbox.waitFor((m) => m.t === 'panel.upsert' && 'review' in (m.data.panel.content as object));
    if (saved.t !== 'panel.upsert') throw new Error('unreachable');
    expect(saved.data.panel.updatedAt).toBe(1000);
    expect((saved.data.panel.content as DiffContent).review).toEqual(review([draft('d1', 'src/b.ts', 2)], ['c1'], []));

    // The agent sends its comments again, as C3 says it does: the review stays.
    panels.upsert(diffPanel(sid, { unified: UNIFIED_TWO, comments: [comment('c2', 'src/a.ts', 1)] }, 2000));
    await inbox.waitFor((m) => m.t === 'panel.upsert' && m.data.panel.updatedAt === 2000);
    const again = upserts(inbox).at(-1) as Panel;
    expect((again.content as DiffContent).review).toEqual(review([draft('d1', 'src/b.ts', 2)], ['c1'], []));
    expect((panels.get(sid, 'pr-42')?.content as DiffContent).comments?.[0]?.id).toBe('c2');
  });

  it('refuses to save into a panel that is missing or not a diff', async () => {
    const { panels, sid, inbox } = await rig();
    inbox.send('review.save', { sid, panelId: 'pr-42', drafts: [], dismissed: [] });
    const missing = await inbox.waitFor((m) => m.t === 'error');
    expect(missing.data).toMatchObject({ code: 'unknown_panel' });
    expect(missing.data).not.toHaveProperty('reqId');

    panels.upsert({ ...diffPanel(sid, { unified: '' }), panelId: 'notes', kind: 'markdown', content: '# hi' });
    inbox.send('review.save', { sid, panelId: 'notes', drafts: [], dismissed: [] });
    await inbox.waitFor(() => inbox.messages.filter((m) => m.t === 'error').length === 2);
    expect(inbox.messages.filter((m) => m.t === 'error').map((m) => m.data)).toEqual([
      expect.objectContaining({ code: 'unknown_panel' }),
      expect.objectContaining({ code: 'unknown_panel' }),
    ]);
    expect(panels.get(sid, 'notes')?.content).toBe('# hi');
  });

  it('pastes one message, submits it, marks it sent, then answers the asker', async () => {
    const { harness, panels, sid, inbox } = await rig();
    harness.pty.setPid(sid, 4242);
    panels.upsert(
      diffPanel(sid, {
        unified: UNIFIED_TWO,
        comments: [comment('c1', 'src/a.ts', 1), comment('c2', 'src/b.ts', 2)],
        review: review([draft('d1', 'src/b.ts', 1, { body: 'two\nlines' })], ['c2']),
      }),
    );
    const watcher = await connect(harness.port);
    inboxes.push(watcher);

    inbox.send('review.send', { sid, panelId: 'pr-42', reqId: 'rv-1' });
    const ok = await inbox.waitFor((m) => m.t === 'review.send.ok');
    expect(ok.data).toEqual({ reqId: 'rv-1', count: 2 });

    const writes = harness.pty.writes.filter((w) => w.sid === sid).map((w) => String(w.data));
    expect(writes).toHaveLength(1);
    expect(writes[0]).toBe(
      '\u001b[200~' +
        [
          'Review comments on "PR 42" (2):',
          '',
          '1. src/b.ts:1 [operator] two\n   lines',
          '2. src/a.ts:1 [yours, kept by the operator] agent c1',
          '',
          'Ask the operator whether to fix these in the code or post them as review comments, then do it.',
        ].join('\n') +
        '\u001b[201~\r',
    );

    const marked = upserts(inbox).at(-1) as Panel;
    expect(inbox.messages.findIndex((m) => m.t === 'panel.upsert' && m.data.panel === marked)).toBeLessThan(
      inbox.messages.indexOf(ok),
    );
    expect(marked.updatedAt).toBe(1000);
    expect((marked.content as DiffContent).review).toEqual(
      review([draft('d1', 'src/b.ts', 1, { body: 'two\nlines' })], ['c2'], ['d1', 'c1']),
    );
    await watcher.waitFor((m) => m.t === 'panel.upsert');
    await watcher.settle(100);
    expect(watcher.types()).not.toContain('review.send.ok');

    inbox.send('review.send', { sid, panelId: 'pr-42', reqId: 'rv-2' });
    const nothing = await inbox.waitFor((m) => m.t === 'error');
    expect(nothing.data).toMatchObject({ code: 'nothing_to_send', reqId: 'rv-2' });
    expect(harness.pty.writes).toHaveLength(1);
  });

  it('refuses with the reqId and marks nothing: unknown panel, nothing to send, session not running', async () => {
    const { harness, panels, sid, inbox } = await rig();
    const errors = (): ServerMessage[] => inbox.messages.filter((m) => m.t === 'error');

    inbox.send('review.send', { sid, panelId: 'pr-42', reqId: 'rv-missing' });
    await inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'rv-missing');
    expect(errors()[0]?.data).toMatchObject({ code: 'unknown_panel' });

    panels.upsert(diffPanel(sid, { unified: UNIFIED_TWO, comments: [comment('c1', 'src/a.ts', 1)], review: review([], ['c1']) }));
    inbox.send('review.send', { sid, panelId: 'pr-42', reqId: 'rv-empty' });
    await inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'rv-empty');
    expect(errors()[1]?.data).toMatchObject({ code: 'nothing_to_send' });

    const before = upserts(inbox).length;
    inbox.send('review.save', { sid, panelId: 'pr-42', drafts: [draft('d1', 'src/a.ts', 1)], dismissed: [] });
    await inbox.waitFor(() => upserts(inbox).length > before);
    // An exited session keeps its PTY entry, and its screen, but has no process.
    expect(harness.pty.has(sid)).toBe(true);
    expect(harness.pty.pid(sid)).toBeUndefined();
    inbox.send('review.send', { sid, panelId: 'pr-42', reqId: 'rv-down' });
    await inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'rv-down');
    expect(errors()[2]?.data).toMatchObject({ code: 'session_not_running' });

    // Parking flips the state before the process has exited: its pid lingers for the grace period.
    harness.pty.setPid(sid, 4242);
    harness.registry.patch(sid, { state: 'parked' });
    inbox.send('review.send', { sid, panelId: 'pr-42', reqId: 'rv-parking' });
    await inbox.waitFor((m) => m.t === 'error' && m.data.reqId === 'rv-parking');
    expect(errors()[3]?.data).toMatchObject({ code: 'session_not_running' });

    expect(harness.pty.writes).toEqual([]);
    expect((panels.get(sid, 'pr-42')?.content as DiffContent).review?.sent).toEqual([]);
    expect(inbox.types()).not.toContain('review.send.ok');
  });
});
