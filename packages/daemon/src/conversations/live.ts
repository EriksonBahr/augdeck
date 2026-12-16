import { homedir } from 'node:os';
import { z } from 'zod';
import { LIVE_SESSIONS_MAX, type ClientData, type LiveSession } from '@augdeck/shared';
import { log } from '../log.js';
import { runPiped } from '../platform/index.js';
import { claudeExecutable, withoutParentSession } from '../pty/index.js';
import type { DaemonContext } from '../seams.js';
import { defaultProjectsDir, isConversationId, isDirectory, resolveConversationCwd, transcriptExists } from './resolve.js';

const TIMEOUT_MS = 5_000;

/** One entry of `claude agents --json`. Background sessions are left out: a supervisor owns them. */
const entrySchema = z.object({
  pid: z.number().int().positive(),
  kind: z.literal('interactive'),
  sessionId: z.string().refine(isConversationId),
  cwd: z.string().min(1),
  startedAt: z.number().int().nonnegative(),
  name: z.string().trim().min(1).optional().catch(undefined),
  status: z.enum(['idle', 'busy', 'waiting']).catch('idle'),
});

export interface LiveOptions {
  projectsDir?: string;
}

/**
 * What can be imported out of a `claude agents --json` answer, newest first. A conversation
 * without a transcript never took a turn, and `--resume` would refuse it.
 */
export function importable(
  stdout: string,
  held: ReadonlySet<string>,
  options: LiveOptions = {},
): LiveSession[] {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];

  const projectsDir = options.projectsDir ?? defaultProjectsDir();
  const found = new Map<string, LiveSession>();
  for (const item of raw) {
    const entry = entrySchema.safeParse(item);
    if (!entry.success) continue;
    const { sessionId: id, cwd: processCwd, startedAt, name, status } = entry.data;
    if (held.has(id) || transcriptExists(id, projectsDir) === false) continue;
    // `--resume` is scoped to the directory the conversation began in, not where it is now.
    const cwd = resolveConversationCwd(id, { projectsDir }) ?? processCwd;
    if (!isDirectory(cwd)) continue;
    const previous = found.get(id);
    if (previous !== undefined && previous.startedAt >= startedAt) continue;
    found.set(id, { id, ...(name === undefined ? {} : { name }), cwd, startedAt, status });
  }
  return [...found.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, LIVE_SESSIONS_MAX);
}

/** Empty on any surprise: the empty window then shows what it shows without live sessions. */
async function askClaude(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const executable = claudeExecutable(env);
  if (executable === null) return '';
  const chunks: Buffer[] = [];
  const run = await runPiped(executable, ['agents', '--json'], {
    cwd: homedir(),
    env: withoutParentSession(env),
    timeoutMs: TIMEOUT_MS,
    onStdout: (chunk) => chunks.push(chunk),
  });
  if (run.code !== 0) {
    log.info({ code: run.code, missing: run.missing, timedOut: run.timedOut }, 'claude did not list its sessions');
    return '';
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** F47, C1 3.6.0 `session.live`: `claude` runs only when a viewer asks. */
export function attachLiveSessions(
  ctx: DaemonContext,
  ask: () => Promise<string> = askClaude,
  options: LiveOptions = {},
): void {
  ctx.bus.handle('session.live', async (raw, client) => {
    const { reqId } = raw as ClientData['session.live'];
    let items: LiveSession[] = [];
    try {
      const stdout = await ask();
      // Read after the wait: an import made meanwhile is already held.
      const held = new Set(ctx.registry.list().flatMap((s) => s.claudeSessionId ?? []));
      items = importable(stdout, held, options);
    } catch (err) {
      ctx.log.warn({ err }, 'could not list the open claude sessions');
    }
    ctx.bus.sendTo(client, 'session.live.ok', { reqId, items });
  });
}
