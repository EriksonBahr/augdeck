import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DiffPanel,
  MarkdownPanel,
  MermaidPanel,
  setMermaidLoader,
  TasklistPanel,
  titleBadge,
  type MermaidRenderer,
} from '../../src/panels';
import { makePanel } from './harness';

const VALID_MERMAID = 'graph TD\n  A[UI] --> B[daemon]';
const BROKEN_MERMAID = '!!! definitely not a diagram @@@';

function fakeMermaid(): { loader: () => Promise<MermaidRenderer>; renders: string[] } {
  const renders: string[] = [];
  const renderer: MermaidRenderer = {
    initialize: () => undefined,
    parse: async () => true,
    render: async (id, text) => {
      renders.push(text);
      return { svg: `<svg data-testid="fake-svg" id="${id}"><title>${text}</title></svg>` };
    },
  };
  return { loader: async () => renderer, renders };
}

afterEach(() => {
  cleanup();
  setMermaidLoader(null);
  vi.restoreAllMocks();
});

describe('markdown panel', () => {
  it('renders GFM and opens links in a new tab', () => {
    render(
      <MarkdownPanel
        panelId="md" sid="s1"
        content={'# Title\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n[docs](https://example.com)'}
      />,
    );

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Title');
    expect(screen.getAllByRole('columnheader')).toHaveLength(2);
    const link = screen.getByRole('link');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noreferrer noopener');
  });

  it('drops raw HTML instead of injecting it', () => {
    const view = render(
      <MarkdownPanel
        panelId="md" sid="s1"
        content={'<img src=x onerror="alert(1)">\n\n<script>alert(2)</script>\n\nplain text'}
      />,
    );

    expect(view.container.querySelector('img')).toBeNull();
    expect(view.container.querySelector('script')).toBeNull();
    expect(view.container.textContent).toContain('plain text');
  });
});

describe('mermaid panel', () => {
  // Acceptance 2, happy half: jsdom has no layout engine, so the module is stubbed.
  it('injects the rendered svg', async () => {
    const fake = fakeMermaid();
    setMermaidLoader(fake.loader);
    render(<MermaidPanel panelId="arch" sid="s1" content={VALID_MERMAID} />);

    const svg = await screen.findByTestId('mermaid-svg');
    expect(svg.querySelector('svg')).toBeTruthy();
    expect(fake.renders).toEqual([VALID_MERMAID]);
    expect(screen.queryByTestId('mermaid-fallback')).toBeNull();
  });

  // Acceptance 2, failure half: the real mermaid module refuses the source.
  it('falls back to the source when the real mermaid rejects the diagram', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<MermaidPanel panelId="arch" sid="s1" content={BROKEN_MERMAID} />);

    // The real library loads cold here: the default second is not enough on a busy machine.
    const fallback = await screen.findByTestId('mermaid-fallback', undefined, { timeout: 25_000 });
    expect(fallback.querySelector('code')?.textContent).toBe(BROKEN_MERMAID);
    expect(fallback.textContent).toContain('diagram failed');
  }, 30_000);

  it('survives a loader that never resolves a renderer', async () => {
    setMermaidLoader(() => Promise.reject(new Error('chunk load failed')));
    render(<MermaidPanel panelId="arch" sid="s1" content={VALID_MERMAID} />);

    const fallback = await screen.findByTestId('mermaid-fallback');
    expect(fallback.textContent).toContain('chunk load failed');
    expect(fallback.querySelector('code')?.textContent).toBe(VALID_MERMAID);
  });

  it('re-renders only when the source changes', async () => {
    const fake = fakeMermaid();
    setMermaidLoader(fake.loader);
    const view = render(<MermaidPanel panelId="arch" sid="s1" content={VALID_MERMAID} />);
    await screen.findByTestId('mermaid-svg');

    view.rerender(<MermaidPanel panelId="arch" sid="s1" content={VALID_MERMAID} />);
    await screen.findByTestId('mermaid-svg');
    expect(fake.renders).toHaveLength(1);

    view.rerender(<MermaidPanel panelId="arch" sid="s1" content={`${VALID_MERMAID}\n  B --> C[db]`} />);
    await screen.findByTestId('mermaid-svg');
    expect(fake.renders).toHaveLength(2);
  });
});

describe('diff panel', () => {
  const unified = ['--- a/x.ts', '+++ b/x.ts', '@@ -1,2 +1,2 @@', '-const a = 1;', '+const a = 2;'].join(
    '\n',
  );

  // C6 4.1.0: a summary first, unified in the dock, side by side once expanded on a wide window.
  it('accepts the single-file C3 shape: a row that opens unified, side by side when expanded', () => {
    const view = render(<DiffPanel panelId="d" sid="s1" content={{ unified }} />);
    expect(screen.getByTestId('panel-diff').dataset['layout']).toBe('list');
    expect(screen.queryByText('const a = 2;')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'x.ts' }));
    expect(screen.getByTestId('panel-diff').textContent).toContain('const a = 2;');
    expect(document.querySelector('.d2h-files-diff')).toBeNull();

    view.rerender(<DiffPanel panelId="d" sid="s1" content={{ unified }} expanded />);
    expect(screen.getByTestId('panel-diff').dataset['layout']).toBe('columns');
    expect(document.querySelector('.d2h-files-diff')).toBeTruthy();
  });

  it('accepts the multi-file C3 shape', () => {
    render(
      <DiffPanel
        panelId="d" sid="s1"
        content={{
          files: [
            { path: 'src/one.ts', unified },
            { path: 'src/two.ts', unified },
          ],
        }}
      />,
    );

    expect(screen.getByRole('button', { name: 'src/one.ts' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'src/two.ts' })).toBeTruthy();
    expect(document.querySelectorAll('.diff-file')).toHaveLength(2);
  });

  it('escapes diff content instead of injecting it', () => {
    const view = render(
      <DiffPanel
        panelId="d" sid="s1"
        content={{
          unified: '--- a/x\n+++ b/x\n@@ -1 +1 @@\n+<img src=x onerror="alert(1)">',
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'x' }));
    expect(view.container.querySelector('img')).toBeNull();
    expect(view.container.textContent).toContain('<img src=x');
  });
});

describe('tasklist panel', () => {
  it('shows one row per status with its note', () => {
    render(
      <TasklistPanel
        panelId="tasks" sid="s1"
        content={{
          tasks: [
            { id: 't1', title: 'Convert lockfile', status: 'done' },
            { id: 't2', title: 'Update CI', status: 'doing', note: 'cache key changes' },
            { id: 't3', title: 'Ship', status: 'todo' },
            { id: 't4', title: 'Rollback plan', status: 'blocked', note: 'needs approval' },
          ],
        }}
      />,
    );

    const rows = [...document.querySelectorAll('.panel-task')];
    expect(rows.map((row) => row.getAttribute('data-status'))).toEqual([
      'done',
      'doing',
      'todo',
      'blocked',
    ]);
    expect(rows.map((row) => row.querySelector('.panel-task-glyph')?.textContent)).toEqual([
      '●',
      '◐',
      '○',
      '⊘',
    ]);
    expect(screen.getByText('cache key changes')).toBeTruthy();
    expect(screen.getByText('needs approval')).toBeTruthy();
  });

  it('counts progress for the tab badge', () => {
    const panel = makePanel({
      panelId: 'tasks',
      sid: 's1',
      kind: 'tasklist',
      content: {
        tasks: [
          { id: 't1', title: 'a', status: 'done' },
          { id: 't2', title: 'b', status: 'doing' },
        ],
      },
    });

    expect(titleBadge(panel)).toBe('1/2');
    expect(titleBadge({ ...panel, kind: 'markdown', content: '# x' })).toBeNull();
    expect(titleBadge({ ...panel, content: 'not a tasklist' })).toBeNull();
  });
});
