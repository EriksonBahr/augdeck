import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  parseServerMessage,
  type ClientMessage,
  type DiffComment,
  type DiffReview,
  type Panel,
  type ServerMessageType,
} from '@augdeck/shared';
import { usePanelExpand } from '../../src/panels';
import { useAugDeckStore } from '../../src/state';
import * as store from '../../src/state/store';
import { makePanel, renderHost, resetPanels, setPanels, upsert } from './harness';

/** Old 1..3 -> new 1..3: line 2 changed, so `old:2` and `new:2` are two rows line by line. */
const A = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,3 +1,3 @@\n ctx\n-old\n+new\n end\n';
const B = 'diff --git a/docs/b.md b/docs/b.md\n--- a/docs/b.md\n+++ b/docs/b.md\n@@ -0,0 +1,2 @@\n+one\n+two\n';

const FIND: DiffComment = { id: 'c1', path: 'src/a.ts', line: 2, body: 'Why new?', severity: 'bug' };
const OLD: DiffComment = { id: 'c2', path: 'src/a.ts', line: 2, side: 'old', body: 'old was tested' };

function reviewed(comments: DiffComment[], review?: DiffReview, title = 'PR 42'): Panel {
  return makePanel({
    panelId: 'pr-42',
    sid: 's1',
    title,
    kind: 'diff',
    content: {
      files: [
        { path: 'src/a.ts', unified: A },
        { path: 'docs/b.md', unified: B },
      ],
      comments,
      ...(review === undefined ? {} : { review }),
    },
  });
}

let sentRaw: string[] = [];
function sent(): ClientMessage[] {
  return sentRaw.map((raw) => JSON.parse(raw) as ClientMessage);
}
function lastSent(): ClientMessage {
  const message = sent().at(-1);
  if (message === undefined) throw new Error('nothing was sent');
  return message;
}

function reply(t: ServerMessageType, data: Record<string, unknown>): void {
  const parsed = parseServerMessage(JSON.stringify({ v: 1, seq: 1, ts: 1, t, data }));
  if (!parsed.ok) throw new Error(parsed.error);
  act(() => useAugDeckStore.getState().apply(parsed.value));
}

/** The daemon's echo of a `review.save`: the panel again, with its review replaced. */
function echoSave(panel: Panel): Panel {
  const message = lastSent();
  if (message.t !== 'review.save') throw new Error(`expected review.save, got ${message.t}`);
  const content = panel.content as { review?: DiffReview };
  const next: Panel = {
    ...panel,
    content: {
      ...(panel.content as object),
      review: { drafts: message.data.drafts, dismissed: message.data.dismissed, sent: content.review?.sent ?? [] },
    },
  };
  upsert(next);
  return next;
}

function open(path: string): void {
  fireEvent.click(screen.getByRole('button', { name: path }));
}

/** The diff2html row a number names, line by line. */
function lineRow(side: 'old' | 'new', line: number): HTMLTableRowElement {
  const cls = side === 'old' ? '.line-num1' : '.line-num2';
  const cell = [...document.querySelectorAll(`td.d2h-code-linenumber ${cls}`)].find(
    (el) => el.textContent?.trim() === String(line),
  );
  const row = cell?.closest('tr');
  if (!(row instanceof HTMLTableRowElement)) throw new Error(`no ${side} line ${line}`);
  return row;
}

beforeEach(() => {
  resetPanels();
  sentRaw = [];
  vi.spyOn(store, 'getClient').mockReturnValue({
    send: (t: string, data: unknown) => sentRaw.push(JSON.stringify({ t, data })),
  } as unknown as ReturnType<typeof store.getClient>);
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('review comments: where they sit (C6 4.2.0)', () => {
  it('puts each comment in a row of its own under its line, line by line', () => {
    setPanels([reviewed([FIND, OLD])], 's1');
    renderHost();
    expect(screen.queryAllByTestId('diff-note')).toHaveLength(0);
    open('src/a.ts');

    const under = (row: HTMLTableRowElement): string[] => {
      const slot = row.nextElementSibling;
      expect(slot?.className).toBe('diff-note-row');
      return [...(slot?.querySelectorAll('[data-testid="diff-note"]') ?? [])].map((n) => n.getAttribute('data-id') ?? '');
    };
    expect(under(lineRow('new', 2))).toEqual(['c1']);
    expect(under(lineRow('old', 2))).toEqual(['c2']);
    const card = document.querySelector('[data-testid="diff-note"][data-id="c1"]') as HTMLElement;
    expect(within(card).getByText('Claude')).toBeTruthy();
    expect(within(card).getByText('bug')).toBeTruthy();
    expect(within(card).getByText('Why new?')).toBeTruthy();
  });

  it('spans both columns under the line side by side', () => {
    setPanels([reviewed([FIND, OLD])], 's1');
    renderHost();
    act(() => usePanelExpand.getState().open());
    const slots = document.querySelectorAll('.diff-chosen .diff-note-row');
    expect(slots).toHaveLength(1);
    const cell = slots[0]?.querySelector('td') as HTMLTableCellElement;
    expect(cell.colSpan).toBe(4);
    const numbers = [...(slots[0]?.previousElementSibling?.querySelectorAll('td.d2h-code-side-linenumber') ?? [])];
    expect(numbers.map((td) => td.textContent?.trim())).toEqual(['2', '2']);
    expect([...cell.querySelectorAll('[data-testid="diff-note"]')].map((n) => n.getAttribute('data-id'))).toEqual([
      'c1',
      'c2',
    ]);
  });

  it('counts what a file carries on its row, without opening it', () => {
    setPanels([reviewed([FIND, OLD], { drafts: [], dismissed: ['c2'], sent: [] })], 's1');
    renderHost();
    const row = screen.getByRole('button', { name: 'src/a.ts' });
    expect(within(row).getByTestId('diff-comment-count').textContent).toBe('1');
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(within(screen.getByRole('button', { name: 'docs/b.md' })).queryByTestId('diff-comment-count')).toBeNull();
  });

  it('lists a comment off the diff at the end of its file, and one on another file under "Not in this diff"', () => {
    const far: DiffComment = { id: 'far', path: 'src/a.ts', line: 99, body: 'past the hunk' };
    const gone: DiffComment = { id: 'gone', path: 'src/gone.ts', line: 3, body: 'file left the diff' };
    setPanels([reviewed([FIND, far, gone])], 's1');
    renderHost();
    expect(within(screen.getByTestId('diff-outside')).getByText('file left the diff')).toBeTruthy();
    expect(within(screen.getByTestId('diff-outside')).getByText('src/gone.ts')).toBeTruthy();
    open('src/a.ts');
    const rest = screen.getByTestId('diff-notes-rest');
    expect(within(rest).getByText('past the hunk')).toBeTruthy();
    expect(within(rest).getByText('line 99')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send 3 to session' })).toBeTruthy();
  });

  it('shows no bar on a diff without comments', () => {
    setPanels([reviewed([])], 's1');
    renderHost();
    expect(screen.queryByTestId('diff-review-bar')).toBeNull();
  });
});

describe('review comments: what the operator does (C1 3.2.0)', () => {
  it('dismisses an agent comment and restores it, through review.save', () => {
    let panel = reviewed([FIND]);
    setPanels([panel], 's1');
    renderHost();
    open('src/a.ts');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(lastSent()).toEqual({ t: 'review.save', data: { sid: 's1', panelId: 'pr-42', drafts: [], dismissed: ['c1'] } });
    // Not optimistic: nothing changes until the daemon answers.
    expect(screen.getByTestId('diff-note').dataset['state']).toBe('open');

    panel = echoSave(panel);
    expect(screen.getByTestId('diff-note').dataset['state']).toBe('dismissed');
    expect(within(screen.getByRole('button', { name: 'src/a.ts' })).queryByTestId('diff-comment-count')).toBeNull();
    expect(screen.getByRole('button', { name: 'Send 0 to session' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(lastSent()).toMatchObject({ t: 'review.save', data: { dismissed: [] } });
    echoSave(panel);
    expect(screen.getByTestId('diff-note').dataset['state']).toBe('open');
  });

  it('opens a box from a line number, saves a draft under that line, and deletes it', () => {
    let panel = reviewed([]);
    setPanels([panel], 's1');
    renderHost();
    open('src/a.ts');
    fireEvent.click(lineRow('new', 2).querySelector('td.d2h-code-linenumber') as Element);
    const box = screen.getByTestId('diff-comment-box');
    expect(lineRow('new', 2).nextElementSibling?.contains(box)).toBe(true);
    expect(within(box).getByText('line 2')).toBeTruthy();
    const comment = within(box).getByRole('button', { name: 'Comment' });
    expect(comment.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(box).getByRole('textbox'), { target: { value: '  Rename this.\nIt reads badly.  ' } });
    fireEvent.click(comment);

    const message = lastSent();
    if (message.t !== 'review.save') throw new Error('expected review.save');
    expect(message.data.dismissed).toEqual([]);
    expect(message.data.drafts).toEqual([
      expect.objectContaining({ path: 'src/a.ts', line: 2, side: 'new', body: 'Rename this.\nIt reads badly.' }),
    ]);
    expect(message.data.drafts[0]?.id).toMatch(/^draft-/);
    expect(screen.queryByTestId('diff-comment-box')).toBeNull();

    panel = echoSave(panel);
    const card = screen.getByTestId('diff-note');
    expect(card.dataset['by']).toBe('operator');
    expect(within(card).getByText('You')).toBeTruthy();
    expect(within(card).getByText('pending')).toBeTruthy();
    expect(lineRow('new', 2).nextElementSibling?.contains(card)).toBe(true);
    expect(screen.getByText('1 yours, 0 from Claude')).toBeTruthy();

    fireEvent.click(within(card).getByRole('button', { name: 'Delete' }));
    expect(lastSent()).toMatchObject({ t: 'review.save', data: { drafts: [], dismissed: [] } });
    echoSave(panel);
    expect(screen.queryByTestId('diff-note')).toBeNull();
    expect(screen.queryByTestId('diff-review-bar')).toBeNull();
  });

  it('takes the old side from a removed line, and Escape drops the box without closing the panel', () => {
    setPanels([reviewed([])], 's1');
    renderHost();
    act(() => usePanelExpand.getState().open());
    act(() => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 899 });
      window.dispatchEvent(new Event('resize'));
    });
    open('src/a.ts');
    fireEvent.click(lineRow('old', 2).querySelector('td.d2h-code-linenumber') as Element);
    expect(within(screen.getByTestId('diff-comment-box')).getByText('line 2 (old)')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(screen.queryByTestId('diff-comment-box')).toBeNull();
    expect(usePanelExpand.getState().expanded).not.toBeNull();
    expect(sent().filter((m) => m.t === 'review.save')).toEqual([]);
  });

  it('sends what Send counts, waits for the answer, and tags what was sent', () => {
    const drafts = [{ id: 'd1', path: 'docs/b.md', line: 1, side: 'new' as const, body: 'Say why.', createdAt: 1 }];
    setPanels([reviewed([FIND, OLD], { drafts, dismissed: ['c2'], sent: [] })], 's1');
    renderHost();
    expect(screen.getByText('1 yours, 1 from Claude')).toBeTruthy();
    const send = screen.getByRole('button', { name: 'Send 2 to session' });
    fireEvent.click(send);
    const message = lastSent();
    expect(message.t).toBe('review.send');
    if (message.t !== 'review.send') throw new Error('unreachable');
    expect(message.data).toMatchObject({ sid: 's1', panelId: 'pr-42' });
    expect(send.hasAttribute('disabled')).toBe(true);

    upsert(reviewed([FIND, OLD], { drafts, dismissed: ['c2'], sent: ['c1', 'd1'] }));
    reply('review.send.ok', { reqId: message.data.reqId, count: 2 });
    expect(screen.getByRole('button', { name: 'Send 0 to session' }).hasAttribute('disabled')).toBe(true);
    open('src/a.ts');
    open('docs/b.md');
    for (const id of ['c1', 'd1']) {
      const card = document.querySelector(`[data-testid="diff-note"][data-id="${id}"]`) as HTMLElement;
      expect(card.dataset['state']).toBe('sent');
      expect(within(card).getByText('sent')).toBeTruthy();
      expect(within(card).queryByRole('button')).toBeNull();
    }
    expect((document.querySelector('[data-id="c2"]') as HTMLElement).dataset['state']).toBe('dismissed');
  });

  it('says a refusal beside Send and changes nothing', () => {
    const drafts = [{ id: 'd1', path: 'src/a.ts', line: 2, side: 'new' as const, body: 'Mine.', createdAt: 1 }];
    setPanels([reviewed([], { drafts, dismissed: [], sent: [] })], 's1');
    renderHost();
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 to session' }));
    const message = lastSent();
    if (message.t !== 'review.send') throw new Error('expected review.send');
    reply('error', {
      code: 'session_not_running',
      msg: 'the session is not running: start it and send again',
      reqId: message.data.reqId,
    });
    expect(screen.getByTestId('diff-review-refused').textContent).toBe(
      'the session is not running: start it and send again',
    );
    expect(useAugDeckStore.getState().lastError).toBeNull();
    const again = screen.getByRole('button', { name: 'Send 1 to session' });
    expect(again.hasAttribute('disabled')).toBe(false);
    open('src/a.ts');
    expect(screen.getByTestId('diff-note').dataset['state']).toBe('pending');
  });
});

describe('review comments: what they cost', () => {
  it("never draws a file's diff2html markup again for a comment or a keystroke", () => {
    let panel = reviewed([FIND]);
    setPanels([panel], 's1');
    renderHost();
    open('src/a.ts');
    const table = document.querySelector('.d2h-diff-table') as HTMLElement;
    table.dataset['mark'] = 'first';

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    panel = echoSave(panel);
    upsert({ ...panel, content: { ...(panel.content as object), comments: [FIND, OLD] } });
    expect(document.querySelectorAll('[data-testid="diff-note"]')).toHaveLength(2);

    fireEvent.click(lineRow('new', 1).querySelector('td.d2h-code-linenumber') as Element);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'a' } });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ab' } });

    expect(document.querySelector('.d2h-diff-table')).toBe(table);
    expect(table.dataset['mark']).toBe('first');
    expect(table.isConnected).toBe(true);
  });
});
