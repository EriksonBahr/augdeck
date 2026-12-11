import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Where a conversation lives, so importing one does not make the operator retype a path the
 * conversation already knows — and cannot get wrong.
 *
 * Best-effort by construction (decision 10: the transcript is never a hard dependency). It reads
 * one well-known field from the head of the file and gives up on anything unexpected; the caller
 * then asks the operator, exactly as before. The directory slug is NOT decoded: a repo named
 * `ai-augmente-dev-workspace` is indistinguishable from nested directories once slugged.
 */
const HEAD_BYTES = 64 * 1024;

export interface ResolveOptions {
  /** Defaults to `$CLAUDE_CONFIG_DIR/projects` or `~/.claude/projects`. */
  projectsDir?: string;
}

export function defaultProjectsDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env['CLAUDE_CONFIG_DIR'];
  // Windows sets USERPROFILE, not HOME; without it every lookup resolves to a relative path.
  const home = configured ?? join(env['HOME'] ?? env['USERPROFILE'] ?? '.', '.claude');
  return join(home, 'projects');
}

const CONVERSATION_ID = /^[A-Za-z0-9._-]{1,64}$/;

export function isConversationId(id: string): boolean {
  return CONVERSATION_ID.test(id);
}

/** `undefined` when the tree cannot be read; `null` only after every project was looked at. */
function findTranscript(id: string, projectsDir: string): string | null | undefined {
  if (!existsSync(projectsDir)) return undefined;
  let entries: string[];
  try {
    entries = readdirSync(projectsDir);
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    const candidate = join(projectsDir, entry, `${id}.jsonl`);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** `null` means "cannot tell", which callers must treat as "leave it alone". */
export function transcriptExists(id: string, projectsDir = defaultProjectsDir()): boolean | null {
  if (!isConversationId(id)) return null;
  const found = findTranscript(id, projectsDir);
  return found === undefined ? null : found !== null;
}

function readHead(path: string): string {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    const read = readSync(fd, buffer, 0, HEAD_BYTES, 0);
    return buffer.subarray(0, read).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/** The directory a transcript recorded, before any existence check. */
export function recordedCwd(transcript: string): string | null {
  let head: string;
  try {
    head = readHead(transcript);
  } catch {
    return null;
  }

  for (const line of head.split('\n')) {
    if (!line.includes('"cwd"')) continue;
    let cwd: unknown;
    try {
      cwd = (JSON.parse(line) as { cwd?: unknown }).cwd;
    } catch {
      continue; // a truncated last line is expected; keep looking
    }
    if (typeof cwd === 'string' && cwd.length > 0) return cwd;
  }
  return null;
}

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function resolveConversationCwd(id: string, options: ResolveOptions = {}): string | null {
  if (!isConversationId(id)) return null;
  const transcript = findTranscript(id, options.projectsDir ?? defaultProjectsDir());
  if (transcript === null || transcript === undefined) return null;

  const cwd = recordedCwd(transcript);
  // A conversation that names a directory that is gone is the same as not knowing it.
  return cwd !== null && isDirectory(cwd) ? cwd : null;
}
