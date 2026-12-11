import type { Hono } from 'hono';
import type { DaemonContext, Disposable } from '../seams.js';

/** C1 1.13.0: only these two are ever served to a remote viewer. */
export const REMOTE_ROUTES = ['/ws', '/healthz'] as const;

export interface RemoteListener extends Disposable {
  /** Absent while no `auth.token` is configured: federation is opt-in and off by default. */
  readonly port: number | null;
}

/**
 * Seam owned by F25. The remote surface is a **separate listener**, not a rule about the peer
 * address: `tailscale serve` is a local reverse proxy, so a tailnet connection reaches the daemon
 * from 127.0.0.1 and any loopback-means-trusted check would wave it straight through -- including
 * to `/mcp`, which is tool execution.
 */
export function attachRemoteListener(_ctx: DaemonContext, _app: Hono): RemoteListener {
  return { port: null, close: () => undefined };
}
