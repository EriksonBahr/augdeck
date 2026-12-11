import type { ServerData } from '@augdeck/shared';
import { getClient } from '../../../state/store';

export type PanelActionSender = (data: ServerData['panel.action']) => void;

let sender: PanelActionSender | null = null;

/** Overridable so a test can read the frame without a socket (C1 1.14.0 carries the real one). */
export function setPanelActionSender(next: PanelActionSender | null): void {
  sender = next;
}

export function emitPanelAction(data: ServerData['panel.action']): void {
  if (sender !== null) {
    sender(data);
    return;
  }
  getClient()?.send('panel.action', data);
}
