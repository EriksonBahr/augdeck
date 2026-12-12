import { clientDataSchemas, augdeckHome } from '@augdeck/shared';
import type { DaemonContext, Disposable } from '../seams.js';
import { Archiver } from './archiver.js';
import { ParkingConfig } from './config.js';
import { Parker, type ParkerDeps } from './parker.js';

export {
  archivable,
  archiveClock,
  archivePolicySchema,
  DEFAULT_ARCHIVE_AFTER_DAYS,
  DEFAULT_ARCHIVE_POLICY,
  MS_PER_DAY,
  resolveArchivePolicy,
} from './archive-policy.js';
export type { ArchiveGuard, ArchivePolicy, ArchivePolicyInput } from './archive-policy.js';
export { Archiver } from './archiver.js';
export type { ArchiverDeps } from './archiver.js';

export { ParkingConfig, RELOAD_DEBOUNCE_MS } from './config.js';
export { EVAL_INTERVAL_MS, KILL_GRACE_MS, Parker } from './parker.js';
export type { ParkerDeps } from './parker.js';
export {
  DEFAULT_IDLE_MINUTES,
  DEFAULT_POLICY,
  MS_PER_MINUTE,
  eligible,
  parkingConfigSchema,
  parkingPolicySchema,
  resolvePolicy,
} from './policy.js';
export type { ParkingPolicy, ParkingPolicyInput } from './policy.js';
export { treeRssBytes } from './savings.js';

export interface ParkingOptions extends Partial<Omit<ParkerDeps, 'policy'>> {
  home?: string;
  debounceMs?: number;
}

export interface Parking extends Disposable {
  readonly parker: Parker;
  readonly archiver: Archiver;
  readonly config: ParkingConfig;
}

/**
 * Seam: `server.ts` starts the parking and archive policies here. It must come before
 * `attachHookIngest` — the C1 `session.park` is fanned out in registration order and F07 kills the
 * process the moment it transitions, which is too late to measure what the session was costing.
 * And after `server.ts` installs its `sessions` provider, which the archive replaces.
 */
export function attachParking(ctx: DaemonContext): Disposable {
  return startParking(ctx);
}

/** Same wiring, with the timings, paths and process lookups a test can replace. */
export function startParking(ctx: DaemonContext, options: ParkingOptions = {}): Parking {
  const config = new ParkingConfig(ctx.log, options.home ?? augdeckHome(), options.debounceMs);
  config.start();

  const parker = new Parker(ctx, {
    policy: () => config.current(),
    ...(options.intervalMs === undefined ? {} : { intervalMs: options.intervalMs }),
    ...(options.killGraceMs === undefined ? {} : { killGraceMs: options.killGraceMs }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.psTable === undefined ? {} : { psTable: options.psTable }),
  });
  parker.start();

  const archiver = new Archiver(ctx, {
    policy: () => config.archive(),
    quietMinutes: () => config.current().idleMinutes,
    parker,
    ...(options.intervalMs === undefined ? {} : { intervalMs: options.intervalMs }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  archiver.start();
  attachHistory(ctx, archiver);

  ctx.bus.handle('session.park', async (data) => {
    const parsed = clientDataSchemas['session.park'].safeParse(data);
    if (!parsed.success) {
      ctx.log.warn({ issues: parsed.error.issues }, 'discarding invalid session.park');
      return;
    }
    await parker.park(parsed.data.sid);
  });

  // F13: the C4 resume after this handler must find the parked process gone, or the parker's
  // SIGKILL lands on the new one and the C4 park still queued behind the parker parks it again.
  ctx.bus.handle('session.resume', async (data) => {
    const parsed = clientDataSchemas['session.resume'].safeParse(data);
    if (!parsed.success) return;
    const parking = parker.pending(parsed.data.sid);
    if (parking === undefined) return;
    await parking;
    // That park's remaining handlers run in the turn it settles in.
    await new Promise((resolve) => setImmediate(resolve));
  });

  // C1 1.11.0: the operator's veto over the policy, and the only way `keepHot` ever changes.
  ctx.bus.handle('session.keepHot', (data) => {
    const parsed = clientDataSchemas['session.keepHot'].safeParse(data);
    if (!parsed.success) {
      ctx.log.warn({ issues: parsed.error.issues }, 'discarding invalid session.keepHot');
      return;
    }
    const session = ctx.registry.get(parsed.data.sid);
    if (session === undefined) return;
    ctx.registry.upsert({
      ...session,
      flags: { ...session.flags, keepHot: parsed.data.keepHot },
    });
  });

  return {
    parker,
    archiver,
    config,
    close(): void {
      archiver.close();
      parker.close();
      config.close();
    },
  };
}

/** C1 2.5.0: the history is fetched on demand and never rides `hello`. */
function attachHistory(ctx: DaemonContext, archiver: Archiver): void {
  // Replaces the registry-wide provider `server.ts` installs before parking is attached.
  ctx.bus.snapshotProvider('sessions', () =>
    ctx.registry.list().filter((session) => session.archivedAt === undefined),
  );

  ctx.bus.handle('session.archive', async (data, client) => {
    const parsed = clientDataSchemas['session.archive'].safeParse(data);
    if (!parsed.success) {
      ctx.log.warn({ issues: parsed.error.issues }, 'discarding invalid session.archive');
      return;
    }
    const { sid } = parsed.data;
    if (await archiver.archive(sid)) return;
    const session = ctx.registry.get(sid);
    if (session?.archivedAt !== undefined) return;
    ctx.bus.sendTo(client, 'error', {
      code: session === undefined ? 'unknown_session' : 'archive_refused',
      msg: session === undefined ? `unknown session ${sid}` : `session ${sid} could not be parked`,
    });
  });

  ctx.bus.handle('session.restore', (data, client) => {
    const parsed = clientDataSchemas['session.restore'].safeParse(data);
    if (!parsed.success) {
      ctx.log.warn({ issues: parsed.error.issues }, 'discarding invalid session.restore');
      return;
    }
    const { sid } = parsed.data;
    if (archiver.restore(sid) !== undefined || ctx.registry.get(sid) !== undefined) return;
    ctx.bus.sendTo(client, 'error', { code: 'unknown_session', msg: `unknown session ${sid}` });
  });

  ctx.bus.handle('session.history', (_data, client) => {
    ctx.bus.sendTo(client, 'session.history.ok', { sessions: archiver.history() });
  });
}
