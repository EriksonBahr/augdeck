import type { Hono } from 'hono';
import type { DaemonContext } from './seams.js';

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

export interface LoopbackHeaders {
  origin?: string | undefined;
  host?: string | undefined;
}

function isLoopbackHttpUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === 'http:' &&
    url.username === '' &&
    url.password === '' &&
    url.pathname === '/' &&
    url.search === '' &&
    url.hash === '' &&
    LOOPBACK_HOSTNAMES.has(url.hostname)
  );
}

/** C1 2.6.0. An absent `Origin` is a non-browser client, which the contract lets through. */
export function isLoopbackRequest({ origin, host }: LoopbackHeaders): boolean {
  if (host === undefined || !isLoopbackHttpUrl(`http://${host}`)) return false;
  return origin === undefined || isLoopbackHttpUrl(origin);
}

/** Must be registered before every route. */
export function registerLoopbackGuard(app: Hono, ctx: DaemonContext): void {
  app.use('*', async (c, next) => {
    const origin = c.req.header('origin');
    const host = c.req.header('host');
    if (isLoopbackRequest({ origin, host })) {
      await next();
      return;
    }
    const refused = { origin, host, method: c.req.method, path: c.req.path };
    ctx.log.warn(refused, 'refused non-loopback request');
    return c.body(null, 403);
  });
}
