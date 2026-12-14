import { relative } from 'node:path';
import { z } from 'zod';
import {
  parsePanelContent,
  type CanvasContent,
  type ClientData,
  type Panel,
  type PanelPlacement,
} from '@augdeck/shared';
import { submitToComposer } from '../composer/index.js';
import type { HookEvent, HookIngest } from '../hooks/index.js';
import type { PanelStore } from '../mcp/panels.js';
import type { DaemonContext } from '../seams.js';
import { composeCanvasComments } from './compose.js';
import { readDesign, realPath } from './design.js';
import { contentFromRead, contentWithProblem, designPath, isVisibleChange } from './rules.js';
import { saveDraft } from './save.js';

export { composeCanvasComments } from './compose.js';
export { readDesign } from './design.js';

export interface CanvasDeps {
  ctx: DaemonContext;
  panels: PanelStore;
}

/** C3 `ui_canvas_open` input, as the tool validated it. */
export interface CanvasOpenInput {
  panel_id: string;
  title: string;
  path: string;
  placement_hint?: PanelPlacement | undefined;
  pin?: boolean | undefined;
}

export type CanvasOpenResult =
  | { ok: true; panel_id: string; boards: number; draft: boolean }
  | { ok: false; error: string };

/** C2 2.1.0: the tools whose `PostToolUse` may have written a design file. */
const WRITERS = new Set(['Write', 'Edit', 'MultiEdit']);
const writeInputSchema = z.object({ file_path: z.string().min(1) });

function canvasOf(panel: Panel | undefined): { panel: Panel; content: CanvasContent } | null {
  if (panel?.kind !== 'canvas') return null;
  const content = parsePanelContent('canvas', panel.content);
  return content.success ? { panel, content: content.data } : null;
}

/** C3 `ui_canvas_open`: read the file, upsert the panel, answer with what was read. */
export function openCanvas({ ctx, panels }: CanvasDeps, sid: string, input: CanvasOpenInput): CanvasOpenResult {
  const session = ctx.registry.get(sid);
  if (session === undefined) return { ok: false, error: `unknown augdeck session ${sid}` };
  const read = readDesign(input.path, session.cwd);
  if (!read.ok) return { ok: false, error: read.message };
  const previous = canvasOf(panels.get(sid, input.panel_id))?.content;
  panels.upsert({
    panelId: input.panel_id,
    sid,
    title: input.title,
    kind: 'canvas',
    content: contentFromRead(previous, read),
    placement: input.placement_hint ?? 'context',
    pin: input.pin ?? false,
    updatedAt: Date.now(),
  });
  ctx.log.info({ sid, panelId: input.panel_id, boards: read.boards, draft: read.draft }, 'canvas opened');
  return { ok: true, panel_id: input.panel_id, boards: read.boards, draft: read.draft };
}

/** F45, C1 "Canvas": save and send on the bus, and the refresh on the session's own writes. */
export function attachCanvas(ctx: DaemonContext, panels: PanelStore, hooks: Pick<HookIngest, 'onHookEvent'>): void {
  hooks.onHookEvent((event) => refresh(ctx, panels, event));

  ctx.bus.handle('canvas.save', (raw, client) => {
    const { sid, panelId, reqId, force } = raw as ClientData['canvas.save'];
    const fail = (code: string, msg: string): void => ctx.bus.sendTo(client, 'error', { code, msg, reqId });
    const session = ctx.registry.get(sid);
    const found = canvasOf(panels.get(sid, panelId));
    if (session === undefined || found === null) {
      fail('unknown_panel', `no canvas panel ${panelId} in ${sid}`);
      return;
    }
    const { panel, content } = found;
    const cwd = realPath(session.cwd);
    if (!content.draft) {
      fail('not_a_draft', `${relative(cwd, content.path)} is already in the project`);
      return;
    }
    const saved = saveDraft(content, cwd, force === true);
    if (!saved.ok) {
      fail(saved.code, saved.msg);
      return;
    }
    // Not an update of what the panel shows: its age stays the agent's.
    panels.upsert({ ...panel, content: { ...content, savedTo: saved.target, savedHash: saved.hash, saved: true } });
    ctx.bus.sendTo(client, 'canvas.save.ok', { reqId, path: relative(cwd, saved.target) });
    ctx.log.info({ sid, panelId, target: saved.target }, 'canvas draft saved');
  });

  ctx.bus.handle('canvas.send', (raw, client) => {
    const { sid, panelId, reqId, comments } = raw as ClientData['canvas.send'];
    const fail = (code: string, msg: string): void => ctx.bus.sendTo(client, 'error', { code, msg, reqId });
    const session = ctx.registry.get(sid);
    const found = canvasOf(panels.get(sid, panelId));
    if (session === undefined || found === null) {
      fail('unknown_panel', `no canvas panel ${panelId} in ${sid}`);
      return;
    }
    const message = composeCanvasComments(found.content, realPath(session.cwd), comments);
    if (!submitToComposer(ctx, sid, message)) {
      fail('session_not_running', 'the session is not running: start it and send again');
      return;
    }
    ctx.bus.sendTo(client, 'canvas.send.ok', { reqId, count: comments.length });
    ctx.log.info({ sid, panelId, count: comments.length }, 'canvas comments reached the session');
  });
}

/** C2 2.1.0: a write by the session to the file of one of its canvases reads that file again. */
function refresh(ctx: DaemonContext, panels: PanelStore, event: HookEvent): void {
  if (event.event !== 'PostToolUse' || !WRITERS.has(event.body.tool_name ?? '')) return;
  const input = writeInputSchema.safeParse((event.body as { tool_input?: unknown }).tool_input);
  const session = ctx.registry.get(event.sid);
  if (!input.success || session === undefined) return;
  let written: string | undefined;
  for (const stored of panels.list()) {
    if (stored.sid !== event.sid) continue;
    const found = canvasOf(stored);
    if (found === null) continue;
    written ??= realPath(designPath(input.data.file_path, event.body.cwd || session.cwd));
    if (found.content.path !== written) continue;
    const { panel, content } = found;
    const read = readDesign(content.path, session.cwd);
    const next = read.ok ? contentFromRead(content, read) : contentWithProblem(content, read.problem);
    if (!isVisibleChange(content, next)) continue;
    panels.upsert({ ...panel, content: next, updatedAt: Date.now() });
    ctx.log.debug({ sid: event.sid, panelId: panel.panelId, problem: next.problem }, 'canvas refreshed');
  }
}
