import type { Session } from '@augdeck/shared';
import { useAugDeckStore } from '../state/store';
import type { ShellServices } from './services';
import { useShellStore } from './shellStore';

type Send = ShellServices['send'];

/**
 * The steps every focus change takes, wherever it starts. `PanelHost` prefers `focusedSid` over the
 * active tab, so skipping the middle one empties the context dock.
 */
export function focusSession(send: Send, sid: string): void {
  const store = useShellStore.getState();
  if (store.activeSid === sid) return;
  store.activate(sid);
  useAugDeckStore.getState().setFocused(sid);
  send('session.focus', { sid });
}

/**
 * An operator's selection, by tab, fleet row or key: the fleet scope follows the session's group,
 * or goes global for a loose one (C6). Automatic focus calls `focusSession` and leaves the scope.
 */
export function selectSession(send: Send, session: Session): void {
  useShellStore.getState().setScope(session.gid ?? null);
  focusSession(send, session.sid);
}

export function commitSessionRename(send: Send, session: Session | undefined, sid: string, name: string): void {
  const trimmed = name.trim();
  useShellStore.getState().setRenaming(null);
  if (trimmed.length === 0 || trimmed === session?.name) return;
  send('session.rename', { sid, name: trimmed });
}
