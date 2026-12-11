import { WORKSPACE_LAYOUT_ID, type ClientData, type ClientMessageType } from '@augdeck/shared';
import { encodeBase64 } from './base64';
import { getClient, useAugDeckStore } from './store';

function send<T extends ClientMessageType>(t: T, data: ClientData[T]): void {
  getClient()?.send(t, data);
}

export interface TerminalDims {
  cols: number;
  rows: number;
}

/** Imperative surface for components: one function per C1 client→server message. */
export const actions = {
  attach(sid: string, dims: TerminalDims): void {
    send('attach', { sid, cols: dims.cols, rows: dims.rows });
  },

  detach(sid: string): void {
    send('detach', { sid });
  },

  input(sid: string, data: string | Uint8Array): void {
    send('pty.input', { sid, dataB64: encodeBase64(data) });
  },

  resize(sid: string, dims: TerminalDims): void {
    send('pty.resize', { sid, cols: dims.cols, rows: dims.rows });
  },

  createSession(cwd: string, name?: string): void {
    send('session.create', name === undefined ? { cwd } : { cwd, name });
  },

  closeSession(sid: string): void {
    send('session.close', { sid });
  },

  renameSession(sid: string, name: string): void {
    send('session.rename', { sid, name });
  },

  focusSession(sid: string | null): void {
    useAugDeckStore.getState().setFocused(sid);
    send('session.focus', { sid });
  },

  parkSession(sid: string): void {
    send('session.park', { sid });
  },

  resumeSession(sid: string): void {
    send('session.resume', { sid });
  },

  killSession(sid: string): void {
    send('session.kill', { sid });
  },

  archiveSession(sid: string): void {
    send('session.archive', { sid });
  },

  restoreSession(sid: string): void {
    send('session.restore', { sid });
  },

  requestHistory(): void {
    send('session.history', {});
  },

  closePanel(sid: string, panelId: string): void {
    send('panel.close', { sid, panelId });
  },

  saveLayout(json: Record<string, unknown>): void {
    send('layout.save', { id: WORKSPACE_LAYOUT_ID, json });
  },

  ping(): void {
    send('ping', {});
  },
};
