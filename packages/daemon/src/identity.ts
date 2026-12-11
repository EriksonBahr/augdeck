import { hostname } from 'node:os';
import { nanoid } from 'nanoid';
import { augdeckHome, homePaths } from '@augdeck/shared';
import { createRepos, openDatabase } from './db/index.js';
import { log } from './log.js';
import type { DaemonIdentity } from './bus/index.js';

/** C5 `kv` key holding the identity a federated viewer keys everything by (C1 1.13.0). */
export const DAEMON_ID_KEY = 'daemon.id';

/**
 * Resolved before the bus exists, so it opens its own connection: `hello` must carry the id from
 * the very first client, and a fresh id on every restart would make a remote viewer treat the
 * same machine as a new one and lose its bindings.
 */
export function resolveIdentity(home: string = augdeckHome()): DaemonIdentity {
  const hostName = hostname() || 'unknown';
  try {
    const db = openDatabase(homePaths(home).db);
    try {
      const { kv } = createRepos(db);
      const stored = kv.get(DAEMON_ID_KEY);
      if (stored !== undefined && stored.length > 0) return { daemonId: stored, hostName };
      const daemonId = nanoid();
      kv.set(DAEMON_ID_KEY, daemonId);
      return { daemonId, hostName };
    } finally {
      db.close();
    }
  } catch (err) {
    // A daemon that cannot read its own db still has to serve; it just cannot be federated.
    log.error({ err }, 'could not resolve a stable daemon id');
    return { daemonId: `ephemeral-${nanoid()}`, hostName };
  }
}
