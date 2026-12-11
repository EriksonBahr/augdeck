import { treeStats, type PsRow } from '../platform/index.js';

/** RSS of the session's whole process tree; 0 when the root is already gone. */
export function treeRssBytes(rows: readonly PsRow[], pid: number | undefined): number {
  if (pid === undefined) return 0;
  return treeStats(rows, pid)?.rssBytes ?? 0;
}
