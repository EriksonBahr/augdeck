import { useShellStore } from '../shell/shellStore';
import { useAugDeckStore } from '../state';

/** The shell tab sends `session.focus` straight over the wire; `focusedSid` is the store's copy. */
export function useVisibleSid(): string | null {
  const focused = useAugDeckStore((s) => s.focusedSid);
  const active = useShellStore((s) => s.activeSid);
  return focused ?? active;
}

/** The same session, read once: what an action run from a key or the palette acts on. */
export function visibleSid(): string | null {
  return useAugDeckStore.getState().focusedSid ?? useShellStore.getState().activeSid;
}
