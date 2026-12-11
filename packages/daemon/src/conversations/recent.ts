import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CWD_RECENT_LIMIT } from '@augdeck/shared';
import { defaultProjectsDir, isDirectory, recordedCwd } from './resolve.js';

/**
 * Directories the operator has worked in, ranked by use, from the transcripts Claude Code
 * leaves behind. Best-effort like the rest of this module: an unreadable tree yields an empty
 * list and the operator types the path, exactly as before.
 */
export interface RecentCwd {
  cwd: string;
  uses: number;
  lastUsedAt: number;
}

export interface RecentOptions {
  projectsDir?: string;
  limit?: number;
  now?: number;
}

/** Transcripts read per project directory before giving up on decoding its cwd. */
const HEADS_PER_DIR = 3;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/**
 * Frecency, z-style. Neither signal alone ranks what the operator wants: pure recency floats
 * yesterday's scratch directory above the project, pure count floats a project last touched
 * weeks ago above today's.
 */
function score(entry: RecentCwd, now: number): number {
  const age = now - entry.lastUsedAt;
  if (age < HOUR) return entry.uses * 4;
  if (age < DAY) return entry.uses * 2;
  if (age < WEEK) return entry.uses / 2;
  return entry.uses / 4;
}

interface Transcript {
  path: string;
  mtimeMs: number;
}

function transcripts(dir: string): Transcript[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const found: Transcript[] = [];
  for (const entry of entries) {
    if (!entry.endsWith('.jsonl')) continue;
    const path = join(dir, entry);
    try {
      found.push({ path, mtimeMs: statSync(path).mtimeMs });
    } catch {
      continue;
    }
  }
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/** The slug is lossy, so the path can only come from inside a transcript. */
function decodeCwd(found: Transcript[]): string | null {
  for (const transcript of found.slice(0, HEADS_PER_DIR)) {
    const cwd = recordedCwd(transcript.path);
    if (cwd !== null) return cwd;
  }
  return null;
}

export function listRecentCwds(options: RecentOptions = {}): RecentCwd[] {
  const projectsDir = options.projectsDir ?? defaultProjectsDir();
  const now = options.now ?? Date.now();
  const limit = options.limit ?? CWD_RECENT_LIMIT;

  let slugs: string[];
  try {
    slugs = readdirSync(projectsDir);
  } catch {
    return [];
  }

  const byCwd = new Map<string, RecentCwd>();
  for (const slug of slugs) {
    const found = transcripts(join(projectsDir, slug));
    if (found.length === 0) continue;
    const cwd = decodeCwd(found);
    // Deleted worktrees and scratch directories outnumber live ones; offering them is noise.
    if (cwd === null || !isDirectory(cwd)) continue;

    const lastUsedAt = Math.round(found[0]?.mtimeMs ?? 0);
    const previous = byCwd.get(cwd);
    // Renaming a directory back and forth leaves two slugs pointing at one cwd.
    if (previous === undefined) byCwd.set(cwd, { cwd, uses: found.length, lastUsedAt });
    else {
      previous.uses += found.length;
      previous.lastUsedAt = Math.max(previous.lastUsedAt, lastUsedAt);
    }
  }

  return [...byCwd.values()]
    .sort((a, b) => score(b, now) - score(a, now) || b.lastUsedAt - a.lastUsedAt)
    .slice(0, limit);
}
