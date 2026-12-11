import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import type { Database as Db } from 'better-sqlite3';
import { log } from '../log.js';
import { GroupRepo } from './groups.js';
import { KvRepo } from './kv.js';
import { LayoutRepo } from './layouts.js';
import { migrate, refuseBoot, SchemaAheadError } from './migrate.js';
import { PanelRepo } from './panels.js';
import { SessionRepo } from './sessions.js';

export { GroupRepo } from './groups.js';
export { KvRepo } from './kv.js';
export { LayoutRepo } from './layouts.js';
export type { StoredLayout } from './layouts.js';
export {
  EXIT_SCHEMA_AHEAD,
  loadMigrations,
  migrate,
  refuseBoot,
  SchemaAheadError,
  version,
} from './migrate.js';
export { PanelRepo } from './panels.js';
export { ORPHAN_STATES, SessionRepo } from './sessions.js';
export type { Db };

export interface Repos {
  sessions: SessionRepo;
  groups: GroupRepo;
  panels: PanelRepo;
  layouts: LayoutRepo;
  kv: KvRepo;
}

/**
 * C5: WAL + `synchronous=NORMAL`, schema brought up to date before anyone can read. A db from a
 * newer build ends the process here, ahead of every caller that would degrade around the error.
 */
export function openDatabase(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  try {
    migrate(db);
  } catch (err) {
    db.close();
    if (err instanceof SchemaAheadError) refuseBoot(err, path);
    throw err;
  }
  return db;
}

export function createRepos(db: Db): Repos {
  return {
    sessions: new SessionRepo(db),
    groups: new GroupRepo(db),
    panels: new PanelRepo(db),
    layouts: new LayoutRepo(db),
    kv: new KvRepo(db),
  };
}

/** Folds the WAL back into the db file so a `kill -9` right after has nothing to replay. */
export function checkpoint(db: Db): void {
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch (err) {
    log.warn({ err }, 'wal checkpoint failed');
  }
}
