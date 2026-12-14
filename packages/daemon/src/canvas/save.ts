import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import type { CanvasContent } from '@augdeck/shared';
import { readDraftFiles } from './design.js';
import { folderHash, saveTarget, sha256 } from './rules.js';

export type SaveResult =
  | { ok: true; target: string; hash: string }
  | { ok: false; code: 'target_changed' | 'write_failed'; msg: string };

/** What a save writes, by path relative to the target (`""` = the target itself), and its hash. */
interface Copy {
  files: Map<string, Buffer>;
  hash: string;
  hashOf: (files: Map<string, Buffer>) => string;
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
    const theirs = new Map<string, Buffer>();
    let differs = false;
    for (const [file, data] of copy.files) {
      try {
        const found = readFileSync(join(target, file));
        theirs.set(file, found);
        differs ||= !found.equals(data);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          return failed(`cannot read ${join(shown, file)}: ${reason(err)}`);
        }
      }
    }
    if (differs && copy.hashOf(theirs) !== content.savedHash) {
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
  return { ok: true, target, hash: copy.hash };
}

/** C1 "Canvas": what a save of this draft would record as `savedHash`; `saved` compares it on every read. */
export function draftHash(draft: Pick<CanvasContent, 'path' | 'html' | 'pages'>): string {
  return copyOf(draft)?.hash ?? folderHash(new Map());
}

function copyOf(draft: Pick<CanvasContent, 'path' | 'html' | 'pages'>): Copy | null {
  if (draft.pages === undefined) {
    const text = Buffer.from(draft.html, 'utf8');
    return { files: new Map([['', text]]), hash: sha256(text), hashOf: (files) => sha256(files.get('') ?? '') };
  }
  const files = readDraftFiles(draft.path);
  if (files === null || files.size === 0) return null;
  return { files, hash: folderHash(files), hashOf: folderHash };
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
