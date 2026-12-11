import { lastActiveAt, type Session, type SessionState } from '@augdeck/shared';
import type { DaemonContext, Disposable } from '../seams.js';
import { archivable, type ArchiveGuard, type ArchivePolicy } from './archive-policy.js';
import { EVAL_INTERVAL_MS, type Parker } from './parker.js';

export interface ArchiverDeps {
  policy(): ArchivePolicy;
  /** The parking window in minutes; see `ArchiveGuard.quietMinutes`. */
  quietMinutes(): number;
  parker: Parker;
  intervalMs?: number;
  now?(): number;
}

/**
 * F33: sessions nobody has worked in for `afterDays` leave every visible list. Archiving is a park
 * plus a stamp -- the row, the conversation id, the scrollback snapshot and the group all stay, so
 * a restore is the same lazy resume a parked tab already gets.
 */
export class Archiver implements Disposable {
  private readonly inFlight = new Set<string>();
  private readonly intervalMs: number;
  private readonly now: () => number;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private closed = false;

  constructor(
    private readonly ctx: DaemonContext,
    private readonly deps: ArchiverDeps,
  ) {
    this.intervalMs = deps.intervalMs ?? EVAL_INTERVAL_MS;
    this.now = deps.now ?? Date.now;
  }

  start(): void {
    if (this.closed || this.timer !== null) return;
    const timer = setInterval(() => void this.tick(), this.intervalMs);
    timer.unref();
    this.timer = timer;
  }

  /** One evaluation pass; a test drives this instead of waiting out the interval. */
  async tick(): Promise<string[]> {
    if (this.closed || this.ticking) return [];
    const policy = this.deps.policy();
    if (!policy.enabled) return [];
    const guard = (): ArchiveGuard => ({
      afterDays: policy.afterDays,
      quietMinutes: this.deps.quietMinutes(),
      focusedSid: this.ctx.registry.focused(),
    });
    const at = this.now();
    const due = this.ctx.registry.list().filter((session) => archivable(session, guard(), at));
    if (due.length === 0) return [];

    this.ticking = true;
    try {
      const archived: string[] = [];
      for (const session of due) {
        const wanted = (candidate: Session): boolean => archivable(candidate, guard(), this.now());
        if (await this.archive(session.sid, wanted)) archived.push(session.sid);
      }
      return archived;
    } finally {
      this.ticking = false;
    }
  }

  /**
   * C1 `session.archive` asks with no condition: the operator overrides the policy, and only the
   * C4 reducer may refuse the park. `wanted` is checked before the park and again after measuring;
   * the park itself moves `lastEventAt`, so it is not asked a third time.
   */
  async archive(sid: string, wanted: (session: Session) => boolean = () => true): Promise<boolean> {
    if (this.closed || this.inFlight.has(sid)) return false;
    const before = this.ctx.registry.get(sid);
    if (!before || before.archivedAt !== undefined || !wanted(before)) return false;

    this.inFlight.add(sid);
    try {
      if (isLive(before.state)) await this.deps.parker.parkWhen(sid, wanted);
      const session = this.ctx.registry.get(sid);
      // Anything that revived it during the park (a resume, an attach) wins over the archive.
      if (!session || session.archivedAt !== undefined || isLive(session.state)) return false;

      this.ctx.registry.patch(sid, { archivedAt: this.now() });
      // A dead session still holds its headless mirror; persistence snapshotted it on the upsert.
      this.ctx.pty.dispose(sid);
      this.ctx.log.info(
        { sid, lastActiveAt: lastActiveAt(session), claudeSessionId: session.claudeSessionId },
        'session archived',
      );
      return true;
    } catch (err) {
      this.ctx.log.error({ err, sid }, 'archive failed');
      return false;
    } finally {
      this.inFlight.delete(sid);
    }
  }

  /**
   * Back as a sleeping tab: focus resumes it lazily, like any parked one. `restoredAt` gives it a
   * fresh `afterDays` without pretending the conversation was touched.
   */
  restore(sid: string): Session | undefined {
    const session = this.ctx.registry.get(sid);
    if (!session || session.archivedAt === undefined) return undefined;
    const restored = this.ctx.registry.patch(sid, {
      archivedAt: undefined,
      restoredAt: this.now(),
    });
    this.ctx.log.info({ sid }, 'session restored');
    return restored;
  }

  /** Most recent activity first. */
  history(): Session[] {
    return this.ctx.registry
      .list()
      .filter((session) => session.archivedAt !== undefined)
      .sort((a, b) => lastActiveAt(b) - lastActiveAt(a) || a.createdAt - b.createdAt);
  }

  close(): void {
    this.closed = true;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}

function isLive(state: SessionState): boolean {
  return state !== 'parked' && state !== 'dead';
}
