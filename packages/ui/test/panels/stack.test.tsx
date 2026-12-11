import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Component } from '@augdeck/shared';
import { StackPanel } from '../../src/panels/kinds/stack';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SID = 's1';

function renderStack(items: Component[]) {
  return render(<StackPanel content={{ items }} panelId="p1" sid={SID} />);
}

afterEach(() => {
  cleanup();
});

describe('stack renderer (ladder of freedom)', () => {
  it('delegates every embedded block to the F10 renderer of its kind', () => {
    renderStack([
      { type: 'text', md: '# heading' },
      { type: 'hint', text: 'secondary' },
      { type: 'divider' },
      { type: 'progress', label: 'Fixing', current: 12, total: 20, state: 'running' },
      { type: 'table', columns: ['file'], rows: [['x.ts']] },
      { type: 'tasklist', tasks: [{ id: 't1', title: 'Convert', status: 'done' }] },
    ]);

    expect(screen.getByTestId('panel-markdown').querySelector('h1')?.textContent).toBe('heading');
    expect(screen.getByTestId('stack-hint').textContent).toBe('secondary');
    expect(screen.getByTestId('stack-divider')).toBeTruthy();
    // The typed block keeps its own renderer, which is what preserves the rail badge.
    expect(screen.getByTestId('progress-count').textContent).toBe('12/20');
    expect(screen.getByTestId('panel-table').dataset['rows']).toBe('1');
    expect(screen.getByTestId('panel-tasklist').children).toHaveLength(1);
  });

  it('reports invalid content', () => {
    render(<StackPanel content={{ items: [] }} panelId="p2" sid={SID} />);
    expect(screen.getByTestId('panel-invalid')).toBeTruthy();
  });
});
