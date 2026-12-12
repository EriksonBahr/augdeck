import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseServerMessage, type ClientMessage, type DiffFile, type Panel } from '@augdeck/shared';
import { createActionRegistry } from '../../src/keys/actions';
import { DiffPanel, usePanelActions, usePanelExpand } from '../../src/panels';
import { useShellStore } from '../../src/shell/shellStore';
import { useAugDeckStore } from '../../src/state';
import * as store from '../../src/state/store';
import { makePanel, renderHost, resetPanels, setPanels, upsert } from './harness';

function hunk(path: string, lines: string[]): string {
  return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -1,${lines.length} +1,${lines.length} @@`, ...lines, ''].join('\n');
}

const A = hunk('src/a.ts', ['-old', '+new']);
const B = hunk('docs/b.md', ['+one', '+two']);

function gitPanel(files: DiffFile[], scope: 'uncommitted' | 'branch' = 'uncommitted', base?: string): Panel {
  return makePanel({
    panelId: 'augdeck-diff',
    sid: 's1',
    title: 'Diff',
    kind: 'diff',
    content: { files, source: { kind: 'git', scope, ...(base === undefined ? {} : { base }) } },
  });
}

/** What the UI put on the wire, read back through the C1 schemas. */
function sent(): ClientMessage[] {
  return sentRaw.map((raw) => JSON.parse(raw) as ClientMessage);
}
let sentRaw: string[] = [];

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

function answer(t: 'git.diff.ok' | 'error', data: Record<string, unknown>): void {
  const parsed = parseServerMessage(JSON.stringify({ v: 1, seq: 1, ts: 1, t, data }));
  if (!parsed.ok) throw new Error(parsed.error);
  act(() => useAugDeckStore.getState().apply(parsed.value));
}

describe('diff panel: summary first (C6 4.1.0)', () => {
  it('summarizes the files and draws nothing of one until it is opened', () => {
    render(<DiffPanel panelId="pr" sid="s1" content={{ files: [{ path: 'src/a.ts', unified: A }, { path: 'docs/b.md', unified: B }] }} />);
    expect(screen.getByTestId('diff-summary').textContent).toBe('2 files +3 −1');
    expect(screen.getByTestId('diff-viewed-count').textContent).toBe('0 of 2 viewed');
    expect(document.querySelector('.d2h-wrapper')).toBeNull();

    const row = screen.getByRole('button', { name: 'src/a.ts' });
    expect(row.textContent).toContain('M');
    expect(row.querySelector('.diff-dir')?.textContent).toBe('src/');
    fireEvent.click(row);
    expect(document.querySelectorAll('.d2h-wrapper')).toHaveLength(1);
    expect(screen.getByTestId('diff-body').textContent).toContain('new');
  });

  it('gathers generated files under one row at the end, out of the totals', () => {
    render(
      <DiffPanel
        panelId="pr" sid="s1"
        content={{
          files: [
            { path: 'pnpm-lock.yaml', unified: '', generated: true, omitted: true, additions: 120, deletions: 80 },
            { path: 'src/a.ts', unified: A },
          ],
        }}
      />,
    );
    expect(screen.getByTestId('diff-summary').textContent).toBe('1 file +1 −1');
    const group = screen.getByTestId('diff-generated');
    expect(group.textContent).toContain('1 generated file');
    expect(group.textContent).toContain('+120 −80');
    expect(screen.queryByRole('button', { name: 'pnpm-lock.yaml' })).toBeNull();
    fireEvent.click(within(group).getByRole('button', { name: /generated file/ }));
    fireEvent.click(screen.getByRole('button', { name: 'pnpm-lock.yaml' }));
    expect(screen.getByTestId('diff-body').textContent).toContain('Generated file: 200 changed lines hidden.');
    // An agent's diff cannot be asked again: no Show anyway.
    expect(screen.queryByRole('button', { name: 'Show anyway' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Viewed pnpm-lock.yaml' })).toBeNull();
  });

  it('says why a file is omitted', () => {
    render(
      <DiffPanel
        panelId="pr" sid="s1"
        content={{
          files: [
            { path: 'logo.png', unified: '', binary: true, omitted: true },
            { path: 'data.json', unified: '', omitted: true, additions: 9000, deletions: 0 },
          ],
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'logo.png' }));
    fireEvent.click(screen.getByRole('button', { name: 'data.json' }));
    const bodies = screen.getAllByTestId('diff-body').map((b) => b.textContent);
    expect(bodies).toEqual(['Binary file: no text to show.', 'Too large to show here: 9000 changed lines.']);
  });

  it('marks a file viewed, collapses it, and forgets the mark when that file changes', () => {
    setPanels([gitPanel([{ path: 'src/a.ts', unified: A }, { path: 'docs/b.md', unified: B }])], 's1');
    renderHost();
    fireEvent.click(screen.getByRole('button', { name: 'src/a.ts' }));
    expect(screen.getByRole('button', { name: 'src/a.ts' }).getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Viewed src/a.ts' }));
    expect(screen.getByTestId('diff-viewed-count').textContent).toBe('1 of 2 viewed');
    expect(screen.getByRole('button', { name: 'src/a.ts' }).getAttribute('aria-expanded')).toBe('false');

    // The same diff again keeps the mark; a changed one for that file drops it, the other stays.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Viewed docs/b.md' }));
    upsert(gitPanel([{ path: 'src/a.ts', unified: A }, { path: 'docs/b.md', unified: B }]));
    expect(screen.getByTestId('diff-viewed-count').textContent).toBe('2 of 2 viewed');
    upsert(gitPanel([{ path: 'src/a.ts', unified: A.replace('+new', '+newer') }, { path: 'docs/b.md', unified: B }]));
    expect(screen.getByTestId('diff-viewed-count').textContent).toBe('1 of 2 viewed');
    expect((screen.getByRole('checkbox', { name: 'Viewed src/a.ts' }) as HTMLInputElement).checked).toBe(false);
  });

  it('opens a long file at 300 lines and shows the rest on request', () => {
    const lines = Array.from({ length: 500 }, (_, i) => `+line ${i}`);
    render(<DiffPanel panelId="pr" sid="s1" content={{ files: [{ path: 'long.ts', unified: hunk('long.ts', lines) }] }} />);
    fireEvent.click(screen.getByRole('button', { name: 'long.ts' }));
    const drawn = (): number => document.querySelectorAll('.d2h-code-line').length;
    expect(drawn()).toBeLessThan(300);
    expect(drawn()).toBeGreaterThan(290);
    fireEvent.click(screen.getByRole('button', { name: 'Show 204 more lines' }));
    // diff2html draws the hunk header as a code line of its own.
    expect(drawn()).toBe(501);
  });
});

describe('diff panel: git source (C1 3.1.0)', () => {
  it('shows the scope and a refresh with its age only for a diff git wrote', () => {
    const agent = render(<DiffPanel panelId="pr" sid="s1" content={{ files: [{ path: 'src/a.ts', unified: A }] }} />);
    expect(screen.queryByRole('group', { name: 'Diff scope' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Refresh diff' })).toBeNull();
    agent.unmount();

    setPanels([gitPanel([{ path: 'src/a.ts', unified: A }], 'branch', 'main')], 's1');
    renderHost();
    const scope = screen.getByRole('group', { name: 'Diff scope' });
    expect(within(scope).getByRole('button', { name: 'Branch' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('vs main')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh diff' }).textContent).toMatch(/^↻ /);

    fireEvent.click(within(scope).getByRole('button', { name: 'Uncommitted' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh diff' }));
    expect(sent().map((m) => [m.t, (m.data as { scope: string }).scope])).toEqual([
      ['git.diff', 'uncommitted'],
    ]);
    // Pending: the refresh waits for the answer instead of stacking asks.
    expect(screen.getByRole('button', { name: 'Refresh diff' }).textContent).toBe('↻ reading…');
    answer('git.diff.ok', { reqId: (sent()[0]?.data as { reqId: string }).reqId, panelId: 'augdeck-diff' });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh diff' }));
    expect(sent().map((m) => (m.data as { scope: string }).scope)).toEqual(['uncommitted', 'branch']);
  });

  it('asks again with the path in full when a generated file is shown anyway, and keeps asking for it', () => {
    setPanels(
      [gitPanel([{ path: 'pnpm-lock.yaml', unified: '', generated: true, omitted: true, additions: 2, deletions: 1 }])],
      's1',
    );
    renderHost();
    fireEvent.click(screen.getByRole('button', { name: /generated file/ }));
    fireEvent.click(screen.getByRole('button', { name: 'pnpm-lock.yaml' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show anyway' }));
    const first = sent()[0]?.data as { scope: string; full: string[]; reqId: string };
    expect(first).toMatchObject({ sid: 's1', scope: 'uncommitted', full: ['pnpm-lock.yaml'] });

    answer('git.diff.ok', { reqId: first.reqId, panelId: 'augdeck-diff' });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh diff' }));
    expect((sent()[1]?.data as { full: string[] }).full).toEqual(['pnpm-lock.yaml']);
  });

  it('says a refusal in the dock, changes no panel, and leaves lastError alone', () => {
    setPanels([], 's1');
    renderHost();
    const registry = createActionRegistry();
    function Actions(): null {
      usePanelActions(registry);
      return null;
    }
    render(<Actions />);
    act(() => {
      registry.run('diff.uncommitted');
    });
    expect(useShellStore.getState().ui.context).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('Reading the diff…');
    const ask = sent()[0]?.data as { reqId: string };
    answer('error', { code: 'not_a_repo', msg: 'fatal: not a git repository', reqId: ask.reqId });

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('No diff: this folder is not in a git repository.');
    expect(alert.textContent).toContain('fatal: not a git repository');
    expect(useAugDeckStore.getState().panels.size).toBe(0);
    expect(useAugDeckStore.getState().lastError).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the diff panel when it arrives after leader g, over the tab that was showing', () => {
    setPanels([makePanel({ panelId: 'notes', sid: 's1' })], 's1');
    renderHost();
    const registry = createActionRegistry();
    function Actions(): null {
      usePanelActions(registry);
      return null;
    }
    render(<Actions />);
    act(() => {
      registry.run('diff.uncommitted');
    });
    upsert(gitPanel([{ path: 'src/a.ts', unified: A }]));
    expect(screen.getByTestId('panel-body').dataset['panelId']).toBe('augdeck-diff');
  });
});

describe('diff panel: expanded (C6 4.1.0)', () => {
  it('puts the files beside the chosen one at 900 px and more, unified below that', () => {
    setPanels([gitPanel([{ path: 'src/a.ts', unified: A }, { path: 'docs/b.md', unified: B }])], 's1');
    renderHost();
    act(() => usePanelExpand.getState().open());
    expect(screen.getByTestId('panel-diff').dataset['layout']).toBe('columns');
    expect(document.querySelector('.diff-chosen .d2h-file-side-diff')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'src/a.ts' }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'docs/b.md' }));
    expect(screen.getByRole('button', { name: 'docs/b.md' }).getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('.diff-chosen')?.textContent).toContain('two');

    act(() => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 899 });
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.getByTestId('panel-diff').dataset['layout']).toBe('list');
    expect(document.querySelector('.d2h-file-side-diff')).toBeNull();
  });
});
