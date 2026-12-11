import { z } from 'zod';
import type { Session } from '@augdeck/shared';

export const DEFAULT_IDLE_MINUTES = 120;

export const MS_PER_MINUTE = 60_000;

export const parkingPolicySchema = z.object({
  enabled: z.boolean().optional(),
  idleMinutes: z.number().nonnegative().finite().optional(),
});
export type ParkingPolicyInput = z.infer<typeof parkingPolicySchema>;

/** `${AUGDECK_HOME}/config.json`; unrelated keys belong to other features. */
export const parkingConfigSchema = z
  .object({ parking: parkingPolicySchema.optional() })
  .passthrough();

export interface ParkingPolicy {
  enabled: boolean;
  idleMinutes: number;
}

export const DEFAULT_POLICY: ParkingPolicy = {
  enabled: true,
  idleMinutes: DEFAULT_IDLE_MINUTES,
};

export function resolvePolicy(input: ParkingPolicyInput | undefined): ParkingPolicy {
  return {
    enabled: input?.enabled ?? DEFAULT_POLICY.enabled,
    idleMinutes: input?.idleMinutes ?? DEFAULT_POLICY.idleMinutes,
  };
}

/**
 * C4 parking eligibility, verbatim. `enabled` is not part of it: the switch decides whether the
 * loop runs at all, this decides which sessions it may touch.
 */
export function eligible(session: Session, policy: ParkingPolicy, now: number): boolean {
  return (
    session.state === 'idle' &&
    !session.flags.keepHot &&
    session.flags.bgTasks === 0 &&
    session.needsYou.length === 0 &&
    now - session.lastEventAt >= policy.idleMinutes * MS_PER_MINUTE
  );
}
