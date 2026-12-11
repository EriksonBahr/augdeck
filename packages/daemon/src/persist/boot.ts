import type { Session } from '@augdeck/shared';
import type { Repos } from '../db/index.js';
import type { SessionRegistryLike } from '../seams.js';

export interface RehydrateInput {
  repos: Repos;
  registry: SessionRegistryLike;
  now: number;
}

export interface BootReport {
  sessions: Session[];
  /** Sessions whose process could not have survived the daemon (C5 boot rule 4). */
  orphaned: number;
}

/** C5 boot rule 4, run before the WS server accepts anyone. */
export function rehydrate({ repos, registry, now }: RehydrateInput): BootReport {
  const orphaned = repos.sessions.markOrphansDead(now);
  const sessions = repos.sessions.list();
  for (const session of sessions) registry.upsert(session);
  return { sessions, orphaned };
}
