import type { CSSProperties, JSX, ReactNode } from 'react';
import type { Chip, MirrorChip, StallChip } from './model';

export interface ChipFrameProps {
  active: boolean;
  bind: (element: HTMLElement | null) => void;
  onEnter: () => void;
  onGoto: () => void;
}

export interface MirrorChipProps extends ChipFrameProps {
  chip: MirrorChip;
}

export interface StallChipProps extends ChipFrameProps {
  chip: StallChip;
}

const MIRROR_LABEL: Record<string, string> = {
  permission: 'permission pending',
  elicitation: 'question in the TUI',
};

function ChipFrame({
  chip,
  active,
  bind,
  onEnter,
  children,
}: Omit<ChipFrameProps, 'onGoto'> & { chip: Chip; children: ReactNode }): JSX.Element {
  return (
    <div
      ref={bind}
      className="chip"
      data-testid={`chip-${chip.key}`}
      data-kind={chip.kind}
      data-sid={chip.sid}
      data-hue={chip.hue}
      data-active={active}
      style={{ '--chip-hue': String(chip.hue) } as CSSProperties}
      tabIndex={-1}
      role="group"
      aria-label={`decision · ${chip.label}`}
      onFocusCapture={onEnter}
    >
      <span className="chip-session" title={`active ${chip.active} · ${chip.sid}`}>
        {chip.label}
      </span>
      {children}
    </div>
  );
}

/** Permission/elicitation are answered in the TUI: v1 mirrors them without answer buttons. */
export function MirrorChipView({ chip, ...h }: MirrorChipProps): JSX.Element {
  return (
    <ChipFrame chip={chip} active={h.active} bind={h.bind} onEnter={h.onEnter}>
      <span className="chip-question">
        {chip.sources.map((source) => MIRROR_LABEL[source] ?? source).join(' · ')}
      </span>
      <button type="button" className="chip-goto" aria-label="go to session" onClick={h.onGoto}>
        ↗
      </button>
    </ChipFrame>
  );
}

/** A tool still running after `STALL_MS`. The chip only jumps to the session. */
export function StallChipView({ chip, ...h }: StallChipProps): JSX.Element {
  return (
    <ChipFrame chip={chip} active={h.active} bind={h.bind} onEnter={h.onEnter}>
      <span className="chip-question">{`${chip.tool} for ${chip.minutes}min`}</span>
      <button type="button" className="chip-goto" aria-label="view" onClick={h.onGoto}>
        view
      </button>
    </ChipFrame>
  );
}
