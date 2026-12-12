import { GIT_DIFF_PANEL_ID, type ClientData, type Panel } from '@augdeck/shared';
import { readGitDiff } from '../git/index.js';
import type { DaemonContext } from '../seams.js';

/**
 * F37, C1 3.1.0 `git.diff`: git runs only when a viewer asks. The answer is the session's
 * `augdeck-diff` panel, published like any panel so the MCP mirror and persistence store it.
 */
export function attachGitDiff(ctx: DaemonContext): void {
  // Per session, one request at a time: answers land in the order they were asked.
  const queues = new Map<string, Promise<void>>();

  ctx.bus.handle('git.diff', (raw, client) => {
    const { sid, scope, reqId, full } = raw as ClientData['git.diff'];
    const fail = (code: string, msg: string): void => ctx.bus.sendTo(client, 'error', { code, msg, reqId });
    const session = ctx.registry.get(sid);
    if (session === undefined) {
      fail('unknown_session', `no session ${sid}`);
      return;
    }
    const run = async (): Promise<void> => {
      const started = Date.now();
      const result = await readGitDiff({ cwd: session.cwd, scope, ...(full === undefined ? {} : { full }) });
      if (!result.ok) {
        ctx.log.info({ sid, scope, code: result.code, ms: Date.now() - started }, 'git diff refused');
        fail(result.code, result.msg);
        return;
      }
      if (ctx.registry.get(sid) === undefined) {
        fail('unknown_session', `no session ${sid}`);
        return;
      }
      const panel: Panel = {
        panelId: GIT_DIFF_PANEL_ID,
        sid,
        title: 'Diff',
        kind: 'diff',
        content: result.content,
        placement: 'context',
        pin: false,
        updatedAt: Date.now(),
      };
      ctx.bus.publish('panel.upsert', { panel });
      ctx.bus.sendTo(client, 'git.diff.ok', { reqId, panelId: GIT_DIFF_PANEL_ID });
      ctx.log.info({ sid, scope, files: result.content.files.length, ms: Date.now() - started }, 'git diff');
    };
    const queued = (queues.get(sid) ?? Promise.resolve()).then(run).catch((err: unknown) => {
      ctx.log.error({ err, sid }, 'git diff failed');
      fail('git_failed', 'the daemon could not read the diff');
    });
    queues.set(sid, queued);
    void queued.finally(() => {
      if (queues.get(sid) === queued) queues.delete(sid);
    });
  });
}
