import { parsePanelContent, type ClientData, type Panel, type PanelContent } from '@augdeck/shared';
import type { PanelStore } from '../mcp/panels.js';
import type { DaemonContext } from '../seams.js';
import { composeReview } from './compose.js';

export { composeReview, type ComposedReview } from './compose.js';

const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';

/** C3 4.2.0: an upsert of an existing diff panel keeps the review the daemon stored. */
export function keepReview(stored: Panel | undefined, next: Panel): Panel {
  if (stored?.kind !== 'diff' || next.kind !== 'diff') return next;
  const review = (stored.content as { review?: unknown } | null)?.review;
  const content = next.content as Record<string, unknown> | null;
  if (review === undefined || content === null || typeof content !== 'object' || 'review' in content) return next;
  return { ...next, content: { ...content, review } };
}

/** F39, C1 "Review": the operator's review lives in the diff panel and reaches its session. */
export function attachReview(ctx: DaemonContext, panels: PanelStore): void {
  const diffOf = (sid: string, panelId: string): { panel: Panel; content: PanelContent['diff'] } | null => {
    const panel = panels.get(sid, panelId);
    if (panel?.kind !== 'diff') return null;
    const content = parsePanelContent('diff', panel.content);
    return content.success ? { panel, content: content.data } : null;
  };

  ctx.bus.handle('review.save', (raw, client) => {
    const { sid, panelId, drafts, dismissed } = raw as ClientData['review.save'];
    const found = diffOf(sid, panelId);
    if (found === null) {
      ctx.bus.sendTo(client, 'error', { code: 'unknown_panel', msg: `no diff panel ${panelId} in ${sid}` });
      return;
    }
    const sent = found.content.review?.sent ?? [];
    // Not an update of what the panel shows: its age stays the agent's or git's.
    panels.upsert({ ...found.panel, content: { ...found.content, review: { drafts, dismissed, sent } } });
  });

  ctx.bus.handle('review.send', (raw, client) => {
    const { sid, panelId, reqId } = raw as ClientData['review.send'];
    const fail = (code: string, msg: string): void => ctx.bus.sendTo(client, 'error', { code, msg, reqId });
    const found = diffOf(sid, panelId);
    if (found === null) {
      fail('unknown_panel', `no diff panel ${panelId} in ${sid}`);
      return;
    }
    const { panel, content } = found;
    const { message, ids } = composeReview(panel.title, content);
    if (ids.length === 0) {
      fail('nothing_to_send', 'every comment is already sent or dismissed');
      return;
    }
    // A parked session's process may take seconds to exit, and `has` outlives the process: a
    // write to either is lost.
    const state = ctx.registry.get(sid)?.state;
    if (state === undefined || state === 'parked' || state === 'dead' || ctx.pty.pid(sid) === undefined) {
      fail('session_not_running', 'the session is not running: start it and send again');
      return;
    }
    // One write: the paste markers keep the newlines in the composer, the CR submits the whole.
    ctx.pty.write(sid, `${PASTE_START}${message}${PASTE_END}\r`);
    const review = content.review ?? { drafts: [], dismissed: [], sent: [] };
    // Sent ids of comments and drafts that are gone would only grow the list.
    const present = new Set([...(content.comments ?? []).map((c) => c.id), ...review.drafts.map((d) => d.id)]);
    const sent = [...review.sent.filter((id) => present.has(id)), ...ids];
    panels.upsert({ ...panel, content: { ...content, review: { ...review, sent } } });
    ctx.bus.sendTo(client, 'review.send.ok', { reqId, count: ids.length });
    ctx.log.info({ sid, panelId, count: ids.length }, 'review reached the session');
  });
}
