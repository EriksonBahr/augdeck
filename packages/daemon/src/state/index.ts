import { SessionStateManager } from './manager.js';
import { SessionRegistry } from './registry.js';
import type { HookIngest } from '../hooks/index.js';
import type { DaemonContext, PtyLike, SessionRegistryLike } from '../seams.js';

let current: SessionRegistry | null = null;

/** Seam: `server.ts` only ever sees this factory, so F03/F07 can replace `state/**`. */
export function createSessionRegistry(): SessionRegistryLike {
  current = new SessionRegistry();
  return current;
}

/** The instance handed to `server.ts`; the bus has no other reference to it. */
export function currentSessionRegistry(): SessionRegistryLike | null {
  return current;
}

export function bindRegistryPty(registry: SessionRegistryLike, pty: PtyLike): void {
  if (registry instanceof SessionRegistry) registry.bindPty(pty);
}

export { SessionRegistry } from './registry.js';
export { reduce } from './reducer.js';
export type { StateEvent } from './reducer.js';
export { ACTIVITY_THROTTLE_MS, SessionStateManager } from './manager.js';
export type { SessionChangeListener } from './manager.js';

/** Seam: `server.ts` hands the hook stream to the C4 state machine here. */
export function attachHookIngest(ctx: DaemonContext, ingest: HookIngest): void {
  new SessionStateManager(ctx).attach(ingest);
}
