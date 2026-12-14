import { CANVAS_TRAIL_MAX, canvasCommentSchema, type CanvasComment } from '@augdeck/shared';
import type { Rect } from './layout';

/** C1 `CanvasComment` bounds shared has no constant for. */
export const TAG_MAX = 300;
export const TEXT_MAX = 120;
export const STEP_MAX = 120;

/** What the operator did on a board, in the order they did it. */
export type Step =
  | { kind: 'click'; text: string }
  | { kind: 'open'; board: string }
  | { kind: 'restart'; board: string }
  | { kind: 'knob'; name: string; value: string };

export interface Target {
  /** The opening tag as rendered. */
  tag: string;
  text?: string;
}

/** A comment the viewer holds until `canvas.send`. `rect` places its pin, frame px; null = the whole board. */
export interface Pending {
  id: number;
  comment: CanvasComment;
  rect: Rect | null;
}

/** One line, cut: text a frame reports comes from a page the model wrote. */
export function clip(value: string, max: number): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

export function stepText(step: Step): string {
  switch (step.kind) {
    case 'click':
      return clip(`click "${clip(step.text, STEP_MAX)}"`, STEP_MAX);
    case 'open':
      return clip(`open board "${step.board}"`, STEP_MAX);
    case 'restart':
      return clip(`board "${step.board}" restarted`, STEP_MAX);
    case 'knob':
      return clip(`set ${step.name}=${step.value}`, STEP_MAX);
  }
}

/** Only the last steps are kept: a comment takes no more. */
export function addStep(trail: readonly string[], step: Step): string[] {
  return [...trail, stepText(step)].slice(-CANVAS_TRAIL_MAX);
}

/** The C1 comment, or null when the shape refuses it (an empty body, a board that is no slug). */
export function makeComment(input: {
  board: string;
  target: Target | null;
  body: string;
  knobs: Readonly<Record<string, string>>;
  trail: readonly string[];
}): CanvasComment | null {
  const { board, target, knobs } = input;
  const trail = input.trail.slice(-CANVAS_TRAIL_MAX);
  const parsed = canvasCommentSchema.safeParse({
    board,
    ...(target === null
      ? {}
      : { target: { tag: target.tag, ...(target.text === undefined || target.text === '' ? {} : { text: target.text }) } }),
    body: input.body.trim(),
    ...(Object.keys(knobs).length === 0 ? {} : { knobs: { ...knobs } }),
    ...(trail.length === 0 ? {} : { trail }),
  });
  return parsed.success ? parsed.data : null;
}
