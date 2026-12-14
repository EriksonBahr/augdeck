import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import type { CanvasContent } from '@augdeck/shared';
import { readDraftFiles } from './design.js';
import { folderHash, saveTarget, sha256 } from './rules.js';

export type SaveResult =
  | { ok: true; target: string; hash: string }
  | { ok: false; code: 'target_changed' | 'write_failed'; msg: string };

/** What a save writes, by path relative to the target (`""` = the target itself). */
interface Copy {
  files: Map<string, Buffer>;
  /** The hash of what is written, for a copy that cannot be read back. */
  hash: string;
  /** C1 `savedHash` of the target as it stands; null when it cannot be read. */
  targetHash: (target: string) => string | null;
}

/**
 * C1 `canvas.save`: a draft file's text as the panel holds it, or a draft folder's files as they
 * are on disk, each written beside its target and renamed over it. Every target is checked before
 * the first write. `cwd` has its symbolic links resolved. Never throws.
 */
export function saveDraft(content: CanvasContent, cwd: string, force: boolean): SaveResult {
  const target = saveTarget(content.path, cwd);
  const shown = relative(cwd, target);
  const copy = copyOf(content);
  if (copy === null) return failed(`nothing to copy: the draft folder ${content.path} holds no design file`);
  if (!force) {
    let differs = false;
    for (const [file, data] of copy.files) {
      try {
        differs ||= !readFileSync(join(target, file)).equals(data);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          return failed(`cannot read ${join(shown, file)}: ${reason(err)}`);
        }
      }
    }
    if (differs && copy.targetHash(target) !== content.savedHash) {
      return { ok: false, code: 'target_changed', msg: `${shown} was changed since the last save` };
    }
  }
  try {
    if (!statSync(cwd).isDirectory()) return failed(`the session folder ${cwd} is not a directory`);
  } catch {
    return failed(`the session folder ${cwd} is gone`);
  }
  for (const [file, data] of copy.files) {
    const written = writeThrough(join(target, file), data);
    if (written !== null) return failed(`cannot write ${join(shown, file)}: ${written}`);
  }
  return { ok: true, target, hash: copy.targetHash(target) ?? copy.hash };
}

/**
 * C1 "Canvas" `saved`, on every read: a file's text hashes to `savedHash`; a folder's every file
 * is in the copy with the same bytes, whatever else the copy holds.
 */
export function isSaved(draft: Pick<CanvasContent, 'path' | 'html' | 'pages'>, savedTo: string | undefined, savedHash: string): boolean {
  if (draft.pages === undefined) return sha256(draft.html) === savedHash;
  const files = readDraftFiles(draft.path);
  if (savedTo === undefined || files === null || files.size === 0) return false;
  return [...files].every(([file, data]) => {
    try {
      return readFileSync(join(savedTo, file)).equals(data);
    } catch {
      return false;
    }
  });
}

function copyOf(draft: Pick<CanvasContent, 'path' | 'html' | 'pages'>): Copy | null {
  if (draft.pages === undefined) {
    const text = Buffer.from(draft.html, 'utf8');
    return { files: new Map([['', text]]), hash: sha256(text), targetHash: fileHash };
  }
  const files = readDraftFiles(draft.path);
  if (files === null || files.size === 0) return null;
  return { files, hash: folderHash(files), targetHash: folderHashOf };
}

function fileHash(path: string): string | null {
  try {
    return sha256(readFileSync(path));
  } catch {
    return null;
  }
}

/** C1 3.5.0: the copy as it stands, over the target folder's own files of the saved kinds. */
function folderHashOf(folder: string): string | null {
  const files = readDraftFiles(folder);
  return files === null ? null : folderHash(files);
}

/** Written beside `target` and renamed over it; the reason when it failed, else null. */
function writeThrough(target: string, data: Buffer): string | null {
  const temporary = join(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`);
  try {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(temporary, data);
    renameSync(temporary, target);
    return null;
  } catch (err) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // The write already failed; that is the error worth reporting.
    }
    return reason(err);
  }
}

function failed(msg: string): SaveResult {
  return { ok: false, code: 'write_failed', msg };
}

function reason(err: unknown): string {
  return (err as NodeJS.ErrnoException).code ?? (err instanceof Error ? err.message : String(err));
}
