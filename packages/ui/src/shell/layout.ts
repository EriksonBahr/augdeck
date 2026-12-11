import { z } from 'zod';

/** C6: `json = { dockview, ui: { sidebar, context, zen } }` under id `workspace`. */
export { WORKSPACE_LAYOUT_ID } from '@augdeck/shared';
export const LAYOUT_SAVE_DEBOUNCE_MS = 1000;

/** Per dock: `true` = expanded panel, `false` = collapsed rail. A dock is never absent. */
export const uiFlagsSchema = z.object({
  sidebar: z.boolean(),
  context: z.boolean(),
  zen: z.boolean(),
});
export type UiFlags = z.infer<typeof uiFlagsSchema>;

export type DockGroup = 'sidebar' | 'context';
export const DOCK_GROUPS: readonly DockGroup[] = ['sidebar', 'context'];

export const DOCK_LABELS: Record<DockGroup, string> = {
  sidebar: 'Fleet',
  context: 'Context',
};

export const DOCK_SIDE: Record<DockGroup, 'left' | 'right'> = {
  sidebar: 'left',
  context: 'right',
};

/**
 * Size applied when a dock expands. Without it Dockview splits the axis evenly on re-show and
 * a side dock would take half the terminal.
 */
export const DOCK_EXPANDED_SIZE: Record<DockGroup, { width: number }> = {
  sidebar: { width: 280 },
  context: { width: 380 },
};

export const workspaceLayoutSchema = z.object({
  dockview: z.unknown(),
  ui: uiFlagsSchema,
});
export type WorkspaceLayout = z.infer<typeof workspaceLayoutSchema>;

/** The terminal is the product; docks start collapsed and the operator opens what it needs. */
export const DEFAULT_UI_FLAGS: UiFlags = {
  sidebar: false,
  context: false,
  zen: false,
};

export function buildWorkspaceLayout(dockview: unknown, ui: UiFlags): Record<string, unknown> {
  return { dockview, ui: { ...ui } };
}

export function parseWorkspaceLayout(raw: unknown): WorkspaceLayout | null {
  const parsed = workspaceLayoutSchema.safeParse(raw);
  if (!parsed.success) {
    console.warn('workspace layout ignored:', parsed.error.issues.map((i) => i.message).join('; '));
    return null;
  }
  return parsed.data;
}

export interface Debouncer {
  schedule: (run: () => void) => void;
  flush: () => void;
  cancel: () => void;
}

export function createDebouncer(delayMs: number): Debouncer {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: (() => void) | null = null;

  const cancel = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    pending = null;
  };

  const flush = (): void => {
    const run = pending;
    cancel();
    run?.();
  };

  return {
    schedule: (run) => {
      pending = run;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
    flush,
    cancel,
  };
}
