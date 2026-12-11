import { z } from 'zod';
import { lastActiveAt, type Session } from '@augdeck/shared';
import { MS_PER_MINUTE } from './policy.js';

export const DEFAULT_ARCHIVE_AFTER_DAYS = 7;

export const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;

/** Fractional days are legal: a live check runs with a threshold of seconds. */
export const archivePolicySchema = z.object({
  enabled: z.boolean().optional(),
  afterDays: z.number().nonnegative().finite().optional(),
});
export type ArchivePolicyInput = z.infer<typeof archivePolicySchema>;

/** `${AUGDECK_HOME}/config.json`; read apart from `parking`, so one bad block never resets the other. */
export const archiveConfigSchema = z
  .object({ archive: archivePolicySchema.optional() })
  .passthrough();

export interface ArchivePolicy {
  enabled: boolean;
  afterDays: number;
}

export const DEFAULT_ARCHIVE_POLICY: ArchivePolicy = {
  enabled: true,
  afterDays: DEFAULT_ARCHIVE_AFTER_DAYS,
};

export function resolveArchivePolicy(input: ArchivePolicyInput | undefined): ArchivePolicy {
  return {
    enabled: input?.enabled ?? DEFAULT_ARCHIVE_POLICY.enabled,
    afterDays: input?.afterDays ?? DEFAULT_ARCHIVE_POLICY.afterDays,
  };
}

/** Where the archive clock starts: the last real activity, or the last return from the history. */
export function archiveClock(session: Session): number {
  return Math.max(lastActiveAt(session), session.restoredAt ?? 0);
}

export interface ArchiveGuard {
  afterDays: number;
  /**
   * The parking window. Any event at all inside it (a lazy resume, a park, a restore) holds the
   * session back, so a tab the operator just opened is never pulled out from under them.
   */
  quietMinutes: number;
  /** Whatever a viewer is looking at stays. */
  focusedSid: string | null;
}

/**
 * C4 2.3.0 archive eligibility. Never `working`/`needs_you`, never with a pending source,
 * background work or `keepHot` -- the same vetoes parking has -- and only after `afterDays`
 * without real activity.
 */
export function archivable(session: Session, guard: ArchiveGuard, now: number): boolean {
  return (
    session.archivedAt === undefined &&
    session.sid !== guard.focusedSid &&
    session.state !== 'working' &&
    session.state !== 'needs_you' &&
    session.needsYou.length === 0 &&
    session.flags.bgTasks === 0 &&
    !session.flags.keepHot &&
    now - archiveClock(session) >= guard.afterDays * MS_PER_DAY &&
    now - session.lastEventAt >= guard.quietMinutes * MS_PER_MINUTE
  );
}
