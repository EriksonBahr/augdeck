import { useState } from 'react';
import type { JSX, KeyboardEvent, PointerEvent } from 'react';

const MIN = 0.3;
const MAX = 0.7;
const STEP = 0.02;

export const SASH_CENTRE = 0.5;

const clamp = (ratio: number): number => Math.min(MAX, Math.max(MIN, ratio));

/** The line between two halves of its parent; `ratio` is the left one's share of the width. */
export function Sash({
  label,
  ratio,
  onChange,
}: {
  label: string;
  ratio: number;
  onChange: (ratio: number) => void;
}): JSX.Element {
  const [dragging, setDragging] = useState(false);

  const drag = (event: PointerEvent<HTMLDivElement>): void => {
    const box = event.currentTarget.parentElement?.getBoundingClientRect();
    if (!dragging || box === undefined || box.width === 0) return;
    onChange(clamp((event.clientX - box.left) / box.width));
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const step = event.key === 'ArrowLeft' ? -STEP : event.key === 'ArrowRight' ? STEP : 0;
    if (step === 0) return;
    event.preventDefault();
    onChange(clamp(ratio + step));
  };

  return (
    <div
      className="sash"
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={MIN * 100}
      aria-valuemax={MAX * 100}
      aria-valuenow={Math.round(ratio * 100)}
      data-dragging={dragging ? '' : undefined}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      }}
      onPointerMove={drag}
      onLostPointerCapture={() => setDragging(false)}
      onDoubleClick={() => onChange(SASH_CENTRE)}
      onKeyDown={onKeyDown}
    />
  );
}
