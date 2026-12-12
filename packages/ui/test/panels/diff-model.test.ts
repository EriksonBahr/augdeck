import { describe, expect, it } from 'vitest';
import {
  deriveFromText,
  firstLines,
  groupRows,
  lineCount,
  splitUnified,
  squaresOf,
  toRows,
  totalsOf,
} from '../../src/panels/kinds/diff/model';

const MODIFIED = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 1111111..2222222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,3 +1,3 @@',
  ' keep',
  '-old',
  '+new',
  '+--- not a header, an added line',
  '',
].join('\n');

const ADDED = ['diff --git a/n.ts b/n.ts', 'new file mode 100644', '--- /dev/null', '+++ b/n.ts', '@@ -0,0 +1 @@', '+x', ''].join('\n');
const DELETED = ['diff --git a/d.ts b/d.ts', 'deleted file mode 100644', '--- a/d.ts', '+++ /dev/null', '@@ -1,2 +0,0 @@', '-a', '-b', ''].join('\n');
const RENAMED = ['diff --git a/old.ts b/new.ts', 'similarity index 100%', 'rename from old.ts', 'rename to new.ts', ''].join('\n');
const BINARY = ['diff --git a/i.png b/i.png', 'index 1..2 100644', 'Binary files a/i.png and b/i.png differ', ''].join('\n');

describe('diff model: what a row derives from the text alone (C3 4.1.0)', () => {
  it('reads status, path and counts the way git writes them', () => {
    expect(deriveFromText(MODIFIED)).toMatchObject({ path: 'src/a.ts', status: 'modified', additions: 2, deletions: 1 });
    expect(deriveFromText(ADDED)).toMatchObject({ path: 'n.ts', status: 'added', additions: 1, deletions: 0 });
    expect(deriveFromText(DELETED)).toMatchObject({ path: 'd.ts', status: 'deleted', additions: 0, deletions: 2 });
    expect(deriveFromText(RENAMED)).toMatchObject({ path: 'new.ts', oldPath: 'old.ts', status: 'renamed' });
    expect(deriveFromText(BINARY)).toMatchObject({ path: 'i.png', binary: true });
    expect(deriveFromText('--- a/x\n+++ b/y\n@@ -1 +1 @@\n-a\n+b')).toMatchObject({
      path: 'y',
      oldPath: 'x',
      status: 'renamed',
    });
  });

  it('splits one unified string into its files, with or without git headers', () => {
    expect(splitUnified(MODIFIED + ADDED + DELETED)).toEqual([MODIFIED, ADDED, DELETED]);
    const plain = '--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n--- a/y\n+++ b/y\n@@ -1 +1 @@\n-c\n+d';
    expect(splitUnified(plain)).toEqual(['--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n', '--- a/y\n+++ b/y\n@@ -1 +1 @@\n-c\n+d']);
    expect(splitUnified(MODIFIED)).toEqual([MODIFIED]);
  });

  it('prefers what the sender wrote, and leaves counts out only for an omitted file without them', () => {
    const [sent, omitted, bare] = toRows({
      files: [
        { path: 'src/a.ts', unified: MODIFIED, status: 'renamed', oldPath: 'src/b.ts', additions: 9, deletions: 8 },
        { path: 'big.json', unified: '', omitted: true },
        { path: 'n.ts', unified: ADDED },
      ],
    });
    expect(sent).toMatchObject({ status: 'renamed', oldPath: 'src/b.ts', additions: 9, deletions: 8 });
    expect(omitted).toMatchObject({ omitted: true, additions: null, deletions: null });
    expect(bare).toMatchObject({ status: 'added', additions: 1, deletions: 0, generated: false, binary: false });
  });

  it('fingerprints what the operator reviews, so a changed file reads as new', () => {
    const [before] = toRows({ files: [{ path: 'src/a.ts', unified: MODIFIED }] });
    const [same] = toRows({ files: [{ path: 'src/a.ts', unified: MODIFIED }] });
    const [after] = toRows({ files: [{ path: 'src/a.ts', unified: MODIFIED.replace('+new', '+newer') }] });
    expect(same?.fingerprint).toBe(before?.fingerprint);
    expect(after?.fingerprint).not.toBe(before?.fingerprint);
  });

  it('keeps paths unique so a row can be keyed by its path', () => {
    expect(toRows({ unified: 'not a diff at all' }).map((r) => r.path)).toEqual(['file 1']);
    const rows = toRows({ files: [{ path: 'a', unified: '' }, { path: 'a', unified: '' }] });
    expect(rows.map((r) => r.path)).toEqual(['a', 'a (2)']);
  });
});

describe('diff model: summary', () => {
  it('gathers generated files apart and keeps them out of the totals', () => {
    const rows = toRows({
      files: [
        { path: 'pnpm-lock.yaml', unified: '', generated: true, omitted: true, additions: 300, deletions: 200 },
        { path: 'src/a.ts', unified: MODIFIED },
        { path: 'n.ts', unified: ADDED },
      ],
    });
    const { files, generated } = groupRows(rows);
    expect(files.map((r) => r.path)).toEqual(['src/a.ts', 'n.ts']);
    expect(generated.map((r) => r.path)).toEqual(['pnpm-lock.yaml']);
    expect(totalsOf(files)).toEqual({ files: 2, additions: 3, deletions: 1 });
  });

  it('draws five squares the way the mock does', () => {
    expect(squaresOf(10, 0)).toEqual(['add', 'add', 'add', 'add', 'add']);
    expect(squaresOf(0, 3)).toEqual(['del', 'del', 'del', 'del', 'del']);
    expect(squaresOf(50, 1)).toEqual(['add', 'add', 'add', 'add', 'add']);
    expect(squaresOf(1, 1)).toEqual(['add', 'add', 'add', 'del', 'del']);
    expect(squaresOf(30, 3)).toEqual(['add', 'add', 'add', 'add', 'add']);
    expect(squaresOf(20, 5)).toEqual(['add', 'add', 'add', 'add', 'del']);
    expect(squaresOf(null, null)).toEqual(['none', 'none', 'none', 'none', 'none']);
  });
});

describe('diff model: the 300-line cut', () => {
  it('cuts at a line end and counts lines with or without a final newline', () => {
    const text = 'a\nb\nc\nd\n';
    expect(lineCount(text)).toBe(4);
    expect(lineCount('a\nb')).toBe(2);
    expect(lineCount('')).toBe(0);
    expect(firstLines(text, 2)).toBe('a\nb\n');
    expect(firstLines(text, 10)).toBe(text);
  });
});
