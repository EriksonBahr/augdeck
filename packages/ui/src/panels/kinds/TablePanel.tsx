import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { parsePanelContent, type PanelContent } from '@augdeck/shared';
import { InvalidContent } from './InvalidContent';
import type { PanelKindProps } from './types';

/** Must match `.panel-table td` in panels.css: the window math assumes a fixed row height. */
export const ROW_HEIGHT = 22;
export const VIRTUAL_THRESHOLD = 200;
const OVERSCAN = 10;
/** A pane that is hidden or not laid out yet reports 0; render a screenful anyway. */
const FALLBACK_VIEWPORT = 480;

export interface RowWindow {
  first: number;
  count: number;
}

export function windowOf(total: number, scrollTop: number, viewport: number): RowWindow {
  if (total <= VIRTUAL_THRESHOLD) return { first: 0, count: total };
  const height = viewport > 0 ? viewport : FALLBACK_VIEWPORT;
  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const count = Math.min(total - first, Math.ceil(height / ROW_HEIGHT) + OVERSCAN * 2);
  return { first, count };
}

function TableView({ data }: { data: PanelContent['table'] }): JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(0);

  // The dock, Expand and the panel's zoom (F41) all change the height in the table's own pixels.
  useEffect(() => {
    const element = scrollRef.current;
    if (element === null) return undefined;
    const read = (): void => setViewport(element.clientHeight);
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const total = data.rows.length;
  const { first, count } = windowOf(total, scrollTop, viewport);
  const slice = useMemo(() => data.rows.slice(first, first + count), [data.rows, first, count]);
  const above = first * ROW_HEIGHT;
  const below = (total - first - count) * ROW_HEIGHT;

  return (
    <div
      className="panel-table-scroll"
      data-testid="panel-table"
      data-rows={total}
      ref={scrollRef}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
    >
      <table className="panel-table">
        <thead>
          <tr>
            {data.columns.map((column, index) => (
              <th key={`${column}-${index}`} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {above > 0 ? <tr aria-hidden="true" style={{ height: above }} /> : null}
          {slice.map((row, index) => (
            <tr key={first + index} data-row={first + index}>
              {data.columns.map((_, column) => (
                <td key={column}>{row[column] ?? ''}</td>
              ))}
            </tr>
          ))}
          {below > 0 ? <tr aria-hidden="true" style={{ height: below }} /> : null}
        </tbody>
      </table>
    </div>
  );
}

export function TablePanel({ content }: PanelKindProps): JSX.Element {
  const parsed = useMemo(() => parsePanelContent('table', content), [content]);
  if (!parsed.success) return <InvalidContent kind="table" error={parsed.error} />;
  return <TableView data={parsed.data} />;
}
