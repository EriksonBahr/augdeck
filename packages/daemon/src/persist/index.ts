import { augdeckHome } from '@augdeck/shared';
import type { DaemonContext, Disposable } from '../seams.js';
import { Persistence, type PersistenceOptions } from './persistence.js';

export { rehydrate } from './boot.js';
export type { BootReport } from './boot.js';
export { archiveSession, readSnapshot, writeSnapshot } from './files.js';
export { readKeybindings } from './keybindings.js';
export { Persistence, SNAPSHOT_INTERVAL_MS, SNAPSHOT_MIN_BYTES } from './persistence.js';
export type { PersistenceOptions } from './persistence.js';

/**
 * Seam: `server.ts` calls this once, after `registerMcpRoutes` (persistence owns the `panels`
 * and `layouts` snapshot providers) and before the WS server accepts clients (the registry must
 * already be rehydrated). A database that cannot be opened disables persistence instead of
 * taking the daemon down with it.
 */
export function attachPersistence(
  ctx: DaemonContext,
  options: PersistenceOptions = {},
): Disposable {
  const home = options.home ?? augdeckHome();
  try {
    const persistence = new Persistence(ctx, home, options);
    persistence.start();
    return persistence;
  } catch (err) {
    ctx.log.error({ err, home }, 'persistence disabled: state will not survive a restart');
    return { close: () => undefined };
  }
}
