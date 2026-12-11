import { cleanup, fireEvent, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ROW_HEIGHT, VIRTUAL_THRESHOLD } from '../../src/panels';
import { makePanel, renderHost, resetPanels, setPanels } from './harness';

const DIFF_LINES = 2000;
const TABLE_ROWS = 1000;
/** jsdom is slower than a browser; the point is the shape of the cost, not the absolute number. */
const BUDGET_MS = 3000;

function unifiedDiff(lines: number): string {
  const out = [
    'diff --git a/src/big.ts b/src/big.ts',
    '--- a/src/big.ts',
    '+++ b/src/big.ts',
    `@@ -1,${lines} +1,${lines} @@`,
  ];
  for (let i = 0; i < lines; i += 1) {
    if (i % 5 === 0) out.push(`-const gone${i} = ${i};`);
    else if (i % 5 === 1) out.push(`+const next${i} = ${i};`);
    else out.push(` const keep${i} = ${i};`);
  }
  return out.join('\n');
}

function tableRows(rows: number): (string | number)[][] {
  return Array.from({ length: rows }, (_, i) => [`row-${i}`, i, i % 2 === 0 ? 'even' : 'odd']);
}

function measure(run: () => void): number {
  const start = performance.now();
  act(run);
  return performance.now() - start;
}

beforeEach(resetPanels);
afterEach(cleanup);

describe('large payloads', () => {
  // Acceptance 3, diff half.
  it(`renders a ${DIFF_LINES} line diff and toggles side-by-side`, () => {
    setPanels(
      [makePanel({ panelId: 'big', sid: 's1', kind: 'diff', content: { unified: unifiedDiff(DIFF_LINES) } })],
      's1',
    );

    const mount = measure(() => {
      renderHost();
    });
    const rendered = document.querySelectorAll('.d2h-code-line').length;
    const toggle = measure(() => {
      fireEvent.click(screen.getByRole('button', { name: 'side by side' }));
    });

    console.log(
      `diff ${DIFF_LINES} lines: mount ${mount.toFixed(0)}ms, ${rendered} code lines, side-by-side toggle ${toggle.toFixed(0)}ms`,
    );
    expect(rendered).toBeGreaterThan(DIFF_LINES);
    expect(mount).toBeLessThan(BUDGET_MS);
    expect(toggle).toBeLessThan(BUDGET_MS);
  });

  // Acceptance 3, table half.
  it(`virtualizes a ${TABLE_ROWS} row table`, () => {
    setPanels(
      [
        makePanel({
          panelId: 'rows',
          sid: 's1',
          kind: 'table',
          content: { columns: ['name', 'n', 'parity'], rows: tableRows(TABLE_ROWS) },
        }),
      ],
      's1',
    );

    const mount = measure(() => {
      renderHost();
    });
    const mounted = document.querySelectorAll('tbody tr[data-row]').length;
    const scroll = measure(() => {
      fireEvent.scroll(screen.getByTestId('panel-table'), {
        target: { scrollTop: 500 * ROW_HEIGHT },
      });
    });

    console.log(
      `table ${TABLE_ROWS} rows: mount ${mount.toFixed(0)}ms, ${mounted} rows in DOM, scroll ${scroll.toFixed(0)}ms`,
    );
    expect(mounted).toBeLessThan(VIRTUAL_THRESHOLD);
    expect(mount).toBeLessThan(BUDGET_MS);
    expect(scroll).toBeLessThan(BUDGET_MS);

    const visible = [...document.querySelectorAll('tbody tr[data-row]')].map((row) =>
      Number(row.getAttribute('data-row')),
    );
    expect(Math.min(...visible)).toBeGreaterThan(400);
    expect(document.querySelector('tbody tr[data-row="0"]')).toBeNull();
  });

  it('keeps small tables unvirtualized', () => {
    setPanels(
      [
        makePanel({
          panelId: 'small',
          sid: 's1',
          kind: 'table',
          content: { columns: ['name', 'n', 'parity'], rows: tableRows(50) },
        }),
      ],
      's1',
    );
    renderHost();
    expect(document.querySelectorAll('tbody tr[data-row]')).toHaveLength(50);
  });
});
