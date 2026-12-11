import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EXIT_SCHEMA_AHEAD,
  loadMigrations,
  migrate,
  openDatabase,
  refuseBoot,
  SchemaAheadError,
  version,
  type Db,
} from '../src/db/index.js';
import { log } from '../src/log.js';

const pkg = dirname(dirname(fileURLToPath(import.meta.url)));
const latest = loadMigrations().at(-1)?.version ?? 0;
const homes: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function makeHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'augdeck-ahead-'));
  homes.push(home);
  return home;
}

/** A state.db stamped by a build that ships `ahead` more migrations than this one. */
function futureDb(home: string, ahead = 3): string {
  const path = join(home, 'state.db');
  const db = new Database(path);
  db.pragma(`user_version = ${latest + ahead}`);
  db.close();
  return path;
}

function tables(db: Db): string[] {
  return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string;
  }>).map((row) => row.name);
}

class ExitCalled extends Error {
  constructor(readonly code: number | string | null | undefined) {
    super(`process.exit(${String(code)})`);
  }
}

describe('a state db migrated by a newer build', () => {
  it('is refused before a single migration runs', () => {
    const db = new Database(':memory:');
    db.pragma(`user_version = ${latest + 1}`);
    let caught: unknown;
    try {
      migrate(db);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(SchemaAheadError);
    expect(caught).toMatchObject({ dbVersion: latest + 1, knownVersion: latest });
    expect(tables(db)).toEqual([]);
    expect(version(db)).toBe(latest + 1);
    db.close();
  });

  it('measures "ahead" against the newest migration this build ships', () => {
    const shipped = loadMigrations().slice(0, 2);
    const db = new Database(':memory:');
    db.pragma('user_version = 2');
    expect(migrate(db, shipped)).toBe(2);
    db.pragma('user_version = 3');
    expect(() => migrate(db, shipped)).toThrow(
      'state db schema is at version 3, this build knows up to 2',
    );
    db.close();
  });

  it('still opens a db that is exactly current', () => {
    const home = makeHome();
    const path = join(home, 'state.db');
    openDatabase(path).close();
    const reopened = openDatabase(path);
    expect(version(reopened)).toBe(latest);
    reopened.close();
  });

  it('ends the process from openDatabase, so no caller can degrade around it', () => {
    const path = futureDb(makeHome());
    const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new ExitCalled(code);
    });
    const fatal = vi.spyOn(log, 'fatal').mockImplementation(() => undefined);

    expect(() => openDatabase(path)).toThrow(ExitCalled);
    expect(exit).toHaveBeenCalledWith(EXIT_SCHEMA_AHEAD);
    expect(fatal).toHaveBeenCalledWith(
      expect.objectContaining({ path, dbVersion: latest + 3, knownVersion: latest }),
      expect.stringContaining('refusing to start'),
    );

    const untouched = new Database(path, { readonly: true });
    expect(version(untouched)).toBe(latest + 3);
    expect(tables(untouched)).toEqual([]);
    untouched.close();
  });

  it('names both versions in the line it logs', () => {
    const fatal = vi.spyOn(log, 'fatal').mockImplementation(() => undefined);
    const codes: number[] = [];
    expect(() =>
      refuseBoot(new SchemaAheadError(9, 4), '/home/op/.augdeck/state.db', (code) => {
        codes.push(code);
        throw new ExitCalled(code);
      }),
    ).toThrow(ExitCalled);
    expect(codes).toEqual([EXIT_SCHEMA_AHEAD]);
    const [fields, message] = fatal.mock.calls[0] as unknown as [object, string];
    expect(fields).toEqual({ path: '/home/op/.augdeck/state.db', dbVersion: 9, knownVersion: 4 });
    expect(message).toContain('state db schema is at version 9, this build knows up to 4');
  });

  it('stops the real daemon with a non-zero exit before it listens', async () => {
    const home = makeHome();
    futureDb(home);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      AUGDECK_HOME: home,
      AUGDECK_PORT: String(40_000 + Math.floor(Math.random() * 20_000)),
      LOG_LEVEL: 'info',
    };
    delete env['NODE_OPTIONS'];
    const child = spawn(process.execPath, ['--import', 'tsx', join(pkg, 'src', 'index.ts')], {
      cwd: pkg,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));

    // A ceiling only for a regression that boots and never exits; nothing is measured against it.
    const hung = setTimeout(() => child.kill('SIGKILL'), 15_000);
    const code = await new Promise<number | null>((resolve) => child.on('exit', resolve));
    clearTimeout(hung);

    expect(code, output).toBe(EXIT_SCHEMA_AHEAD);
    expect(output).toContain('refusing to start');
    expect(output).toContain(`"dbVersion":${latest + 3}`);
    expect(output).toContain(`"knownVersion":${latest}`);
    expect(output).not.toContain('augdeckd listening');
  });
});
