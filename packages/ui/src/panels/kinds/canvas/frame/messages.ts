import { z } from 'zod';
import { fromFrame } from '../../html/bridge';
import type { PatchOp } from '../patch';

/**
 * Every message between the canvas and a board's frame. `runtime.ts` runs inside the frame and
 * can import nothing, so it spells these `type`s again; the runtime tests hold the two together.
 */
export type HostMessage =
  | { type: 'canvas:knob'; name: string; value: string | null }
  | { type: 'canvas:patch'; ops: PatchOp[] }
  | { type: 'canvas:styles'; css: string };

export const knobMessage = (name: string, value: string | null): HostMessage => ({ type: 'canvas:knob', name, value });
export const patchMessage = (ops: PatchOp[]): HostMessage => ({ type: 'canvas:patch', ops });
export const stylesMessage = (css: string): HostMessage => ({ type: 'canvas:styles', css });

/** Up to this many changed elements are outlined per update. */
export const MARKS_MAX = 5;

const finite = z.number().finite();
const rectSchema = z.object({ x: finite, y: finite, w: finite, h: finite });

const frameMessageSchema = z.discriminatedUnion('type', [
  /** `<a href="#<board>">` clicked; every other navigation is dropped in the frame. */
  z.object({ type: z.literal('canvas:link'), board: z.string().max(64) }),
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
