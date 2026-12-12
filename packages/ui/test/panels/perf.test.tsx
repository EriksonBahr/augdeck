import { cleanup, fireEvent, screen } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ROW_HEIGHT, VIRTUAL_THRESHOLD, usePanelExpand } from '../../src/panels';
import { makePanel, renderHost, resetPanels, setPanels } from './harness';

const DIFF_LINES = 2000;
const COMMENTS = 50;
const TABLE_ROWS = 1000;
/**
 * jsdom is slower than a browser and a shared CI runner slower again; the point is the shape of
 * the cost, not the absolute number.
 */
const BUDGET_MS = process.env.CI ? 9000 : 3000;
/** A diff test measures four steps: its own timeout must not be the tighter bound. */
const DIFF_TIMEOUT_MS = 4 * BUDGET_MS + 5000;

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
  // Acceptance 3, diff half. F37: the summary mounts first, a file opens at 300 lines, and the
  // whole file and the side-by-side layout (expanded, wide) stay within the same budget.
  it(`renders a ${DIFF_LINES} line diff whole and side by side`, () => {
    setPanels(
      [makePanel({ panelId: 'big', sid: 's1', kind: 'diff', content: { unified: unifiedDiff(DIFF_LINES) } })],
      's1',
    );

    const mount = measure(() => {
      renderHost();
    });
    expect(document.querySelectorAll('.d2h-code-line')).toHaveLength(0);
    const open = measure(() => {
      fireEvent.click(screen.getByRole('button', { name: 'src/big.ts' }));
    });
    const first = document.querySelectorAll('.d2h-code-line').length;
    const whole = measure(() => {
      fireEvent.click(screen.getByRole('button', { name: /^Show \d+ more lines$/ }));
    });
    const rendered = document.querySelectorAll('.d2h-code-line').length;
    const sideBySide = measure(() => {
      usePanelExpand.getState().open();
    });

    console.log(
      `diff ${DIFF_LINES} lines: mount ${mount.toFixed(0)}ms, open ${open.toFixed(0)}ms (${first} lines), ` +
        `whole ${whole.toFixed(0)}ms (${rendered} lines), expanded side by side ${sideBySide.toFixed(0)}ms`,
    );
    expect(first).toBeLessThan(300);
    expect(rendered).toBeGreaterThan(DIFF_LINES);
    expect(document.querySelector('.d2h-files-diff')).toBeTruthy();
    expect(mount).toBeLessThan(BUDGET_MS);
    expect(open).toBeLessThan(BUDGET_MS);
    expect(whole).toBeLessThan(BUDGET_MS);
    expect(sideBySide).toBeLessThan(BUDGET_MS);
  }, DIFF_TIMEOUT_MS);

  // F39: comments go into rows of their own; the file's markup is drawn as often as without them.
  it(`opens a ${DIFF_LINES} line file with ${COMMENTS} comments within the same budget`, () => {
    // Every fifth text line is removed, so the new side has four fifths of the lines.
    const newLines = (DIFF_LINES * 4) / 5;
    const step = Math.floor(newLines / COMMENTS);
    const comments = Array.from({ length: COMMENTS }, (_, i) => ({
      id: `c${i}`,
      path: 'src/big.ts',
      line: 1 + i * step,
      body: `finding ${i}`,
    }));
    setPanels(
      [
        makePanel({
          panelId: 'big',
          sid: 's1',
          kind: 'diff',
          content: { unified: unifiedDiff(DIFF_LINES), comments },
        }),
      ],
      's1',
    );
    renderHost();
    const open = measure(() => {
      fireEvent.click(screen.getByRole('button', { name: 'src/big.ts' }));
    });
    const underLines = document.querySelectorAll('.diff-note-row [data-testid="diff-note"]').length;
    const atEnd = document.querySelectorAll('[data-testid="diff-notes-rest"] [data-testid="diff-note"]').length;
    const whole = measure(() => {
      fireEvent.click(screen.getByRole('button', { name: /^Show \d+ more lines$/ }));
    });
    const wholeUnder = document.querySelectorAll('.diff-note-row [data-testid="diff-note"]').length;
    const sideBySide = measure(() => {
      usePanelExpand.getState().open();
    });
    const sideUnder = document.querySelectorAll('.diff-chosen .diff-note-row [data-testid="diff-note"]').length;
    const sideWhole = measure(() => {
      fireEvent.click(screen.getByRole('button', { name: /^Show \d+ more lines$/ }));
    });
    const sideWholeUnder = document.querySelectorAll('.diff-chosen .diff-note-row [data-testid="diff-note"]').length;

    console.log(
      `diff ${DIFF_LINES} lines, ${COMMENTS} comments: open ${open.toFixed(0)}ms (${underLines} under lines, ` +
        `${atEnd} at the end), whole ${whole.toFixed(0)}ms (${wholeUnder} under lines), ` +
        `expanded side by side ${sideBySide.toFixed(0)}ms (${sideUnder} under lines), ` +
        `side by side whole ${sideWhole.toFixed(0)}ms (${sideWholeUnder} under lines)`,
    );
    expect(underLines + atEnd).toBe(COMMENTS);
    expect(underLines).toBeGreaterThan(0);
    expect(atEnd).toBeGreaterThan(0);
    expect(wholeUnder).toBe(COMMENTS);
    expect(sideUnder).toBe(underLines);
    expect(sideWholeUnder).toBe(COMMENTS);
    expect(open).toBeLessThan(BUDGET_MS);
    expect(whole).toBeLessThan(BUDGET_MS);
    expect(sideBySide).toBeLessThan(BUDGET_MS);
    expect(sideWhole).toBeLessThan(BUDGET_MS);
  }, DIFF_TIMEOUT_MS);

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
