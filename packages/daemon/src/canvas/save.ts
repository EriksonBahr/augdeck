import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import type { CanvasContent } from '@augdeck/shared';
import { saveTarget, sha256 } from './rules.js';

export type SaveResult =
  | { ok: true; target: string; hash: string }
  | { ok: false; code: 'target_changed' | 'write_failed'; msg: string };

/**
 * C1 `canvas.save`: the panel's text, not the file's, written beside the target and renamed over
 * it. `cwd` has its symbolic links resolved. Never throws.
 */
export function saveDraft(content: CanvasContent, cwd: string, force: boolean): SaveResult {
  const target = saveTarget(content.path, cwd);
  const shown = relative(cwd, target);
  const hash = sha256(content.html);
  if (!force) {
    let found: string | null;
    try {
      found = sha256(readFileSync(target));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return failed(`cannot read ${shown}: ${reason(err)}`);
      found = null;
    }
    if (found !== null && found !== content.savedHash && found !== hash) {
      return { ok: false, code: 'target_changed', msg: `${shown} was changed since the last save` };
    }
  }
  try {
    if (!statSync(cwd).isDirectory()) return failed(`the session folder ${cwd} is not a directory`);
  } catch {
    return failed(`the session folder ${cwd} is gone`);
  }
  const temporary = join(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`);
  try {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(temporary, content.html, 'utf8');
    renameSync(temporary, target);
  } catch (err) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // The write already failed; that is the error worth reporting.
    }
    return failed(`cannot write ${shown}: ${reason(err)}`);
  }
  return { ok: true, target, hash };
}

function failed(msg: string): SaveResult {
  return { ok: false, code: 'write_failed', msg };
}

function reason(err: unknown): string {
  return (err as NodeJS.ErrnoException).code ?? (err instanceof Error ? err.message : String(err));
}
