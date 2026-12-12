import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { augdeckHome, homePaths, type Session } from '@augdeck/shared';
import { log } from '../log.js';
import type { SessionRegistryLike } from '../seams.js';
import { defaultProjectsDir, isConversationId, transcriptExists } from './resolve.js';

/**
 * Every claude session id a tab was bound to, so a respawn whose binding resolves to nothing can
 * fall back to one that does (C2 1.4.0). Lives next to the tab's scrollback and leaves with it.
 */
export const BINDINGS_FILE = 'claude-sessions.json';
/** Most recent kept; a tab cleared all day stays a small file. */
export const BINDINGS_LIMIT = 20;

const entrySchema = z.object({ id: z.string().refine(isConversationId), at: z.number() });
const fileSchema = z.object({ bindings: z.array(z.unknown()) });

export type BindingEntry = z.infer<typeof entrySchema>;

export interface BindingOptions {
  home?: string;
  projectsDir?: string;
}

function bindingsPath(sid: string, home: string): string {
  return join(homePaths(home).sessionDir(sid), BINDINGS_FILE);
}

/** Oldest first. Anything unreadable is an empty history, never an error. */
export function bindingHistory(sid: string, options: BindingOptions = {}): BindingEntry[] {
  let raw: string;
  try {
    raw = readFileSync(bindingsPath(sid, options.home ?? augdeckHome()), 'utf8');
  } catch {
    return [];
  }
  let parsed: z.infer<typeof fileSchema>;
  try {
    parsed = fileSchema.parse(JSON.parse(raw));
  } catch {
    log.warn({ sid }, 'unreadable claude binding history; starting a new one');
    return [];
  }
  const entries: BindingEntry[] = [];
  for (const item of parsed.bindings) {
    const entry = entrySchema.safeParse(item);
    if (entry.success) entries.push(entry.data);
  }
  return entries;
}

/** `previous` goes in first when missing: a binding made before this file existed still counts. */
export function recordBinding(
  sid: string,
  previous: string | undefined,
  next: string,
  at: number,
  options: BindingOptions = {},
): void {
  if (!isConversationId(next)) return;
  const entries = bindingHistory(sid, options).filter((entry) => entry.id !== next);
  if (previous !== undefined && isConversationId(previous) && !entries.some((e) => e.id === previous)) {
    entries.push({ id: previous, at });
  }
  entries.push({ id: next, at });

  const path = bindingsPath(sid, options.home ?? augdeckHome());
  const tmp = `${path}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(tmp, JSON.stringify({ bindings: entries.slice(-BINDINGS_LIMIT) }), 'utf8');
    renameSync(tmp, path);
  } catch (err) {
    log.warn({ err, sid }, 'could not record claude binding history');
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* the tmp file is already gone or unreachable */
    }
  }
}

export interface ResumeChoice {
  /** Absent with `replaced` set: start a new conversation. */
  id: string | undefined;
  /** Set when `id` replaces a bound id that has no transcript. */
  replaced?: string;
}

/**
 * The conversation a respawn should `--resume`. The bound id unless it positively has no
 * transcript and an earlier binding of the same tab does, or, for a tab that never took a turn,
 * nothing at all (C4 3.0.1); any doubt keeps the bound id, and the transcript is only ever
 * checked for existence.
 */
export function resumeTarget(
  sid: string,
  bound: string | undefined,
  options: BindingOptions = {},
  tookATurn = true,
): ResumeChoice {
  if (bound === undefined) return { id: undefined };
  const earlier = bindingHistory(sid, options)
    .map((entry) => entry.id)
    .filter((id) => id !== bound)
    .reverse();
  if (earlier.length === 0 && tookATurn) return { id: bound };

  const projectsDir = options.projectsDir ?? defaultProjectsDir();
  if (transcriptExists(bound, projectsDir) !== false) return { id: bound };
  const found = earlier.find((id) => transcriptExists(id, projectsDir) === true);
  if (found !== undefined) return { id: found, replaced: bound };
  return tookATurn ? { id: bound } : { id: undefined, replaced: bound };
}

/** `lastActiveAt` moves only with work (C4 2.3.0); a daemon older than it cannot tell. */
function tookATurn(session: Session): boolean {
  return session.lastActiveAt === undefined || session.lastActiveAt > session.createdAt;
}

/** Both resume paths go through here, so a fallback always rebinds the tab before the spawn. */
export function claudeSessionToResume(
  registry: SessionRegistryLike,
  session: Session,
  options: BindingOptions = {},
): string | undefined {
  const choice = resumeTarget(session.sid, session.claudeSessionId, options, tookATurn(session));
  if (choice.replaced !== undefined && choice.id !== undefined) {
    registry.patch(session.sid, { claudeSessionId: choice.id });
    log.warn(
      { sid: session.sid, from: choice.replaced, to: choice.id },
      'bound claude session has no transcript; resuming an earlier one',
    );
  } else if (choice.replaced !== undefined) {
    log.warn(
      { sid: session.sid, claudeSessionId: choice.replaced },
      'claude session never took a turn and has no transcript; starting a new one',
    );
  }
  return choice.id;
}
