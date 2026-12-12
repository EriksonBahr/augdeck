export type FileStatus = 'added' | 'modified' | 'deleted' | 'renamed';

/** One `diff --git` section of git's patch output. */
export interface PatchFile {
  path: string;
  oldPath?: string;
  status: FileStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  /** UTF-8 bytes of the section. */
  bytes: number;
  /** null when it was not kept: past `keepMax`, or refused by `keep`. */
  text: string | null;
}

const ESCAPES: Record<string, string> = {
  a: '\x07',
  b: '\b',
  t: '\t',
  n: '\n',
  v: '\v',
  f: '\f',
  r: '\r',
  '"': '"',
  '\\': '\\',
};

/** Git's C quoting, as `core.quotePath=false` still applies it to control characters, `"` and `\`. */
export function unquote(raw: string): string {
  if (!raw.startsWith('"') || !raw.endsWith('"') || raw.length < 2) return raw;
  const bytes: number[] = [];
  const body = raw.slice(1, -1);
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i] as string;
    if (ch !== '\\') {
      for (const b of Buffer.from(ch, 'utf8')) bytes.push(b);
      continue;
    }
    const next = body[i + 1] ?? '';
    if (/[0-7]/.test(next)) {
      bytes.push(parseInt(body.slice(i + 1, i + 4), 8));
      i += 3;
    } else {
      for (const b of Buffer.from(ESCAPES[next] ?? next, 'utf8')) bytes.push(b);
      i += 1;
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

export function quote(path: string): string {
  if (!/[\x00-\x1f"\\\x7f]/.test(path)) return path;
  let out = '';
  for (const ch of path) {
    const named = Object.entries(ESCAPES).find(([, v]) => v === ch)?.[0];
    if (named !== undefined) out += `\\${named}`;
    else if (/[\x00-\x1f\x7f]/.test(ch)) out += `\\${ch.charCodeAt(0).toString(8).padStart(3, '0')}`;
    else out += ch;
  }
  return `"${out}"`;
}

/** `a/x` or `"a/x"` with the prefix dropped; null for /dev/null. */
function sidePath(raw: string, prefix: 'a/' | 'b/'): string | null {
  const trimmed = raw.endsWith('\t') ? raw.slice(0, -1) : raw;
  if (trimmed === '/dev/null') return null;
  const path = unquote(trimmed);
  return path.startsWith(prefix) ? path.slice(2) : path;
}

/** The `diff --git a/X b/Y` line: exact when quoted or when X = Y, which is all a rename lacks. */
function headerPaths(rest: string): { a: string; b: string } | null {
  if (rest.startsWith('"')) {
    const end = /^"(?:[^"\\]|\\.)*"/.exec(rest)?.[0];
    if (end === undefined) return null;
    const second = rest.slice(end.length + 1);
    return { a: sidePath(end, 'a/') ?? '', b: sidePath(second, 'b/') ?? '' };
  }
  const n = (rest.length - 5) / 2;
  if (Number.isInteger(n) && rest.startsWith('a/') && rest.slice(n + 2, n + 5) === ' b/') {
    const a = rest.slice(2, n + 2);
    if (a === rest.slice(n + 5)) return { a, b: a };
  }
  const split = rest.lastIndexOf(' b/');
  if (split < 0) return null;
  const b = rest.slice(split + 1);
  return { a: sidePath(rest.slice(0, split), 'a/') ?? '', b: sidePath(b, 'b/') ?? '' };
}

interface Building extends PatchFile {
  inHunks: boolean;
  keeping: boolean;
  parts: string[];
}

/**
 * Reads `git diff -p` output as it streams, one file at a time, keeping a file's text only while
 * it is at most `keepMax` bytes: counts never need the text.
 */
export class PatchReader {
  private rest = '';
  private current: Building | null = null;

  constructor(
    private readonly keepMax: number,
    private readonly onFile: (file: PatchFile) => void,
    private readonly keep: (path: string) => boolean = () => true,
  ) {}

  push(text: string): void {
    const lines = (this.rest + text).split('\n');
    this.rest = lines.pop() ?? '';
    for (const line of lines) this.line(line);
  }

  end(): void {
    if (this.rest.length > 0) this.line(this.rest);
    this.rest = '';
    this.finish();
  }

  private finish(): void {
    const file = this.current;
    if (file === null) return;
    this.current = null;
    const { inHunks: _h, keeping, parts, ...done } = file;
    this.onFile({ ...done, text: keeping ? parts.join('') : null });
  }

  private line(line: string): void {
    if (line.startsWith('diff --git ')) {
      this.finish();
      const paths = headerPaths(line.slice('diff --git '.length));
      this.current = {
        path: paths?.b ?? '',
        status: 'modified',
        additions: 0,
        deletions: 0,
        binary: false,
        bytes: 0,
        text: null,
        inHunks: false,
        keeping: true,
        parts: [],
        ...(paths !== null && paths.a !== paths.b ? { oldPath: paths.a } : {}),
      };
    }
    const file = this.current;
    if (file === null) return;
    const size = Buffer.byteLength(line, 'utf8') + 1;
    file.bytes += size;
    if (file.keeping) {
      if (file.bytes > this.keepMax) {
        file.keeping = false;
        file.parts = [];
      } else {
        file.parts.push(line, '\n');
      }
    }
    if (file.inHunks) {
      const head = line.charCodeAt(0);
      if (head === 43) file.additions += 1;
      else if (head === 45) file.deletions += 1;
      return;
    }
    if (line.startsWith('@@')) {
      file.inHunks = true;
      file.keeping = file.keeping && this.keep(file.path);
      if (!file.keeping) file.parts = [];
    } else if (line.startsWith('new file mode')) file.status = 'added';
    else if (line.startsWith('deleted file mode')) file.status = 'deleted';
    else if (line.startsWith('rename from ')) {
      file.status = 'renamed';
      file.oldPath = unquote(line.slice('rename from '.length));
    } else if (line.startsWith('rename to ')) {
      file.status = 'renamed';
      file.path = unquote(line.slice('rename to '.length));
    } else if (line.startsWith('+++ ')) {
      const path = sidePath(line.slice(4), 'b/');
      if (path !== null) file.path = path;
    } else if (line.startsWith('--- ')) {
      const path = sidePath(line.slice(4), 'a/');
      if (path !== null && file.status === 'deleted') file.path = path;
    } else if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      file.binary = true;
    }
  }
}
