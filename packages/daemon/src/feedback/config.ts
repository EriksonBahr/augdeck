import { readFileSync } from 'node:fs';
import type { Logger } from 'pino';
import { homePaths, PROJECT_REPO } from '@augdeck/shared';

const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

/** Where pending reports are offered; `null` keeps them in the outbox, offered to nobody. */
export type IssuesTarget = string | null;

/**
 * `feedback.issues` in `config.json`, re-read per call like every other preference. Absent →
 * the project's repository; `"owner/name"` → that one; `false` → never offered. Anything else
 * is treated as absent, with a warning.
 */
export function readIssuesTarget(home: string, log: Pick<Logger, 'warn'>): IssuesTarget {
  const path = homePaths(home).config;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return PROJECT_REPO;
  }
  const feedback = isRecord(parsed) ? parsed['feedback'] : undefined;
  if (!isRecord(feedback) || !('issues' in feedback)) return PROJECT_REPO;
  const issues = feedback['issues'];
  if (issues === false) return null;
  if (typeof issues === 'string' && REPO.test(issues)) return issues;
  log.warn({ path, issues }, 'config.json feedback.issues ignored: not "owner/name" or false');
  return PROJECT_REPO;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
