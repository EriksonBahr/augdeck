import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Database as Db } from 'better-sqlite3';
import { log } from '../log.js';

/** `NNN_name.sql`; NNN is the `user_version` the file brings the schema to (C5). */
const MIGRATION_FILE = /^(\d{3})_[a-z0-9-]+\.sql$/;

/** EX_CONFIG: a supervisor log tells a refused boot apart from a crash. */
export const EXIT_SCHEMA_AHEAD = 78;

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/** The db was migrated by a newer build; this one does not know that schema. */
export class SchemaAheadError extends Error {
  constructor(
    readonly dbVersion: number,
    readonly knownVersion: number,
  ) {
    super(`state db schema is at version ${dbVersion}, this build knows up to ${knownVersion}`);
    this.name = 'SchemaAheadError';
  }
}

/**
 * Applies every migration above the current `user_version`, one transaction each. A db already
 * past the newest migration shipped here throws before anything is written.
 */
export function migrate(db: Db, migrations: readonly Migration[] = loadMigrations()): number {
  const current = version(db);
  const known = migrations.at(-1)?.version ?? 0;
  if (current > known) throw new SchemaAheadError(current, known);
  let applied = current;
  for (const migration of migrations) {
    if (migration.version <= current) continue;
    if (migration.version !== applied + 1) {
      throw new Error(`migration gap: ${applied} -> ${migration.version} (${migration.name})`);
    }
    db.transaction(() => {
      db.exec(migration.sql);
      db.pragma(`user_version = ${migration.version}`);
    })();
    applied = migration.version;
    log.info({ version: migration.version, name: migration.name }, 'schema migrated');
  }
  return applied;
}

/**
 * Ends the process. Every opener of the state db degrades on error to keep serving, which here
 * would mean an old build writing rows into a schema it does not know.
 */
export function refuseBoot(
  err: SchemaAheadError,
  path: string,
  exit: (code: number) => never = process.exit,
): never {
  log.fatal(
    { path, dbVersion: err.dbVersion, knownVersion: err.knownVersion },
    `refusing to start: ${err.message}. A newer augdeck migrated this db: run that version, or restore a copy of the db taken before it`,
  );
  return exit(EXIT_SCHEMA_AHEAD);
}

export function version(db: Db): number {
  const rows = db.pragma('user_version') as Array<{ user_version: number }>;
  return rows[0]?.user_version ?? 0;
}

export function loadMigrations(): Migration[] {
  const dir = migrationsDir();
  return readdirSync(dir)
    .map((file) => ({ file, match: MIGRATION_FILE.exec(file) }))
    .filter((entry): entry is { file: string; match: RegExpExecArray } => entry.match !== null)
    .map(({ file, match }) => ({
      version: Number.parseInt(match[1] as string, 10),
      name: file,
      sql: readFileSync(join(dir, file), 'utf8'),
    }))
    .sort((a, b) => a.version - b.version);
}

/**
 * `.sql` files are the schema source (C5) and `tsc` does not copy them, so a build output falls
 * back to the sources next to it.
 */
function migrationsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, 'migrations'), resolve(here, '../../src/db/migrations')];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error(`migrations not found in ${candidates.join(', ')}`);
  return found;
}
