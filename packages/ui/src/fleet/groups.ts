import type { Session } from '@augdeck/shared';

export interface FleetGroup {
  cwd: string;
  /** Short enough to read in a narrow rail, unique across the visible groups. */
  label: string;
  sessions: Session[];
  /** The most urgent rank inside the group; a repo that needs the operator floats up. */
  rank: number;
}

const segments = (cwd: string): string[] => cwd.split('/').filter((part) => part.length > 0);

function shortLabel(cwd: string, depth: number): string {
  const parts = segments(cwd);
  if (parts.length === 0) return cwd;
  return parts.slice(Math.max(0, parts.length - depth)).join('/');
}

/**
 * Sessions belong to a repository, and several sessions on one repository is the normal case for
 * this product — a flat list buries that. Labels grow leftwards only as far as it takes to tell
 * two visible groups apart, so `api` stays `api` until another `api` shows up.
 */
export function labelFor(cwd: string, all: readonly string[]): string {
  const others = all.filter((other) => other !== cwd);
  for (let depth = 1; depth <= 4; depth += 1) {
    const label = shortLabel(cwd, depth);
    if (!others.some((other) => shortLabel(other, depth) === label)) return label;
  }
  return cwd;
}

export function groupByCwd(
  sessions: readonly Session[],
  rankOf: (session: Session) => number,
): FleetGroup[] {
  const byCwd = new Map<string, Session[]>();
  for (const session of sessions) {
    const bucket = byCwd.get(session.cwd);
    if (bucket) bucket.push(session);
    else byCwd.set(session.cwd, [session]);
  }

  const cwds = [...byCwd.keys()];
  return cwds
    .map((cwd) => {
      const members = [...(byCwd.get(cwd) ?? [])].sort(
        (a, b) => rankOf(a) - rankOf(b) || a.createdAt - b.createdAt,
      );
      return {
        cwd,
        label: labelFor(cwd, cwds),
        sessions: members,
        rank: Math.min(...members.map(rankOf)),
      };
    })
    .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));
}
