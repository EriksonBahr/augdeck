import { useSyncExternalStore } from 'react';
import type {
  ClientData,
  ClientMessageType,
  FeedbackItem,
  Group,
  LiveSession,
  ServerData,
  Session,
} from '@augdeck/shared';
import type { FeedbackOpenListener } from '../../state/store';
import type { ConnectionStatus } from '../../state/ws-client';
import { byLastActive } from '../lastActive';
import { byNewest, type ShellServices } from '../services';

export function makeSession(overrides: Partial<Session> & Pick<Session, 'sid'>): Session {
  return {
    name: overrides.sid,
    cwd: `/tmp/${overrides.sid}`,
    state: 'idle',
    needsYou: [],
    flags: { unread: false, compacting: false, bgTasks: 0, keepHot: false },
    createdAt: 1,
    lastEventAt: 1,
    ...overrides,
  };
}

export function makeFeedbackItem(
  overrides: Partial<FeedbackItem> & Pick<FeedbackItem, 'id'>,
): FeedbackItem {
  return {
    kind: 'missing_component',
    summary: `summary of ${overrides.id}`,
    createdAt: 1,
    issueUrl: `https://github.com/EriksonBahr/augdeck/issues/new?title=${overrides.id}&body=b`,
    searchUrl: `https://github.com/EriksonBahr/augdeck/issues?q=is%3Aissue%20${overrides.id}`,
    ...overrides,
  };
}

export function makeGroup(overrides: Partial<Group> & Pick<Group, 'gid'>): Group {
  return { name: overrides.gid, createdAt: 1, ...overrides };
}

export interface SentMessage<T extends ClientMessageType = ClientMessageType> {
  t: T;
  data: ClientData[T];
}

export interface FakeShellServices {
  services: ShellServices;
  sent: SentMessage[];
  setSessions: (sessions: Session[]) => void;
  setGroups: (groups: Group[]) => void;
  /** What `session.history.ok` would have delivered; `null` = not answered yet. */
  setHistory: (history: Session[] | null) => void;
  /** What `session.live.ok` would have delivered; `null` = not answered yet. */
  setLiveSessions: (live: LiveSession[] | null) => void;
  /** What `hello.feedback` and the `feedback.*` broadcasts would have left pending. */
  setFeedback: (feedback: FeedbackItem[]) => void;
  /** A C1 `feedback.open` arriving; `pending` is read from what `setFeedback` left. */
  deliverFeedbackOpen: (item: FeedbackItem) => void;
  /** What a C1 `error` from the daemon would have delivered. */
  setLastError: (error: ServerData['error'] | null) => void;
  setConnection: (connection: ConnectionStatus) => void;
  setServerVersion: (version: string | null) => void;
  sentOf: <T extends ClientMessageType>(t: T) => ClientData[T][];
}

/** Stand-in for the F03 store: same `@augdeck/shared` types, no socket. */
export function createFakeServices(
  initial: Session[] = [],
  initialGroups: Group[] = [],
): FakeShellServices {
  let sessions = [...initial].sort((a, b) => a.createdAt - b.createdAt);
  let groups = [...initialGroups].sort((a, b) => a.createdAt - b.createdAt);
  let history: Session[] | null = null;
  let live: LiveSession[] | null = null;
  let feedback: FeedbackItem[] = [];
  let lastError: ServerData['error'] | null = null;
  let connection: ConnectionStatus = 'open';
  let serverVersion: string | null = null;
  const listeners = new Set<() => void>();
  const openListeners = new Set<FeedbackOpenListener>();
  const sent: SentMessage[] = [];

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const notify = (): void => {
    for (const listener of listeners) listener();
  };
  const snapshot = (): Session[] => sessions;
  const groupSnapshot = (): Group[] => groups;
  const historySnapshot = (): Session[] | null => history;
  const liveSnapshot = (): LiveSession[] | null => live;
  const feedbackSnapshot = (): FeedbackItem[] => feedback;
  const errorSnapshot = (): ServerData['error'] | null => lastError;
  const connectionSnapshot = (): ConnectionStatus => connection;
  const versionSnapshot = (): string | null => serverVersion;

  return {
    services: {
      useSessions: () => useSyncExternalStore(subscribe, snapshot, snapshot),
      useGroups: () => useSyncExternalStore(subscribe, groupSnapshot, groupSnapshot),
      useHistory: () => useSyncExternalStore(subscribe, historySnapshot, historySnapshot),
      useLiveSessions: () => useSyncExternalStore(subscribe, liveSnapshot, liveSnapshot),
      useFeedback: () => useSyncExternalStore(subscribe, feedbackSnapshot, feedbackSnapshot),
      onFeedbackOpen: (fn) => {
        openListeners.add(fn);
        return () => {
          openListeners.delete(fn);
        };
      },
      useLastError: () => useSyncExternalStore(subscribe, errorSnapshot, errorSnapshot),
      useConnection: () => useSyncExternalStore(subscribe, connectionSnapshot, connectionSnapshot),
      useServerVersion: () => useSyncExternalStore(subscribe, versionSnapshot, versionSnapshot),
      send: (t, data) => sent.push({ t, data } as SentMessage),
    },
    sent,
    setSessions: (next) => {
      sessions = [...next].sort((a, b) => a.createdAt - b.createdAt);
      notify();
    },
    setGroups: (next) => {
      groups = [...next].sort((a, b) => a.createdAt - b.createdAt);
      notify();
    },
    setHistory: (next) => {
      history = next === null ? null : [...next].sort(byLastActive);
      notify();
    },
    setLiveSessions: (next) => {
      live = next;
      notify();
    },
    setFeedback: (next) => {
      feedback = [...next].sort(byNewest);
      notify();
    },
    deliverFeedbackOpen: (item) => {
      const pending = feedback.some((f) => f.id === item.id);
      for (const fn of [...openListeners]) fn(item, pending);
    },
    setLastError: (next) => {
      lastError = next;
      notify();
    },
    setConnection: (next) => {
      connection = next;
      notify();
    },
    setServerVersion: (next) => {
      serverVersion = next;
      notify();
    },
    sentOf: <T extends ClientMessageType>(t: T) =>
      sent.filter((m) => m.t === t).map((m) => m.data as ClientData[T]),
  };
}
