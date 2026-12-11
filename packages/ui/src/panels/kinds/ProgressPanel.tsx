import type { JSX } from 'react';
import { parsePanelContent, type PanelContent } from '@augdeck/shared';
import { InvalidContent } from './InvalidContent';
import type { PanelKindProps } from './types';

export function percentOf(content: PanelContent['progress']): number | null {
  if (content.total === undefined) return null;
  return Math.max(0, Math.min(100, (content.current / content.total) * 100));
}

/** What a collapsed dock shows without parsing prose: "12/20", or the count alone. */
export function progressLabel(content: PanelContent['progress']): string {
  return content.total === undefined
    ? String(content.current)
    : `${content.current}/${content.total}`;
}

/**
 * The model sends numbers; the bar and its transition belong to the UI. That is the whole point
 * of the kind: an ASCII bar in markdown costs a full repaint of prose per update and no dock can
 * read a count out of it.
 */
export function ProgressPanel({ content }: PanelKindProps): JSX.Element {
  const parsed = parsePanelContent('progress', content);
  if (!parsed.success) return <InvalidContent kind="progress" error={parsed.error} />;

  const value = parsed.data;
  const percent = percentOf(value);
  const state = value.state ?? 'running';
  const indeterminate = percent === null && state === 'running';

  return (
    <section className="panel-progress" data-state={state} data-testid="panel-progress">
      <header className="progress-head">
        {value.label === undefined ? null : <span className="progress-label">{value.label}</span>}
        <span className="progress-count" data-testid="progress-count">
          {progressLabel(value)}
          {value.unit === undefined ? null : ` ${value.unit}`}
        </span>
        {state === 'done' ? <span className="progress-mark">✓</span> : null}
        {state === 'failed' ? <span className="progress-mark">✗</span> : null}
      </header>

      <div
        className="progress-track"
        role="progressbar"
        aria-valuenow={percent ?? undefined}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={value.label ?? 'progress'}
        data-indeterminate={indeterminate}
      >
        <div
          className="progress-fill"
          data-testid="progress-fill"
          style={indeterminate ? undefined : { width: `${percent ?? 100}%` }}
        />
      </div>

      {value.latest === undefined ? null : (
        <p className="progress-latest" data-testid="progress-latest">
          {value.latest}
        </p>
      )}
    </section>
  );
}
