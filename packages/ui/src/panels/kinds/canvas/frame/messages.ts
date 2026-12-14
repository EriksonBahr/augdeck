import { z } from 'zod';
import { fromFrame } from '../../html/bridge';
import { clip, STEP_MAX, TAG_MAX, TEXT_MAX } from '../comments';
import type { PatchOp } from '../patch';

/**
 * Every message between the canvas and a board's frame. `runtime.ts` runs inside the frame and
 * can import nothing, so it spells these `type`s again; the runtime tests hold the two together.
 */
export type HostMessage =
  | { type: 'canvas:knob'; name: string; value: string | null }
  | { type: 'canvas:patch'; ops: PatchOp[] }
  /** The shared styles, and the CSS of each stylesheet placeholder by its key. */
  | { type: 'canvas:styles'; css: string; sheets: Record<string, string> }
  /** While on, a click picks the element under it and the board never sees the click. */
  | { type: 'canvas:pick'; on: boolean };

export const knobMessage = (name: string, value: string | null): HostMessage => ({ type: 'canvas:knob', name, value });
export const patchMessage = (ops: PatchOp[]): HostMessage => ({ type: 'canvas:patch', ops });
export const stylesMessage = (css: string, sheets: Record<string, string> = {}): HostMessage => ({
  type: 'canvas:styles',
  css,
  sheets,
});
export const pickMessage = (on: boolean): HostMessage => ({ type: 'canvas:pick', on });

/** Up to this many changed elements are outlined per update. */
export const MARKS_MAX = 5;
/** A followed link's `href`, as long as the frame reports it. */
export const HREF_MAX = 2000;

const finite = z.number().finite();
const rectSchema = z.object({ x: finite, y: finite, w: finite, h: finite });

/** A board's own script can post these too: text, folded and cut, never markup. */
const line = (max: number) =>
  z
    .string()
    .transform((value) => clip(value, max))
    .pipe(z.string().min(1));

const frameMessageSchema = z.discriminatedUnion('type', [
  /** Pick on: the element under the pointer, frame px; null = none, or the page itself. */
  z.object({ type: z.literal('canvas:hover'), rect: rectSchema.nullable() }),
  /** Pick on: what a click picked; no `tag` = the whole board. */
  z.object({
    type: z.literal('canvas:picked'),
    tag: line(TAG_MAX).optional(),
    text: z
      .string()
      .transform((value) => clip(value, TEXT_MAX))
      .optional(),
    rect: rectSchema.nullable(),
  }),
  /** Pick off: a click on a control, named by its label or text. */
  z.object({ type: z.literal('canvas:click'), text: z.string().transform((value) => clip(value, STEP_MAX)) }),
  /** A relative link followed, `href` as written; the host resolves it. All navigation is dropped in the frame. */
  z.object({ type: z.literal('canvas:link'), href: z.string().min(1).max(HREF_MAX) }),
  /** A wheel nothing in the board could scroll by, or a zoom gesture; frame px. */
  z.object({
    type: z.literal('canvas:wheel'),
    dx: finite,
    dy: finite,
    mode: z.number().int().min(0).max(2),
    zoom: z.boolean(),
    x: finite,
    y: finite,
  }),
  /** After a patch: the changed elements, frame px. */
  z.object({ type: z.literal('canvas:changed'), rects: z.array(rectSchema).max(MARKS_MAX) }),
  /** A patch the live page no longer fits. */
  z.object({ type: z.literal('canvas:restart') }),
  /** An esc the board left alone belongs to the host (C6). */
  z.object({ type: z.literal('canvas:escape') }),
]);

export type FrameMessage = z.infer<typeof frameMessageSchema>;

/** Only from the board's own window; anything else, or any other shape, is `null`. */
export function frameMessage(event: MessageEvent, frame: Window | null): FrameMessage | null {
  if (!fromFrame(event, frame)) return null;
  const parsed = frameMessageSchema.safeParse(event.data);
  return parsed.success ? parsed.data : null;
}

export function send(frame: HTMLIFrameElement | null, message: HostMessage): void {
  frame?.contentWindow?.postMessage(message, '*');
}
