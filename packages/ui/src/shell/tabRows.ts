import type { Group, Session } from '@augdeck/shared';

/**
 * C6: the short statistics a group tab shows. Derived from the members on every render (C4 rule
 * 5) -- a group holds no state of its own, and a counter that remembers is a counter that lies.
 */
export interface GroupStats {
  total: number;
  needsYou: number;
  working: boolean;
  unread: boolean;
}

export type TabRow =
  | {
      kind: 'group';
      group: Group;
      members: Session[];
      stats: GroupStats;
      /** The member on the terminal; the group tab is the active tab and names it (C6 4.0.0). */
      current: Session | undefined;
    }
  | { kind: 'session'; session: Session };

export function groupStats(members: readonly Session[]): GroupStats {
  return {
    total: members.length,
    needsYou: members.filter((s) => s.state === 'needs_you').length,
    working: members.some((s) => s.state === 'working' || s.state === 'starting'),
    unread: members.some((s) => s.flags.unread),
  };
}

/**
 * The rendered strip, in order: groups by creation, then the loose sessions. A grouped session
 * has no tab of its own (C6 4.0.0); `1..9` numbers this list, so what the operator sees is what
 * the key reaches. A `gid` no group in `groups` carries means loose (C4 rule 2).
 */
export function buildTabRows(
  sessions: readonly Session[],
  groups: readonly Group[],
  activeSid: string | null,
): TabRow[] {
  const members = new Map<string, Session[]>(groups.map((group) => [group.gid, []]));
  const loose: Session[] = [];
  for (const session of sessions) {
    const bucket = session.gid === undefined ? undefined : members.get(session.gid);
    if (bucket === undefined) loose.push(session);
    else bucket.push(session);
  }

  const rows: TabRow[] = [];
  for (const group of [...groups].sort((a, b) => a.createdAt - b.createdAt)) {
    const own = members.get(group.gid) ?? [];
    rows.push({
      kind: 'group',
      group,
      members: own,
      stats: groupStats(own),
      current: own.find((s) => s.sid === activeSid),
    });
  }
  for (const session of loose) rows.push({ kind: 'session', session });
  return rows;
}
