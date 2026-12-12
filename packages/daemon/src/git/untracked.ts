import { lstat, readFile, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import { quote, type PatchFile } from './patch.js';

/** Git's own test: a NUL in the first 8000 bytes. */
const SNIFF_BYTES = 8000;

export interface ReadBudget {
  /** Bytes still allowed to be read for counting; a file past it comes without counts. */
  left: number;
  readonly fileMax: number;
}

export type UntrackedFile = PatchFile & { counted: boolean };

function header(path: string, mode: string): string {
  const a = quote(`a/${path}`);
  const b = quote(`b/${path}`);
  return `diff --git ${a} ${b}\nnew file mode ${mode}\n`;
}

/** What git would print for the file if it were added, built without touching the index. */
export async function readUntracked(
  root: string,
  path: string,
  budget: ReadBudget,
  keepMax: number,
  binaryByAttribute: boolean,
): Promise<UntrackedFile | null> {
  const full = join(root, path);
  let stat;
  try {
    stat = await lstat(full);
  } catch {
    return null;
  }
  const base = { path, status: 'added' as const, additions: 0, deletions: 0, binary: false };
  let content: Buffer;
  let mode: string;
  if (stat.isSymbolicLink()) {
    content = Buffer.from(await readlink(full).catch(() => ''), 'utf8');
    mode = '120000';
  } else if (stat.isFile()) {
    mode = (stat.mode & 0o111) !== 0 ? '100755' : '100644';
    if (stat.size > budget.fileMax || stat.size > budget.left) {
      return { ...base, bytes: stat.size, text: null, counted: false };
    }
    budget.left -= stat.size;
    try {
      content = await readFile(full);
    } catch {
      return null;
    }
  } else {
    return null;
  }
  const head = header(path, mode);
  const sniff = content.subarray(0, SNIFF_BYTES);
  if (binaryByAttribute || sniff.includes(0)) {
    return { ...base, binary: true, bytes: content.length, text: null, counted: false };
  }
  if (content.length === 0) {
    return { ...base, bytes: Buffer.byteLength(head), text: head, counted: true };
  }
  let lines = 0;
  for (let at = content.indexOf(10); at >= 0; at = content.indexOf(10, at + 1)) lines += 1;
  const endsOpen = content[content.length - 1] !== 10;
  if (endsOpen) lines += 1;
  const noNewline = '\\ No newline at end of file\n';
  const hunk = `--- /dev/null\n+++ ${quote(`b/${path}`)}${path.includes(' ') ? '\t' : ''}\n@@ -0,0 +1${lines === 1 ? '' : `,${lines}`} @@\n`;
  const bytes =
    Buffer.byteLength(head) + Buffer.byteLength(hunk) + content.length + lines + (endsOpen ? 1 + noNewline.length : 0);
  if (bytes > keepMax) return { ...base, additions: lines, bytes, text: null, counted: true };
  const body = content.toString('utf8');
  const parts = (endsOpen ? body : body.slice(0, -1)).split('\n').map((l) => `+${l}\n`);
  const text = head + hunk + parts.join('') + (endsOpen ? noNewline : '');
  return { ...base, additions: lines, bytes: Buffer.byteLength(text), text, counted: true };
}
