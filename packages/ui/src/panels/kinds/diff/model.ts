import type { DiffFile, PanelContent } from '@augdeck/shared';

export type FileStatus = 'added' | 'modified' | 'deleted' | 'renamed';

/** One file of a diff, with what C3 lets the sender leave out derived from its text. */
export interface FileRow {
  path: string;
  oldPath?: string;
  status: FileStatus;
  /** null: the sender left the counts out and there is no text to count. */
  additions: number | null;
  deletions: number | null;
  generated: boolean;
  binary: boolean;
  omitted: boolean;
  unified: string;
  /** Changes whenever what the operator would review changes: a viewed mark keys on it. */
  fingerprint: string;
}

export const STATUS_LETTER: Record<FileStatus, string> = {
  added: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R',
};

/** A file opens with this many lines; the rest waits for the operator to ask. */
export const OPEN_LINES = 300;

/** FNV-1a, 32 bits: cheap, and only ever compared with itself. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function stripSide(raw: string): string | null {
  const value = raw.endsWith('\t') ? raw.slice(0, -1) : raw.split('\t')[0] ?? raw;
  if (value === '/dev/null') return null;
  const unquoted = value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
  return /^[ab]\//.test(unquoted) ? unquoted.slice(2) : unquoted;
}

interface Derived {
  path: string | null;
  oldPath: string | null;
  status: FileStatus;
  additions: number;
  deletions: number;
  binary: boolean;
}

/** Reads one file's section the way git writes it; enough for a row, never a full parse. */
export function deriveFromText(unified: string): Derived {
  let path: string | null = null;
  let oldPath: string | null = null;
  let status: FileStatus = 'modified';
  let additions = 0;
  let deletions = 0;
  let binary = false;
  let inHunks = false;
  for (const line of unified.split('\n')) {
    if (inHunks) {
      if (line.startsWith('diff --git ')) inHunks = false;
      else {
        if (line.startsWith('+')) additions += 1;
        else if (line.startsWith('-')) deletions += 1;
        continue;
      }
    }
    if (line.startsWith('@@')) inHunks = true;
    else if (line.startsWith('new file mode')) status = 'added';
    else if (line.startsWith('deleted file mode')) status = 'deleted';
    else if (line.startsWith('rename from ')) {
      status = 'renamed';
      oldPath = line.slice('rename from '.length);
    } else if (line.startsWith('rename to ')) {
      status = 'renamed';
      path = line.slice('rename to '.length);
    } else if (line.startsWith('Binary files ') || line === 'GIT binary patch') binary = true;
    else if (line.startsWith('--- ')) {
      const side = stripSide(line.slice(4));
      if (side === null) status = 'added';
      else oldPath ??= side;
    } else if (line.startsWith('+++ ')) {
      const side = stripSide(line.slice(4));
      if (side === null) status = 'deleted';
      else if (status !== 'renamed') path = side;
    } else if (line.startsWith('diff --git ') && path === null) {
      const match = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
      if (match !== null && match[1] === match[2]) path = match[2] ?? null;
    }
  }
  if (status === 'deleted' && path === null) path = oldPath;
  if (status === 'modified' && oldPath !== null && path !== null && oldPath !== path) status = 'renamed';
  return { path, oldPath, status, additions, deletions, binary };
}

/**
 * `{ unified }` may hold several files: one section per `diff --git` line, else per `---`/`+++`
 * pair that a hunk follows. Anything before the first header rides with the first file.
 */
export function splitUnified(unified: string): string[] {
  const lines = unified.split('\n');
  const git = lines.some((line) => line.startsWith('diff --git '));
  const starts: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] as string;
    const header = git
      ? line.startsWith('diff --git ')
      : line.startsWith('--- ') &&
        (lines[i + 1] ?? '').startsWith('+++ ') &&
        (lines[i + 2] ?? '').startsWith('@@');
    if (header) starts.push(i);
  }
  if (starts.length <= 1) return [unified];
  starts[0] = 0;
  return starts.map((start, k) => {
    const end = starts[k + 1];
    return end === undefined ? lines.slice(start).join('\n') : `${lines.slice(start, end).join('\n')}\n`;
  });
}

function rowOf(file: Pick<DiffFile, 'unified'> & Partial<DiffFile>, fallbackPath: string): FileRow {
  const derived = deriveFromText(file.unified);
  const omitted = file.omitted === true;
  const counts = omitted && file.unified === '';
  const additions = file.additions ?? (counts ? null : derived.additions);
  const deletions = file.deletions ?? (counts ? null : derived.deletions);
  const status = file.status ?? derived.status;
  const path = file.path ?? derived.path ?? fallbackPath;
  const oldPath = file.oldPath ?? (status === 'renamed' ? derived.oldPath ?? undefined : undefined);
  const generated = file.generated === true;
  const binary = file.binary === true || derived.binary;
  return {
    path,
    ...(oldPath === undefined ? {} : { oldPath }),
    status,
    additions,
    deletions,
    generated,
    binary,
    omitted,
    unified: file.unified,
    fingerprint: fnv1a(
      `${status}\0${additions ?? ''}\0${deletions ?? ''}\0${omitted}\0${oldPath ?? ''}\0${file.unified}`,
    ),
  };
}

/** Both C3 shapes as rows, paths made unique so a row can be keyed by its path. */
export function toRows(content: PanelContent['diff']): FileRow[] {
  const rows =
    'unified' in content
      ? splitUnified(content.unified).map((section, index) => rowOf({ unified: section }, `file ${index + 1}`))
      : content.files.map((file, index) => rowOf(file, `file ${index + 1}`));
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const count = (seen.get(row.path) ?? 0) + 1;
    seen.set(row.path, count);
    return count === 1 ? row : { ...row, path: `${row.path} (${count})` };
  });
}

/** C6 4.1.0: generated files gather under one row at the end and stay out of the totals. */
export function groupRows(rows: readonly FileRow[]): { files: FileRow[]; generated: FileRow[] } {
  return {
    files: rows.filter((row) => !row.generated),
    generated: rows.filter((row) => row.generated),
  };
}

export interface Totals {
  files: number;
  additions: number;
  deletions: number;
}

export function totalsOf(rows: readonly FileRow[]): Totals {
  let additions = 0;
  let deletions = 0;
  for (const row of rows) {
    additions += row.additions ?? 0;
    deletions += row.deletions ?? 0;
  }
  return { files: rows.length, additions, deletions };
}

/** Five squares: green for additions, red for deletions, the rest neutral (the mock's rule). */
export function squaresOf(additions: number | null, deletions: number | null): Array<'add' | 'del' | 'none'> {
  const add = additions ?? 0;
  const del = deletions ?? 0;
  const total = add + del;
  if (total === 0) return ['none', 'none', 'none', 'none', 'none'];
  const plus = Math.round((5 * add) / total);
  const minus = Math.min(5 - plus, Math.max(del > 0 ? 1 : 0, Math.round((5 * del) / total)));
  return Array.from({ length: 5 }, (_, i) => (i < plus ? 'add' : i < plus + minus ? 'del' : 'none'));
}

export function lineCount(text: string): number {
  if (text.length === 0) return 0;
  let count = 1;
  for (let at = text.indexOf('\n'); at >= 0 && at < text.length - 1; at = text.indexOf('\n', at + 1)) {
    count += 1;
  }
  return count;
}

/** The first `n` lines, cut at a line end: diff2html reads a hunk cut short as a shorter hunk. */
export function firstLines(text: string, n: number): string {
  let at = -1;
  for (let i = 0; i < n; i += 1) {
    at = text.indexOf('\n', at + 1);
    if (at < 0) return text;
  }
  return text.slice(0, at + 1);
}

export function hasHunks(unified: string): boolean {
  return /^@@/m.test(unified);
}

export function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? { dir: '', name: path } : { dir: path.slice(0, slash + 1), name: path.slice(slash + 1) };
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}
