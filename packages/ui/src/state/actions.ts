import {
  WORKSPACE_LAYOUT_ID,
  type ClientData,
  type ClientMessageType,
  type DiffScope,
  type ReviewDraft,
} from '@augdeck/shared';
import { encodeBase64 } from './base64';
import { getClient, panelKey, useAugDeckStore } from './store';

function send<T extends ClientMessageType>(t: T, data: ClientData[T]): void {
  getClient()?.send(t, data);
}

let gitDiffAsks = 0;
let reviewSends = 0;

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

  /** C1 3.1.0: the answer is the session's `augdeck-diff` panel, or a refusal said in the dock. */
  requestGitDiff(sid: string, scope: DiffScope, showAnyway: readonly string[] = []): void {
    const store = useAugDeckStore.getState();
    const full = [...new Set([...(store.gitDiffs.get(sid)?.full ?? []), ...showAnyway])];
    gitDiffAsks += 1;
    const reqId = `diff-${gitDiffAsks}-${Date.now().toString(36)}`;
    store.noteGitDiff(sid, { reqId, scope, full, status: 'pending' });
    send('git.diff', { sid, scope, reqId, ...(full.length === 0 ? {} : { full }) });
  },

  /** C1 3.2.0: drafts and dismissed ids whole; the panel's `panel.upsert` is the answer. */
  saveReview(sid: string, panelId: string, drafts: ReviewDraft[], dismissed: string[]): void {
    send('review.save', { sid, panelId, drafts, dismissed });
  },

  /** C1 3.2.0: the answer is `review.send.ok`, or a refusal said beside the panel's Send. */
  sendReview(sid: string, panelId: string): void {
    reviewSends += 1;
    const reqId = `review-${reviewSends}-${Date.now().toString(36)}`;
    useAugDeckStore.getState().noteReviewSend(panelKey(sid, panelId), { reqId, status: 'pending' });
    send('review.send', { sid, panelId, reqId });
  },

  saveLayout(json: Record<string, unknown>): void {
    send('layout.save', { id: WORKSPACE_LAYOUT_ID, json });
  },

  ping(): void {
    send('ping', {});
  },
};
