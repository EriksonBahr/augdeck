import { GROUP_NAME_MAX, type LiveSession } from '@augdeck/shared';

/** The sessions of one folder, in the order they came. */
export interface LiveFolder {
  cwd: string;
  sessions: LiveSession[];
}

const parts = (path: string): string[] => path.split(/[\\/]/).filter((part) => part.length > 0);

/** The last `depth` names of a path, as a group may be called: cut from the left. */
function tail(path: string, depth: number): string {
  const name = parts(path).slice(-depth).join('/') || path;
  return name.length <= GROUP_NAME_MAX ? name : `…${name.slice(1 - GROUP_NAME_MAX)}`;
}

export const folderName = (path: string): string => tail(path, 1);

/** Folders with several sessions first; each kind keeps the order its newest session gives it. */
export function byFolder(live: readonly LiveSession[]): LiveFolder[] {
  const folders = new Map<string, LiveFolder>();
  for (const session of live) {
    const folder = folders.get(session.cwd);
    if (folder === undefined) folders.set(session.cwd, { cwd: session.cwd, sessions: [session] });
    else folder.sessions.push(session);
  }
  const all = [...folders.values()];
  return [...all.filter((f) => f.sessions.length > 1), ...all.filter((f) => f.sessions.length === 1)];
}

/**
 * cwd -> group name, for the folders that bring two sessions or more. A group is found by its name
 * (C1), so two folders called `app` take as much of their paths as tells them apart.
 */
export function groupNames(chosen: readonly LiveSession[]): Map<string, string> {
  const cwds = byFolder(chosen).flatMap((f) => (f.sessions.length > 1 ? [f.cwd] : []));
  const names = new Map<string, string>();
  for (const cwd of cwds) {
    const clashes = (depth: number): boolean =>
      cwds.some((other) => other !== cwd && tail(other, depth).toLowerCase() === tail(cwd, depth).toLowerCase());
    let depth = 1;
    while (depth < parts(cwd).length && clashes(depth)) depth += 1;
    names.set(cwd, tail(cwd, depth));
  }
  return names;
}
