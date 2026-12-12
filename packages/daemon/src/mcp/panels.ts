import {
  APP_STATE_MAX_BYTES,
  clientDataSchemas,
  parsePanelContent,
  type AppState,
  type ClientData,
  type Panel,
} from '@augdeck/shared';
import { keepReview } from '../review/index.js';
import type { DaemonContext } from '../seams.js';
import { panelActionInput } from './app-action.js';
import { isStateTooBig, mergeAppState } from './app-state.js';

export type PatchResult = { ok: true; state: AppState } | { ok: false; error: string };

/** In-memory panel table keyed by sid + panelId (C3 upsert semantics); F12 makes it write-through. */
export class PanelStore {
  private readonly panels = new Map<string, Panel>();

  constructor(private readonly ctx: DaemonContext) {
    ctx.bus.handle('panel.close', (data) => this.onClose(data));
    ctx.bus.handle('panel.action', (data) => this.onAction(data));
    // Mirrors every published panel, including the ones persistence replays at boot: without it
    // a restored `app` panel would be unknown to `ui_app_state` until the model resent it.
    ctx.bus.observe('panel.upsert', ({ panel }) =>
      this.panels.set(key(panel.sid, panel.panelId), panel),
    );
  }

  list(): Panel[] {
    return [...this.panels.values()];
  }

  get(sid: string, panelId: string): Panel | undefined {
    return this.panels.get(key(sid, panelId));
  }

  upsert(next: Panel): void {
    const panel = keepReview(this.get(next.sid, next.panelId), next);
    this.panels.set(key(panel.sid, panel.panelId), panel);
    this.ctx.bus.publish('panel.upsert', { panel });
  }

  remove(sid: string, panelId: string): boolean {
    const existed = this.panels.delete(key(sid, panelId));
    this.ctx.bus.publish('panel.removed', { panelId, sid });
    return existed;
  }

  /** C3 `ui_app_state`: merge, keep the view, broadcast the merged state (C1 `panel.state`). */
  patchState(sid: string, panelId: string, patch: AppState, now: number): PatchResult {
    const panel = this.get(sid, panelId);
    if (panel === undefined) {
      return {
        ok: false,
        error: `no panel "${panelId}" in this session; create it with ui_app_upsert`,
      };
    }
    if (panel.kind !== 'app') {
      return {
        ok: false,
        error:
          `panel "${panelId}" is kind "${panel.kind}", not "app"; only a live panel carries ` +
          'state, so create one with ui_app_upsert under another panel_id',
      };
    }
    const content = parsePanelContent('app', panel.content);
    if (!content.success) {
      return {
        ok: false,
        error: `panel "${panelId}" holds unreadable app content; resend it with ui_app_upsert`,
      };
    }
    const state = mergeAppState(content.data.state, patch);
    if (isStateTooBig(state)) {
      return { ok: false, error: `merged app state is larger than ${APP_STATE_MAX_BYTES} bytes` };
    }
    this.panels.set(key(sid, panelId), {
      ...panel,
      // Spread, not a rebuild: `onAction` lives beside the view and a patch must not drop it.
      content: { ...content.data, state },
      updatedAt: now,
    });
    this.ctx.bus.publish('panel.state', { sid, panelId, state });
    return { ok: true, state };
  }

  /** A widget asked for something (F17): every viewer hears it, and the owning session may too. */
  private onAction(data: unknown): void {
    const parsed = clientDataSchemas['panel.action'].safeParse(data);
    if (!parsed.success) {
      this.ctx.log.warn({ issues: parsed.error.issues }, 'discarding invalid panel.action');
      return;
    }
    this.ctx.log.info({ ...parsed.data }, 'panel action');
    this.ctx.bus.publish('panel.action', parsed.data);
    this.deliver(parsed.data);
  }

  /**
   * C3 3.2.0: writing here is writing in the operator's terminal, so only a panel that declared
   * `on_action` gets to, and only a short line naming itself -- never the payload.
   */
  private deliver({ sid, panelId, action, payload }: ClientData['panel.action']): void {
    const panel = this.get(sid, panelId);
    if (panel === undefined || panel.kind !== 'app') return;
    const content = parsePanelContent('app', panel.content);
    if (!content.success) return;
    const mode = content.data.onAction ?? 'off';
    const input = panelActionInput(mode, panelId, action, payload);
    if (input === null || !this.ctx.pty.has(sid)) return;
    this.ctx.pty.write(sid, input);
    this.ctx.log.info({ sid, panelId, action, mode }, 'panel action reached the session');
  }

  private onClose(data: unknown): void {
    const parsed = clientDataSchemas['panel.close'].safeParse(data);
    if (!parsed.success) {
      this.ctx.log.warn({ issues: parsed.error.issues }, 'discarding invalid panel.close');
      return;
    }
    this.remove(parsed.data.sid, parsed.data.panelId);
  }
}

function key(sid: string, panelId: string): string {
  return JSON.stringify([sid, panelId]);
}
