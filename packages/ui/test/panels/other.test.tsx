import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { flatten, OtherPanel } from '../../src/panels/kinds/OtherPanel';

describe('flatten', () => {
  it('reduces nesting to leaf paths', () => {
    expect(flatten({ a: { b: 1 }, c: 'x' })).toEqual([
      { path: 'a.b', key: 'b', value: '1', depth: 2 },
      { path: 'c', key: 'c', value: 'x', depth: 1 },
    ]);
  });

  it('indexes arrays and keeps empties visible', () => {
    expect(flatten({ xs: [1, 2], ys: [], obj: {} })).toEqual([
      { path: 'xs[0]', key: 'xs[0]', value: '1', depth: 2 },
      { path: 'xs[1]', key: 'xs[1]', value: '2', depth: 2 },
      { path: 'ys', key: 'ys', value: '[]', depth: 1 },
      { path: 'obj', key: 'obj', value: '{}', depth: 1 },
    ]);
  });

  it('renders a bare scalar without inventing a key', () => {
    expect(flatten(42)).toEqual([{ path: '', key: '(value)', value: '42', depth: 0 }]);
  });
});

describe('OtherPanel', () => {
  afterEach(cleanup);

  it('shows the label and collapses a long body until asked', () => {
    const data = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, i]));
    render(<OtherPanel content={{ label: 'Coverage', data }} panelId="p" sid="s1" />);

    expect(screen.getByText('Coverage')).toBeTruthy();
    expect(screen.getAllByRole('definition')).toHaveLength(12);

    fireEvent.click(screen.getByRole('button', { name: /restantes/ }));
    expect(screen.getAllByRole('definition')).toHaveLength(20);
  });

  it('reports content that does not match the kind instead of throwing', () => {
    render(<OtherPanel content={'nope'} panelId="p" sid="s1" />);
    expect(screen.queryByTestId('panel-other')).toBeNull();
  });
});
