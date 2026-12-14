import type { JSX, ReactNode } from 'react';
import { CANVAS_COMMENTS_MAX } from '@augdeck/shared';
import { nextStop, percent } from './camera';
import { KnobControl } from './KnobControl';
import type { Knob } from './parse';

export function Toolbar({
  zoom,
  onStep,
  onFit,
  onActual,
  knobs,
  values,
  onKnob,
  working,
  commenting,
  canComment,
  onComment,
  children,
}: {
  zoom: number;
  /** To the next stop, about the centre of the view. */
  onStep: (direction: 1 | -1) => void;
  onFit: () => void;
  onActual: () => void;
  /** The file's knobs; a board's own sit beside its title. */
  knobs: Knob[];
  values: Record<string, string>;
  onKnob: (name: string, value: string) => void;
  /** C4 `working`. */
  working: boolean;
  /** Picking, or the box of a pick open. */
  commenting: boolean;
  /** False once the viewer holds as many comments as one send takes. */
  canComment: boolean;
  onComment: () => void;
  /** Save, for a draft. */
  children?: ReactNode;
}): JSX.Element {
  const level = percent(zoom);
  return (
    <div className="canvas-toolbar" role="toolbar" aria-label="Canvas">
      <span className="panel-zoom" role="group" aria-label="Canvas zoom">
        <button type="button" aria-label="Zoom out" disabled={nextStop(zoom, -1) === zoom} onClick={() => onStep(-1)}>
          −
        </button>
        <button
          type="button"
          className="panel-zoom-level"
          data-testid="canvas-zoom"
          aria-label={`Reset zoom (${level}%)`}
          title="Back to 100%"
          onClick={onActual}
        >
          {level}%
        </button>
        <button type="button" aria-label="Zoom in" disabled={nextStop(zoom, 1) === zoom} onClick={() => onStep(1)}>
          +
        </button>
      </span>
      <button type="button" data-testid="canvas-fit" onClick={onFit}>
        Fit all
      </button>
      <button
        type="button"
        data-testid="canvas-comment"
        aria-pressed={commenting}
        disabled={!commenting && !canComment}
        title={canComment ? 'Click an element, or a board title, to comment on it' : `${CANVAS_COMMENTS_MAX} comments: send them first`}
        onClick={onComment}
      >
        Comment
      </button>
      {knobs.map((knob) => (
        <KnobControl
          key={knob.name}
          knob={knob}
          value={values[knob.name] ?? knob.options[0] ?? ''}
          onChange={(value) => onKnob(knob.name, value)}
        />
      ))}
      {children}
      {working ? (
        <span className="canvas-presence" data-testid="canvas-presence" role="status">
          Claude is working
        </span>
      ) : null}
    </div>
  );
}
