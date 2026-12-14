import type { JSX } from 'react';
import { KnobControl } from './KnobControl';
import type { Knob } from './parse';

export function Toolbar({
  zoom,
  onFit,
  onActual,
  knobs,
  values,
  onKnob,
  working,
}: {
  zoom: number;
  onFit: () => void;
  onActual: () => void;
  /** The file's knobs; a board's own sit beside its title. */
  knobs: Knob[];
  values: Record<string, string>;
  onKnob: (name: string, value: string) => void;
  /** C4 `working`. */
  working: boolean;
}): JSX.Element {
  return (
    <div className="canvas-toolbar" role="toolbar" aria-label="Canvas">
      <button type="button" data-testid="canvas-fit" onClick={onFit}>
        Fit all
      </button>
      <button type="button" data-testid="canvas-actual" onClick={onActual}>
        100 %
      </button>
      <span className="canvas-zoom-level" data-testid="canvas-zoom">
        {Math.round(zoom * 100)} %
      </span>
      {knobs.map((knob) => (
        <KnobControl
          key={knob.name}
          knob={knob}
          value={values[knob.name] ?? knob.options[0] ?? ''}
          onChange={(value) => onKnob(knob.name, value)}
        />
      ))}
      {working ? (
        <span className="canvas-presence" data-testid="canvas-presence" role="status">
          Claude is working
        </span>
      ) : null}
    </div>
  );
}
