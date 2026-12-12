import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const E2E_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = resolve(E2E_DIR, '..');
export const DAEMON_ENTRY = join(REPO_ROOT, 'packages', 'daemon', 'dist', 'index.js');
export const UI_INDEX = join(REPO_ROOT, 'packages', 'ui', 'dist', 'index.html');

/** The port and the homes of the AugDeck the developer is using. Never ours. */
export const FORBIDDEN_PORT = 7777;
export const MIN_PORT = 20_000;

export const TEMP_ROOT = realpathSync(tmpdir());
export const E2E_ROOT = join(TEMP_ROOT, 'augdeck-e2e');
/**
 * Stable on purpose: Claude Code asks once per folder whether to trust it and remembers the
 * answer, so a fresh path per run would ask every time and grow its list without bound.
 */
export const WORKSPACES_ROOT = join(E2E_ROOT, 'workspaces');

export const MODEL = process.env['E2E_MODEL'] ?? 'sonnet';
export const JUDGE_MODEL = process.env['E2E_JUDGE_MODEL'] ?? 'sonnet';
export const MIN_CLAUDE = [2, 1, 0] as const;

export function runRoot(): string {
  const root = process.env['E2E_RUN_ROOT'];
  if (root === undefined || root.length === 0) throw new Error('E2E_RUN_ROOT is unset: global setup did not run');
  return root;
}

export function insideTemp(path: string): boolean {
  const real = existsSync(path) ? realpathSync(path) : resolve(path);
  return real.startsWith(TEMP_ROOT + sep);
}

export function assertHome(path: string): void {
  if (!insideTemp(path)) throw new Error(`refusing an AugDeck home outside the temp dir: ${path}`);
}

export function assertPort(port: number): void {
  if (port === FORBIDDEN_PORT || port < MIN_PORT || port > 65_535) {
    throw new Error(`refusing to use port ${port}: e2e daemons run on a free port >= ${MIN_PORT}, never ${FORBIDDEN_PORT}`);
  }
}

export function ensureDir(path: string): string {
  mkdirSync(path, { recursive: true });
  return path;
}

function onPath(name: string): string | null {
  for (const dir of (process.env['PATH'] ?? '').split(delimiter)) {
    if (dir.length === 0) continue;
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function versionOf(binary: string): number[] | null {
  try {
    const out = execFileSync(binary, ['--version'], { encoding: 'utf8', timeout: 20_000 });
    const match = /(\d+)\.(\d+)\.(\d+)/.exec(out);
    return match === null ? null : match.slice(1, 4).map(Number);
  } catch {
    return null;
  }
}

function atLeast(version: readonly number[], min: readonly number[]): boolean {
  for (let i = 0; i < min.length; i += 1) {
    const a = version[i] ?? 0;
    const b = min[i] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}

let resolvedClaude: { path: string; version: string } | null = null;

/** `E2E_CLAUDE`, else the first `claude` on PATH; a stale one fails here instead of mid-scenario. */
export function claudeBinary(): { path: string; version: string } {
  if (resolvedClaude !== null) return resolvedClaude;
  const path = process.env['E2E_CLAUDE'] ?? onPath('claude');
  if (path === null) throw new Error('no `claude` on PATH: install Claude Code and log in, or set E2E_CLAUDE');
  // The daemon passes the plugin and the permission flag only to a command whose file is named claude.
  if (basename(path).replace(/\.[^.]+$/, '') !== 'claude') {
    throw new Error(`E2E_CLAUDE must name a file called claude (a link is fine), not ${basename(path)}`);
  }
  const version = versionOf(path);
  if (version === null) throw new Error(`could not read the version of ${path}`);
  if (!atLeast(version, MIN_CLAUDE)) {
    throw new Error(
      `${path} is Claude Code ${version.join('.')}, older than ${MIN_CLAUDE.join('.')}: ` +
        'put a newer `claude` first on PATH or set E2E_CLAUDE',
    );
  }
  resolvedClaude = { path, version: version.join('.') };
  return resolvedClaude;
}

/**
 * The same Claude Code, minus the operator's user-scope settings: a user hook that answers every
 * tool call decides before Claude Code would ask. Named `claude` for the daemon's sake.
 */
export function claudeWithoutUserSettings(): string {
  const real = claudeBinary().path;
  const wrapper = join(ensureDir(join(runRoot(), 'bin')), 'claude');
  if (!existsSync(wrapper)) {
    const quoted = `'${real.replaceAll("'", `'\\''`)}'`;
    writeFileSync(wrapper, `#!/bin/sh\nexec ${quoted} --setting-sources project,local "$@"\n`, { mode: 0o755 });
  }
  return wrapper;
}
