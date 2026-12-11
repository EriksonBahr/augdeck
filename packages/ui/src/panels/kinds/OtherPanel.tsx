import { useState, type JSX } from 'react';
import { parsePanelContent } from '@augdeck/shared';
import { InvalidContent } from './InvalidContent';
import type { PanelKindProps } from './types';

const COLLAPSE_FROM = 12;

export type Row = { path: string; key: string; value: string; depth: number };

/** Leaves only: an object is worth showing as the path to its scalars, not as a bracket tree. */
export function flatten(value: unknown, path = '', depth = 0): Row[] {
  if (Array.isArray(value)) {
    if (value.length === 0) return [{ path, key: label(path), value: '[]', depth }];
    return value.flatMap((item, index) => flatten(item, `${path}[${index}]`, depth + 1));
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length === 0) return [{ path, key: label(path), value: '{}', depth }];
    return entries.flatMap(([key, item]) =>
      flatten(item, path === '' ? key : `${path}.${key}`, depth + 1),
    );
  }
  return [{ path, key: label(path), value: scalar(value), depth }];
}

function label(path: string): string {
  const tail = path.split('.').at(-1) ?? path;
  return tail === '' ? '(value)' : tail;
}

function scalar(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  return String(value);
}

/**
 * The escape hatch's renderer: it must stay readable for anything, and slightly worse than a
 * typed kind — a comfortable `other` would stop anyone from ever asking for the real one.
 */
export function OtherPanel({ content }: PanelKindProps): JSX.Element {
  const parsed = parsePanelContent('other', content);
  const [open, setOpen] = useState(false);
  if (!parsed.success) return <InvalidContent kind="other" error={parsed.error} />;

  const rows = flatten(parsed.data.data);
  const shown = open ? rows : rows.slice(0, COLLAPSE_FROM);

  return (
    <div className="panel-other" data-testid="panel-other">
      {parsed.data.label === undefined ? null : (
        <p className="other-label">{parsed.data.label}</p>
      )}
      <dl className="other-rows">
        {shown.map((row) => (
          <div className="other-row" key={row.path} data-depth={row.depth}>
            <dt title={row.path}>{row.key}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
      {rows.length > shown.length || open ? (
        <button type="button" className="other-more" onClick={() => setOpen(!open)}>
          {open ? 'mostrar menos' : `mostrar ${rows.length - shown.length} restantes`}
        </button>
      ) : null}
    </div>
  );
}
