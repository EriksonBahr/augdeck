import { basename, relative } from 'node:path';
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
import { isHtmlEnabled } from '../mcp/html-gate.js';
import type { PanelStore } from '../mcp/panels.js';
import type { DaemonContext } from '../seams.js';
import { composeCanvasComments } from './compose.js';
import { designChild, linkedStyles, listDesigns, readDesign, realPath } from './design.js';
import {
  contentFromRead,
  contentWithProblem,
  designPanelId,
  designPath,
  isInside,
  isStyleName,
  isVisibleChange,
  type DesignFile,
} from './rules.js';
import { isSaved, saveDraft } from './save.js';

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

const TITLE_MAX = 60;

function canvasOf(panel: Panel | undefined): { panel: Panel; content: CanvasContent } | null {
  if (panel?.kind !== 'canvas') return null;
  const content = parsePanelContent('canvas', panel.content);
  return content.success ? { panel, content: content.data } : null;
}

function afterRead(previous: CanvasContent | undefined, read: DesignFile): CanvasContent {
  return contentFromRead(previous, read, (savedTo, savedHash) => isSaved(read, savedTo, savedHash));
}

/** C3 `ui_canvas_open`: read the design, upsert the panel, answer with what was read. */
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
    content: afterRead(previous, read),
    placement: input.placement_hint ?? 'context',
    pin: input.pin ?? false,
    updatedAt: Date.now(),
  });
  ctx.log.info({ sid, panelId: input.panel_id, boards: read.boards, draft: read.draft }, 'canvas opened');
  return { ok: true, panel_id: input.panel_id, boards: read.boards, draft: read.draft };
}

/** F46, C1 "Canvas": save, send, list and open on the bus, and the refresh on the session's own writes. */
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

  ctx.bus.handle('canvas.list', (raw, client) => {
    const { sid, reqId } = raw as ClientData['canvas.list'];
    const session = ctx.registry.get(sid);
    if (session === undefined) {
      ctx.bus.sendTo(client, 'error', { code: 'unknown_session', msg: `no session ${sid}`, reqId });
      return;
    }
    ctx.bus.sendTo(client, 'canvas.list.ok', { reqId, designs: listDesigns(session.cwd) });
  });

  ctx.bus.handle('canvas.open', (raw, client) => {
    const { sid, reqId, path } = raw as ClientData['canvas.open'];
    const fail = (code: string, msg: string): void => ctx.bus.sendTo(client, 'error', { code, msg, reqId });
    const session = ctx.registry.get(sid);
    if (session === undefined) {
      fail('unknown_session', `no session ${sid}`);
      return;
    }
    if (!isHtmlEnabled()) {
      fail('panels_off', 'panels.html is off in config.json');
      return;
    }
    const design = designChild(path, session.cwd);
    if (design === null) {
      fail('not_a_design', `${path} is not a direct child of design/ in the session folder`);
      return;
    }
    const shown = panels.list().find((panel) => panel.sid === sid && canvasOf(panel)?.content.path === design);
    if (shown !== undefined) {
      ctx.bus.sendTo(client, 'canvas.open.ok', { reqId, panelId: shown.panelId });
      return;
    }
    const name = basename(design);
    const input = { panel_id: designPanelId(name), title: name.slice(0, TITLE_MAX), path: design };
    const opened = openCanvas({ ctx, panels }, sid, input);
    if (!opened.ok) {
      fail('not_a_design', opened.error);
      return;
    }
    ctx.bus.sendTo(client, 'canvas.open.ok', { reqId, panelId: opened.panel_id });
  });
}

/** C2 2.2.0: a write by the session to a file one of its canvases shows reads that design again. */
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
    if (!touches(found.content, written)) continue;
    const { panel, content } = found;
    const read = readDesign(content.path, session.cwd);
    const next = read.ok ? afterRead(content, read) : contentWithProblem(content, read.problem);
    if (!isVisibleChange(content, next)) continue;
    panels.upsert({ ...panel, content: next, updatedAt: Date.now() });
    ctx.log.debug({ sid: event.sid, panelId: panel.panelId, problem: next.problem }, 'canvas refreshed');
  }
}

/** C2 2.2.0: the design's file, a file inside its folder, or a stylesheet it links, read or not. */
function touches(content: CanvasContent, written: string): boolean {
  if (written === content.path) return true;
  if (content.pages !== undefined && isInside(content.path, written)) return true;
  return isStyleName(written) && linkedStyles(content).includes(written);
}
