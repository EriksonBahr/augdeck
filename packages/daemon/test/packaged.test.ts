import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadMigrations } from '../src/db/index.js';

const pkg = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * The suite runs from `src`, where the migrations always resolve. A release ships only `dist`,
 * and a build without them boots with persistence disabled and says so only in a log line —
 * the operator loses every session on the next restart.
 */
describe('the built package', () => {
  const built = join(pkg, 'dist', 'db', 'migrations');

  it('carries the migrations next to the compiled code', () => {
    if (!existsSync(join(pkg, 'dist'))) return; // nothing built in this run
    expect(existsSync(built)).toBe(true);
    const shipped = readdirSync(built).filter((name) => name.endsWith('.sql')).sort();
    const source = loadMigrations().map((migration) => migration.name).sort();
    expect(shipped).toEqual(source);
  });
});
