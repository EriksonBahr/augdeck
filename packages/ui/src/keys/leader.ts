import { LEADER_WINDOW_MS } from '@augdeck/shared';
import { chordFromEvent, isEditableTarget, isModifierKey } from './chord';
import type { Keybindings } from './bindings';

export interface LeaderEngineOptions {
  target: EventTarget;
  /** Read late so overrides loaded after boot take effect without re-attaching. */
  keys: () => Keybindings;
  run: (actionId: string) => void;
  onOpenChange: (open: boolean) => void;
  windowMs?: number;
}

export interface LeaderEngine {
  isOpen: () => boolean;
  cancel: () => void;
  dispose: () => void;
}

function consume(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
}

/**
 * C6: `keydown` on the document capture phase, so the leader is consumed before the
 * focused content (xterm) can see it. While the window is open every key belongs to
 * the leader — bound or not.
 */
export function createLeaderEngine(options: LeaderEngineOptions): LeaderEngine {
  const windowMs = options.windowMs ?? LEADER_WINDOW_MS;
  let open = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const setOpen = (next: boolean): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (next) timer = setTimeout(() => setOpen(false), windowMs);
    if (open === next) return;
    open = next;
    options.onOpenChange(open);
  };

  const handler = (raw: Event): void => {
    const event = raw as KeyboardEvent;
    if (isModifierKey(event.key)) return;
    const keys = options.keys();
    const chord = chordFromEvent(event);

    if (open) {
      consume(event);
      setOpen(false);
      if (chord === 'esc') return;
      const actionId = keys.bindings[chord];
      if (actionId !== undefined) options.run(actionId);
      return;
    }

    if (chord === keys.leader) {
      consume(event);
      setOpen(true);
      return;
    }

    const direct = keys.direct[chord];
    if (direct === undefined) return;
    // Bare keys stay with whatever is being typed into.
    if (!chord.includes('+') && isEditableTarget(event.target)) return;
    consume(event);
    options.run(direct);
  };

  options.target.addEventListener('keydown', handler, true);

  return {
    isOpen: () => open,
    cancel: () => setOpen(false),
    dispose: () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      options.target.removeEventListener('keydown', handler, true);
    },
  };
}
