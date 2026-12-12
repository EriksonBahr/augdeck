import type { Session } from '@augdeck/shared';
import { reduce } from '../state/index.js';
import { killTree, readPsTable, type PsRow } from '../platform/index.js';
import type { DaemonContext, Disposable } from '../seams.js';
import { eligible, type ParkingPolicy } from './policy.js';
import { treeRssBytes } from './savings.js';

export const EVAL_INTERVAL_MS = 60_000;
/** How long a session gets to honour SIGTERM before SIGKILL. */
export const KILL_GRACE_MS = 5_000;

export interface ParkerDeps {
  policy(): ParkingPolicy;
  intervalMs?: number;
  killGraceMs?: number;
  now?(): number;
  psTable?(): Promise<PsRow[]>;
}

/**
 * The parking policy: which sessions have gone cold, and what happens to their process. The C4
 * transition lands before the kill, so the exit that follows is deliberate and never reads as
 * death — and `claudeSessionId` is untouched, because it is the only thing here that a resume
 * cannot rebuild.
 */
export class Parker implements Disposable {
  private readonly inFlight = new Map<string, Promise<boolean>>();
  private readonly waiters = new Map<string, () => void>();
  private readonly intervalMs: number;
  private readonly killGraceMs: number;
  private readonly now: () => number;
  private readonly psTable: () => Promise<PsRow[]>;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private closed = false;

  constructor(
    private readonly ctx: DaemonContext,
    private readonly deps: ParkerDeps,
  ) {
    this.intervalMs = deps.intervalMs ?? EVAL_INTERVAL_MS;
    this.killGraceMs = deps.killGraceMs ?? KILL_GRACE_MS;
    this.now = deps.now ?? Date.now;
    this.psTable = deps.psTable ?? readPsTable;
  }

  start(): void {
    if (this.closed || this.timer !== null) return;
    this.ctx.pty.onExit((sid) => this.waiters.get(sid)?.());
    const timer = setInterval(() => void this.tick(), this.intervalMs);
    timer.unref();
    this.timer = timer;
  }

  /** One evaluation pass; a test drives this instead of waiting out the interval. */
  async tick(): Promise<void> {
    if (this.closed || this.ticking) return;
    const policy = this.deps.policy();
    if (!policy.enabled) return;
    const at = this.now();
    const due = this.ctx.registry.list().filter((session) => eligible(session, policy, at));
    if (due.length === 0) return;

    this.ticking = true;
    try {
      const rows = await this.readTable();
      for (const session of due) {
        await this.parkSession(session.sid, (candidate) => eligible(candidate, policy, this.now()), rows);
      }
    } finally {
      this.ticking = false;
    }
  }

  /**
   * C1 `session.park`: the operator overrides the policy, so only the C4 reducer gets a veto.
   * Idempotent — an already parked session is a no-op, whoever parked it.
   */
  async park(sid: string): Promise<boolean> {
    return this.parkSession(sid, () => true);
  }

  /**
   * The same path for another policy (F33 archive): `stillWanted` is asked again after measuring,
   * because a prompt may have revived the session meanwhile.
   */
  async parkWhen(sid: string, stillWanted: (session: Session) => boolean): Promise<boolean> {
    return this.parkSession(sid, stillWanted);
  }

  /** The park of `sid` still in flight, if any; it settles once the process is gone. */
  pending(sid: string): Promise<boolean> | undefined {
    return this.inFlight.get(sid);
  }

  close(): void {
    this.closed = true;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    for (const wake of this.waiters.values()) wake();
    this.waiters.clear();
  }

  private parkSession(
    sid: string,
    stillWanted: (session: Session) => boolean,
    rows?: readonly PsRow[],
  ): Promise<boolean> {
    if (this.closed || this.inFlight.has(sid)) return Promise.resolve(false);
    const before = this.ctx.registry.get(sid);
    if (!before || !stillWanted(before)) return Promise.resolve(false);

    const parking = this.runPark(sid, stillWanted, rows).finally(() => this.inFlight.delete(sid));
    this.inFlight.set(sid, parking);
    return parking;
  }

  private async runPark(
    sid: string,
    stillWanted: (session: Session) => boolean,
    rows?: readonly PsRow[],
  ): Promise<boolean> {
    try {
      const rssBytes = await this.measure(sid, rows);
      // Measuring yields the loop: a prompt may have arrived and revived the session.
      const session = this.ctx.registry.get(sid);
      if (!session || !stillWanted(session)) return false;

      const at = this.now();
      const parked = reduce(session, { kind: 'action', action: 'park', at });
      if (parked === session) return false;
      this.ctx.registry.upsert(parked);

      await this.terminate(sid);
      this.ctx.log.info({ sid, rssBytes, claudeSessionId: parked.claudeSessionId }, 'session parked');
      return true;
    } catch (err) {
      this.ctx.log.error({ err, sid }, 'park failed');
      return false;
    }
  }

  /** Before the kill, and never fatal: RAM back matters more than the number reported. */
  private async measure(sid: string, rows?: readonly PsRow[]): Promise<number> {
    const pid = this.ctx.pty.pid(sid);
    if (pid === undefined) return 0;
    const table = rows ?? (await this.readTable());
    return treeRssBytes(table, pid);
  }

  private async readTable(): Promise<PsRow[]> {
    try {
      return await this.psTable();
    } catch (err) {
      this.ctx.log.warn({ err }, 'could not read the process table; parking without a figure');
      return [];
    }
  }

  /** `dispose` is what frees the headless mirror, and what lets F12 resume lazily on attach. */
  private async terminate(sid: string): Promise<void> {
    if (this.ctx.pty.has(sid)) {
      this.ctx.pty.kill(sid, 'SIGTERM');
      if (!(await this.awaitExit(sid))) {
        this.ctx.log.warn({ sid }, 'SIGTERM ignored; escalating to SIGKILL');
        this.ctx.pty.kill(sid, 'SIGKILL');
      }
      // A Windows signal is emulated and never descends: without this the grandchildren survive
      // the park and the RAM the whole feature exists to give back stays taken (F26).
      await this.killDescendants(sid);
    }
    this.ctx.pty.dispose(sid);
  }

  private async killDescendants(sid: string): Promise<void> {
    const pid = this.ctx.pty.pid(sid);
    if (pid === undefined) return;
    try {
      if (await killTree(pid)) this.ctx.log.debug({ sid, pid }, 'process tree killed');
    } catch (err) {
      this.ctx.log.warn({ err, sid }, 'could not kill the process tree');
    }
  }

  /** Closed means the daemon is going down and hangs every pty up itself: nothing to wait for. */
  private awaitExit(sid: string): Promise<boolean> {
    if (this.closed || !this.ctx.pty.has(sid)) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(sid);
        resolve(false);
      }, this.killGraceMs);
      timer.unref();
      this.waiters.set(sid, () => {
        clearTimeout(timer);
        this.waiters.delete(sid);
        resolve(true);
      });
    });
  }
}
