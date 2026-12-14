import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { CANVAS_MAX_BYTES } from '@augdeck/shared';
import {
  countBoards,
  designPath,
  isDesignName,
  isInside,
  problemMessage,
  type DesignRead,
  type ReadProblem,
} from './rules.js';

/**
 * C1 "Canvas": `path` with symbolic links resolved, so two spellings of one file compare equal.
 * The part that does not exist yet is kept as written. Never throws.
 */
export function realPath(path: string): string {
  const absolute = resolve(path);
  try {
    return realpathSync.native(absolute);
  } catch {
    const parent = dirname(absolute);
    return parent === absolute ? absolute : join(realPath(parent), basename(absolute));
  }
}

/** C3 "Design file": the only place a design file is read. Never throws. */
export function readDesign(path: string, cwd: string): DesignRead {
  const resolved = realPath(designPath(path, cwd));
  const refuse = (problem: ReadProblem): DesignRead => ({
    ok: false,
    path: resolved,
    problem,
    message: problemMessage(resolved, problem),
  });
  if (!isDesignName(resolved)) return refuse('not_html');
  let html: string;
  try {
    const stat = statSync(resolved);
    if (!stat.isFile()) return refuse('missing');
    if (stat.size > CANVAS_MAX_BYTES) return refuse('too_large');
    html = readFileSync(resolved, 'utf8');
  } catch {
    return refuse('missing');
  }
  // The file may have grown between the stat and the read.
  if (Buffer.byteLength(html) > CANVAS_MAX_BYTES) return refuse('too_large');
  const boards = countBoards(html);
  if (boards === 0) return refuse('no_boards');
  return { ok: true, path: resolved, draft: !isInside(realPath(cwd), resolved), html, boards };
}
