import { z } from 'zod';
import type { AppState } from '@augdeck/shared';
import { fromFrame } from '../html/bridge';

/** `augdeck:reload` is the error boundary's way out: the host answers with a fresh frame. */
const appFrameMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('augdeck:resize'), height: z.number().finite() }),
  z.object({ type: z.literal('augdeck:reload') }),
  z.object({ type: z.literal('augdeck:escape') }),
  z.object({
    type: z.literal('augdeck:action'),
    action: z.string().min(1).max(64),
    payload: z.unknown(),
  }),
]);

export type AppFrameMessage = z.infer<typeof appFrameMessageSchema>;

export interface StateMessage {
  type: 'augdeck:state';
  state: AppState;
}

export function stateMessage(state: AppState): StateMessage {
  return { type: 'augdeck:state', state };
}

export function appFrameMessage(event: MessageEvent, frame: Window | null): AppFrameMessage | null {
  if (!fromFrame(event, frame)) return null;
  const parsed = appFrameMessageSchema.safeParse(event.data);
  return parsed.success ? parsed.data : null;
}
