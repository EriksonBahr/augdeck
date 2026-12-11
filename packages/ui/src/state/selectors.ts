import type { Group, Session } from '@augdeck/shared';
import type { AugDeckState } from './store';

/**
 * Selectors run on every store notification, so anything that builds a new array must be
 * memoized on the source references or zustand re-renders forever.
 */
function memo1<A, R>(fn: (a: A) => R): (a: A) => R {
  let lastA: A | undefined;
  let last: R;
  let filled = false;
  return (a) => {
    if (!filled || lastA !== a) {
      lastA = a;
      last = fn(a);
      filled = true;
    }
    return last;
  };
}

const tabs = memo1((sessions: Map<string, Session>): Session[] =>
  [...sessions.values()].sort((a, b) => a.createdAt - b.createdAt),
);

const groupList = memo1((groups: Map<string, Group>): Group[] =>
  [...groups.values()].sort((a, b) => a.createdAt - b.createdAt),
);

export interface BadgeCounts {
  needsYou: number;
  unread: number;
  working: number;
}

const badges = memo1((sessions: Map<string, Session>): BadgeCounts => {
  let needsYou = 0;
  let unread = 0;
  let working = 0;
  for (const session of sessions.values()) {
    if (session.state === 'needs_you') needsYou += 1;
    if (session.state === 'working') working += 1;
    if (session.flags.unread) unread += 1;
  }
  return { needsYou, unread, working };
});

export const selectTabs = (state: AugDeckState): Session[] => tabs(state.sessions);

export const selectGroups = (state: AugDeckState): Group[] => groupList(state.groups);

export const selectBadges = (state: AugDeckState): BadgeCounts => badges(state.sessions);

export const selectSession =
  (sid: string) =>
  (state: AugDeckState): Session | undefined =>
    state.sessions.get(sid);

export const selectIsConnected = (state: AugDeckState): boolean => state.connection === 'open';
