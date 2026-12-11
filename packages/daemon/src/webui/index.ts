import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { Readable } from 'node:stream';
import type { Hono } from 'hono';
import type { DaemonContext } from '../seams.js';

/** Built UI, as `pnpm -w build` leaves it. */
export const UI_DIR = resolve(
  new URL('../../../ui/dist', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
);

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

/** Vite hashes every asset name, so anything but the entry document is immutable. */
function cacheFor(path: string): string {
  return path.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable';
}

/**
 * Resolves inside `root` or not at all: a request may not climb out with `..`, and the check is
 * on the resolved path rather than on the raw string.
 */
export function resolveAsset(root: string, urlPath: string): string | null {
  const relative = decodeURIComponent(urlPath).replace(/^\/+/, '');
  const candidate = resolve(join(root, normalize(relative)));
  if (candidate !== root && !candidate.startsWith(root + '/') && !candidate.startsWith(root + '\\')) {
    return null;
  }
  if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  return null;
}

/**
 * Serves the built UI from the daemon. It has to be the daemon: an HTTPS origin cannot
 * reach `ws://127.0.0.1` -- measured, the browser blocks it before any request leaves.
 */
export function registerWebUi(app: Hono, ctx: DaemonContext, root: string = UI_DIR): boolean {
  if (!existsSync(root)) {
    ctx.log.warn({ root }, 'ui build not found; serving api only');
    return false;
  }
  const index = join(root, 'index.html');

  app.get('/*', (c) => {
    const asset = resolveAsset(root, new URL(c.req.url).pathname) ?? index;
    if (!existsSync(asset)) return c.notFound();
    const body = Readable.toWeb(createReadStream(asset)) as ReadableStream;
    return c.body(body, 200, {
      'content-type': TYPES[extname(asset)] ?? 'application/octet-stream',
      'cache-control': cacheFor(asset),
    });
  });
  ctx.log.info({ root }, 'serving the ui');
  return true;
}
