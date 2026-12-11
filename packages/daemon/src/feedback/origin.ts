import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { arch as osArch, hostname, platform, release } from 'node:os';
import { basename } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Mirrors `docs/contracts/*.md`; a unit test fails when a contract is bumped without this. */
export const CONTRACT_VERSIONS = {
  C1: '3.0.0',
  C2: '2.0.0',
  C3: '4.0.0',
  C4: '3.0.0',
  C5: '3.0.0',
  C6: '3.0.0',
} as const;

export const UNKNOWN = 'unknown';
const CLAUDE_VERSION_TIMEOUT_MS = 2_000;

export interface FeedbackOrigin {
  host: string;
  os: string;
  arch: string;
  augdeckVersion: string;
  claudeVersion: string;
  contracts: Record<string, string>;
  repoBasename: string;
  cwdHash: string;
  sid: string;
  claudeSessionId?: string;
  ts: number;
}

export interface OriginInput {
  sid: string;
  cwd: string;
  claudeSessionId?: string;
  augdeckVersion: string;
  claudeVersion: string;
  ts: number;
  host?: string;
}

export function cwdHash(cwd: string): string {
  if (cwd.length === 0) return UNKNOWN;
  return createHash('sha256').update(cwd).digest('hex');
}

/** The last segment only — a report never carries a path the machine could be found by. */
export function repoBasename(cwd: string): string {
  const name = basename(cwd.replace(/[\\/]+$/, ''));
  if (name.length === 0 || name === '.' || name === '..') return UNKNOWN;
  return name.slice(0, 64);
}

export function buildOrigin(input: OriginInput): FeedbackOrigin {
  return {
    host: input.host ?? hostname(),
    os: `${platform()} ${release()}`,
    arch: osArch(),
    augdeckVersion: input.augdeckVersion,
    claudeVersion: input.claudeVersion,
    contracts: { ...CONTRACT_VERSIONS },
    repoBasename: repoBasename(input.cwd),
    cwdHash: cwdHash(input.cwd),
    sid: input.sid,
    ...(input.claudeSessionId === undefined ? {} : { claudeSessionId: input.claudeSessionId }),
    ts: input.ts,
  };
}

/** Best effort and short-lived: an absent or hung `claude` reports `unknown`, never blocks. */
export async function probeClaudeVersion(): Promise<string> {
  try {
    const { stdout } = await run('claude', ['--version'], {
      timeout: CLAUDE_VERSION_TIMEOUT_MS,
      windowsHide: true,
      encoding: 'utf8',
    });
    const line = stdout.split('\n')[0]?.trim() ?? '';
    return line.length === 0 ? UNKNOWN : line.slice(0, 60);
  } catch {
    return UNKNOWN;
  }
}
