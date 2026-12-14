import type { JSX } from 'react';
import type { Knob } from './parse';

/** Switching costs no turn: the value stays in the viewer and reaches the frames as data. */
export function KnobControl({
  knob,
  value,
  onChange,
}: {
  knob: Knob;
  value: string;
  onChange: (value: string) => void;
}): JSX.Element {
  return (
    <label className="canvas-knob">
      <span className="canvas-knob-name">{knob.name}</span>
      <select aria-label={knob.name} value={value} onChange={(event) => onChange(event.target.value)}>
        {knob.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}
