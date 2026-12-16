import { createContext, useContext, useMemo } from 'react';
import type {
  ClientData,
  ClientMessageType,
  FeedbackItem,
  Group,
  LiveSession,
  ServerData,
  Session,
} from '@augdeck/shared';
import { selectGroups } from '../state/selectors';
import { onFeedbackOpen, startClient, useAugDeckStore, type FeedbackOpenListener } from '../state/store';
import type { ConnectionStatus } from '../state/ws-client';
import { byLastActive } from './lastActive';

/** Everything the shell needs from the outside world; swapped wholesale in tests. */
export interface ShellServices {
  useSessions: () => Session[];
  useGroups: () => Group[];
  /** Archived sessions, most recent activity first; `null` until `session.history` answers (F33). */
  useHistory: () => Session[] | null;
  /** Claude Code sessions open outside AugDeck; `null` until `session.live` answers (F47). */
  useLiveSessions: () => LiveSession[] | null;
  /** Pending feedback reports, newest first (C1 2.7.0). */
  useFeedback: () => FeedbackItem[];
  /** C1 3.3.0 `feedback.open`, once per arrival; returns the unsubscribe. */
  onFeedbackOpen: (fn: FeedbackOpenListener) => () => void;
  /** The daemon's latest C1 `error`; each arrival is a new object, even when it repeats. */
  useLastError: () => ServerData['error'] | null;
  useConnection: () => ConnectionStatus;
  /** The daemon's version from `hello`; `null` before the first one. */
  useServerVersion: () => string | null;
  send: <T extends ClientMessageType>(t: T, data: ClientData[T]) => void;
}

function useStoreSessions(): Session[] {
  const sessions = useAugDeckStore((s) => s.sessions);
  return useMemo(() => [...sessions.values()].sort((a, b) => a.createdAt - b.createdAt), [sessions]);
}

function useStoreHistory(): Session[] | null {
  const history = useAugDeckStore((s) => s.history);
  return useMemo(() => (history === null ? null : [...history.values()].sort(byLastActive)), [history]);
}

/** Newest first; the id breaks ties so the list never shuffles. */
export function byNewest(a: FeedbackItem, b: FeedbackItem): number {
  return b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function useStoreFeedback(): FeedbackItem[] {
  const feedback = useAugDeckStore((s) => s.feedback);
  return useMemo(() => [...feedback.values()].sort(byNewest), [feedback]);
}

export const daemonServices: ShellServices = {
  useSessions: useStoreSessions,
  useGroups: () => useAugDeckStore(selectGroups),
  useHistory: useStoreHistory,
  useLiveSessions: () => useAugDeckStore((s) => s.liveSessions),
  useFeedback: useStoreFeedback,
  onFeedbackOpen,
  useLastError: () => useAugDeckStore((s) => s.lastError),
  useConnection: () => useAugDeckStore((s) => s.connection),
  useServerVersion: () => useAugDeckStore((s) => s.serverVersion),
  send: (t, data) => startClient().send(t, data),
};

const ShellServicesContext = createContext<ShellServices>(daemonServices);

export const ShellServicesProvider = ShellServicesContext.Provider;

export function useShellServices(): ShellServices {
  return useContext(ShellServicesContext);
}
