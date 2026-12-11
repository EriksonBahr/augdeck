import { z } from 'zod';

export const HEIGHT_MIN = 80;
export const HEIGHT_MAX = 1200;

const frameMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('augdeck:resize'), height: z.number().finite() }),
  z.object({
    type: z.literal('augdeck:action'),
    action: z.string().min(1).max(64),
    payload: z.unknown(),
  }),
]);

export type FrameMessage = z.infer<typeof frameMessageSchema>;

export interface InitMessage {
  type: 'augdeck:init';
  props: { panelId: string; sid: string | null };
}

export function initMessage(panelId: string, sid: string | null): InitMessage {
  return { type: 'augdeck:init', props: { panelId, sid } };
}

export function clampHeight(height: number): number {
  if (!Number.isFinite(height)) return HEIGHT_MIN;
  return Math.min(HEIGHT_MAX, Math.max(HEIGHT_MIN, Math.round(height)));
}

/**
 * A sandbox without `allow-same-origin` has an opaque origin, so `event.origin` is the string
 * `"null"` for every such frame on the page and can never identify a sender. Identity is the
 * window handle: `event.source` is the object this host itself created, and no other document
 * can produce it. The origin check only rejects senders that are *not* opaque.
 */
export function fromFrame(event: MessageEvent, frame: Window | null): boolean {
  if (frame === null || event.source !== frame) return false;
  return event.origin === 'null';
}

export function frameMessage(event: MessageEvent, frame: Window | null): FrameMessage | null {
  if (!fromFrame(event, frame)) return null;
  const parsed = frameMessageSchema.safeParse(event.data);
  return parsed.success ? parsed.data : null;
}
