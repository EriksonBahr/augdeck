import { useId, type JSX, type KeyboardEvent } from 'react';
import type { Knob } from './parse';

/** Up to this many options a knob is a segmented control; past it, a select. */
const SEGMENTS_MAX = 3;

const STEP: Record<string, 1 | -1> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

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
  const id = useId();
  const { name, options } = knob;

  if (options.length > SEGMENTS_MAX) {
    return (
      <label className="canvas-knob">
        <span className="canvas-knob-name">{name}</span>
        <select aria-label={name} value={value} onChange={(event) => onChange(event.target.value)}>
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
    );
  }

  // APG radio group: one tab stop, the checked option; arrows move the choice and the focus.
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const at = options.indexOf(value);
    const step = STEP[event.key];
    const next =
      step !== undefined
        ? (at + step + options.length) % options.length
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? options.length - 1
            : null;
    if (next === null) return;
    event.preventDefault();
    const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    buttons?.[next]?.focus();
    const option = options[next];
    if (option !== undefined && option !== value) onChange(option);
  };

  return (
    <span className="canvas-knob">
      <span className="canvas-knob-name" id={id}>
        {name}
      </span>
      <span className="canvas-segments" role="radiogroup" aria-labelledby={id}>
        {options.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={option === value}
            tabIndex={option === value ? 0 : -1}
            onClick={() => onChange(option)}
            onKeyDown={onKeyDown}
          >
            {option}
          </button>
        ))}
      </span>
    </span>
  );
}
