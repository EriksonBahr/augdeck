import { PtyManager } from './manager.js';
import type { PtyLike } from '../seams.js';

export { claudeExecutable, withoutParentSession } from './manager.js';
export { PtyManager };
export type { PtyManagerEvents, PtyManagerOptions } from './manager.js';

/** Seam: `server.ts` only ever sees this factory, so F02 can replace `pty/**` wholesale. */
export function createPtyManager(): PtyLike {
  return new PtyManager();
}
