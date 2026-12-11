import type { Group, Session } from '@augdeck/shared';

/**
 * C6 2.1.0: the short statistics a closed group shows. Derived from the members on every render
 * (C4 rule 5) -- a group holds no state of its own, and a counter that remembers is a counter
 * that lies.
 */
export interface GroupStats {
  total: number;
  needsYou: number;
  working: boolean;
  unread: boolean;
}

export type TabRow =
  | { kind: 'group'; group: Group; expanded: boolean; stats: GroupStats }
  | { kind: 'session'; session: Session; inGroup: boolean };

export function groupStats(members: readonly Session[]): GroupStats {
  return {
    total: members.length,
    needsYou: members.filter((s) => s.state === 'needs_you').length,
    working: members.some((s) => s.state === 'working' || s.state === 'starting'),
    unread: members.some((s) => s.flags.unread),
  };
}

/**
 * The rendered strip, in order: groups first by creation, then the loose sessions. `1..9` numbers
 * this list, so what the operator sees is what the key reaches.
 *
 * A `gid` no group in `groups` carries means loose (C4 rule 2), and a collapsed group still shows
 * the active session, because closing a folder must never hide what is on the terminal (C6).
 */
export function buildTabRows(
  sessions: readonly Session[],
  groups: readonly Group[],
  expanded: ReadonlySet<string>,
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
    const isExpanded = expanded.has(group.gid);
    rows.push({ kind: 'group', group, expanded: isExpanded, stats: groupStats(own) });
    const shown = isExpanded ? own : own.filter((s) => s.sid === activeSid);
    for (const session of shown) rows.push({ kind: 'session', session, inGroup: true });
  }
  for (const session of loose) rows.push({ kind: 'session', session, inGroup: false });
  return rows;
}
