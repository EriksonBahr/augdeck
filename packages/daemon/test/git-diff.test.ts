import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { DiffFile } from '@augdeck/shared';
import { readGitDiff, type GitDiffResult } from '../src/git/index.js';
import { quote, unquote } from '../src/git/patch.js';
import { runGit } from '../src/git/run.js';
import { startDaemon } from '../src/server.js';
import { connect, type Inbox } from './harness.js';

/** C1 3.1.0 limits. */
const FILE_TEXT_MAX = 200 * 1024;
const TOTAL_TEXT_MAX = 1024 * 1024;

const dirs: string[] = [];
const savedEnv: Record<string, string | undefined> = {};

/** The developer's own git config (signing, hooks, default branch) stays out of these repos. */
beforeAll(() => {
  const empty = mkdtempSync(join(tmpdir(), 'augdeck-gitcfg-'));
  dirs.push(empty);
  writeFileSync(join(empty, 'config'), '');
  for (const key of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']) savedEnv[key] = process.env[key];
  process.env['GIT_CONFIG_GLOBAL'] = join(empty, 'config');
  process.env['GIT_CONFIG_NOSYSTEM'] = '1';
});

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

afterEach(() => {
  for (const dir of dirs.splice(1)) rmSync(dir, { recursive: true, force: true });
});

class Repo {
  readonly dir: string;

  constructor(branch = 'main') {
    this.dir = mkdtempSync(join(tmpdir(), 'augdeck-git-'));
    dirs.push(this.dir);
    this.git('init', '-q', '-b', branch);
  }

  git(...args: string[]): string {
    return execFileSync(
      'git',
      ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args],
      { cwd: this.dir, encoding: 'utf8' },
    );
  }

  write(path: string, content: string | Buffer): this {
    mkdirSync(dirname(join(this.dir, path)), { recursive: true });
    writeFileSync(join(this.dir, path), content);
    return this;
  }

  commit(message = 'change'): this {
    this.git('add', '-A');
    this.git('commit', '-q', '--allow-empty', '-m', message);
    return this;
  }
}

function lines(n: number, tag = 'line'): string {
  return Array.from({ length: n }, (_, i) => `${tag} ${i}`).join('\n') + '\n';
}

async function diffOk(cwd: string, scope: 'uncommitted' | 'branch' = 'uncommitted', full?: string[]) {
  const result = await readGitDiff({ cwd, scope, ...(full === undefined ? {} : { full }) });
  if (!result.ok) throw new Error(`${result.code}: ${result.msg}`);
  return result.content;
}

function byPath(files: DiffFile[]): Map<string, DiffFile> {
  return new Map(files.map((f) => [f.path, f]));
}

describe('readGitDiff: uncommitted', () => {
  it('reads staged, unstaged, untracked, deleted, renamed and binary changes against HEAD', async () => {
    const repo = new Repo();
    repo
      .write('src/total.ts', 'one\ntwo\nthree\n')
      .write('old name.txt', lines(20))
      .write('gone.txt', 'a\nb\n')
      .write('logo.bin', Buffer.from([0, 1, 2, 3, 0, 5]))
      .commit('base');
    repo.write('src/total.ts', 'one\nTWO\nthree\nfour\n');
    repo.git('mv', 'old name.txt', 'new name.txt');
    rmSync(join(repo.dir, 'gone.txt'));
    repo.write('logo.bin', Buffer.from([0, 9, 9, 9, 0, 5, 7]));
    repo.write('staged.ts', 'export {};\n');
    repo.git('add', 'staged.ts');
    repo.write('notes/untracked.md', '# hi\nthere');
    repo.write('blob.dat', Buffer.from([1, 0, 2]));
    repo.write('.gitignore', 'ignored.log\n');
    repo.write('ignored.log', 'noise\n');

    const content = await diffOk(repo.dir);
    expect(content.source).toEqual({ kind: 'git', scope: 'uncommitted' });
    const paths = content.files.map((f) => f.path);
    expect(paths).toEqual([...paths].sort());
    expect(paths).not.toContain('ignored.log');
    const files = byPath(content.files);

    expect(files.get('src/total.ts')).toMatchObject({
      status: 'modified',
      additions: 2,
      deletions: 1,
      generated: false,
      binary: false,
      omitted: false,
    });
    expect(files.get('src/total.ts')?.unified).toMatch(/^diff --git a\/src\/total.ts b\/src\/total.ts\n/);
    expect(files.get('src/total.ts')?.unified).toContain('+TWO\n');

    expect(files.get('new name.txt')).toMatchObject({
      status: 'renamed',
      oldPath: 'old name.txt',
      additions: 0,
      deletions: 0,
      omitted: false,
    });
    expect(files.get('gone.txt')).toMatchObject({ status: 'deleted', additions: 0, deletions: 2 });
    expect(files.get('staged.ts')).toMatchObject({ status: 'added', additions: 1, deletions: 0 });

    const untracked = files.get('notes/untracked.md');
    expect(untracked).toMatchObject({ status: 'added', additions: 2, deletions: 0, omitted: false });
    expect(untracked?.unified).toBe(
      'diff --git a/notes/untracked.md b/notes/untracked.md\nnew file mode 100644\n' +
        '--- /dev/null\n+++ b/notes/untracked.md\n@@ -0,0 +1,2 @@\n+# hi\n+there\n' +
        '\\ No newline at end of file\n',
    );

    for (const binary of ['logo.bin', 'blob.dat']) {
      const file = files.get(binary);
      expect(file).toMatchObject({ binary: true, omitted: true, unified: '' });
      expect(file?.additions).toBeUndefined();
    }
  });

  it('never writes the index, even with a file whose stat no longer matches it', async () => {
    const repo = new Repo();
    repo.write('a.txt', 'a\n').write('b.txt', 'b\n').commit('base');
    repo.write('a.txt', 'changed\n');
    const later = new Date(Date.now() + 60_000);
    utimesSync(join(repo.dir, 'b.txt'), later, later);
    const index = join(repo.dir, '.git', 'index');
    const before = { bytes: readFileSync(index), mtime: statSync(index).mtimeMs };

    const content = await diffOk(repo.dir);

    expect(content.files.map((f) => f.path)).toEqual(['a.txt']);
    expect(readFileSync(index).equals(before.bytes)).toBe(true);
    expect(statSync(index).mtimeMs).toBe(before.mtime);
    expect(existsSync(join(repo.dir, '.git', 'index.lock'))).toBe(false);
  });

  it('answers a clean tree with no files, and runs from a subfolder for the whole repository', async () => {
    const repo = new Repo();
    repo.write('pkg/a.txt', 'a\n').write('top.txt', 'x\n').commit('base');
    expect((await diffOk(join(repo.dir, 'pkg'))).files).toEqual([]);
    repo.write('top.txt', 'y\n');
    expect((await diffOk(join(repo.dir, 'pkg'))).files.map((f) => f.path)).toEqual(['top.txt']);
  });

  it('reads a repository whose HEAD has no commit yet against the empty tree', async () => {
    const repo = new Repo();
    repo.write('first.ts', 'a\nb\n');
    repo.git('add', 'first.ts');
    repo.write('second.ts', 'c\n');
    const files = byPath((await diffOk(repo.dir)).files);
    expect(files.get('first.ts')).toMatchObject({ status: 'added', additions: 2 });
    expect(files.get('second.ts')).toMatchObject({ status: 'added', additions: 1 });
  });

  it('keeps odd paths whole: spaces, tabs, quotes, non-ASCII, and an untracked symlink', async () => {
    const repo = new Repo();
    const odd = ['with space.txt', 'tab\tname.txt', 'quote"d.txt', 'naïve ü.txt'];
    for (const path of odd) repo.write(path, 'one\n');
    repo.commit('base');
    for (const path of odd) repo.write(path, 'one\ntwo\n');
    repo.write('new\tuntracked.txt', 'x\n');
    if (process.platform !== 'win32') symlinkSync('with space.txt', join(repo.dir, 'link'));

    const files = byPath((await diffOk(repo.dir)).files);
    for (const path of odd) expect(files.get(path)).toMatchObject({ status: 'modified', additions: 1 });
    expect(files.get('new\tuntracked.txt')?.unified).toContain('diff --git "a/new\\tuntracked.txt"');
    if (process.platform !== 'win32') {
      expect(files.get('link')).toMatchObject({ status: 'added', additions: 1 });
      expect(files.get('link')?.unified).toContain('new file mode 120000\n');
      expect(files.get('link')?.unified).toContain('+with space.txt\n\\ No newline at end of file\n');
    }
  });
});

describe('readGitDiff: limits', () => {
  it('omits generated files by name and by linguist-generated, out of the text budget', async () => {
    const repo = new Repo();
    const generated = [
      'pnpm-lock.yaml',
      'web/package-lock.json',
      'dist/app.min.js',
      'dist/app.js.map',
      'src/__snapshots__/view.test.ts.snap',
      'src/generated/api.ts',
      'src/__generated__/schema.ts',
      'schema.graphql',
    ];
    repo.write('.gitattributes', 'schema.graphql linguist-generated\n');
    for (const path of generated) repo.write(path, 'a\n');
    repo.write('src/generator.ts', 'a\n').commit('base');
    for (const path of [...generated, 'src/generator.ts']) repo.write(path, 'a\nb\nc\n');
    repo.write('untracked/generated/out.ts', 'x\ny\n');

    const files = byPath((await diffOk(repo.dir)).files);
    for (const path of [...generated, 'untracked/generated/out.ts']) {
      expect(files.get(path), path).toMatchObject({ generated: true, omitted: true, unified: '' });
    }
    expect(files.get('pnpm-lock.yaml')).toMatchObject({ additions: 2, deletions: 0 });
    expect(files.get('src/generator.ts')).toMatchObject({ generated: false, omitted: false });
  });

  it('sends a generated file whole when `full` names it, and ignores a path that is not in the diff', async () => {
    const repo = new Repo();
    repo.write('pnpm-lock.yaml', 'a\n').write('yarn.lock', 'a\n').commit('base');
    repo.write('pnpm-lock.yaml', 'a\nb\n').write('yarn.lock', 'a\nb\n');

    const content = await diffOk(repo.dir, 'uncommitted', ['pnpm-lock.yaml', '../../etc/passwd', 'missing.txt']);
    const files = byPath(content.files);
    expect(content.files.map((f) => f.path)).toEqual(['pnpm-lock.yaml', 'yarn.lock']);
    expect(files.get('pnpm-lock.yaml')).toMatchObject({ generated: true, omitted: false });
    expect(files.get('pnpm-lock.yaml')?.unified).toContain('+b\n');
    expect(files.get('yarn.lock')).toMatchObject({ generated: true, omitted: true, unified: '' });
  });

  it('omits a file whose text is over 200 KB, tracked or not, and still counts it', async () => {
    const repo = new Repo();
    repo.write('big.txt', 'start\n').commit('base');
    const big = lines(30_000);
    expect(Buffer.byteLength(big)).toBeGreaterThan(FILE_TEXT_MAX);
    repo.write('big.txt', big).write('big-untracked.txt', big).write('small.txt', 'x\n');

    const files = byPath((await diffOk(repo.dir)).files);
    expect(files.get('big.txt')).toMatchObject({ omitted: true, unified: '', additions: 30_000, deletions: 1 });
    expect(files.get('big-untracked.txt')).toMatchObject({ omitted: true, unified: '', additions: 30_000 });
    expect(files.get('small.txt')).toMatchObject({ omitted: false });
  });

  it('stops sending text once 1 MB is sent: the file that would cross it and every later one', async () => {
    const repo = new Repo();
    repo.write('README.md', 'x\n').commit('base');
    const chunk = lines(9_000, 'x'.repeat(8));
    for (let i = 0; i < 10; i += 1) repo.write(`f${i}.txt`, chunk);
    repo.write('z-small.txt', 'tiny\n');

    const files = (await diffOk(repo.dir)).files;
    const each = Buffer.byteLength(files[0]?.unified ?? '');
    expect(each).toBeGreaterThan(0);
    expect(each).toBeLessThan(FILE_TEXT_MAX);
    const fit = Math.floor(TOTAL_TEXT_MAX / each);
    expect(fit).toBeLessThan(10);
    expect(files.filter((f) => !f.omitted).map((f) => f.path)).toEqual(files.slice(0, fit).map((f) => f.path));
    expect(files.at(-1)).toMatchObject({ path: 'z-small.txt', omitted: true, unified: '', additions: 1 });
  });
});

describe('readGitDiff: branch', () => {
  it('diffs against the merge base with main, committed work and the working tree together', async () => {
    const repo = new Repo();
    repo.write('a.txt', 'base\n').commit('base');
    repo.git('checkout', '-q', '-b', 'feature');
    repo.write('a.txt', 'feature\n').commit('feature work');
    repo.git('checkout', '-q', 'main');
    repo.write('main-only.txt', 'later on main\n').commit('main moves on');
    repo.git('checkout', '-q', 'feature');
    repo.write('wip.txt', 'wip\n');

    const content = await diffOk(repo.dir, 'branch');
    expect(content.source).toEqual({ kind: 'git', scope: 'branch', base: 'main' });
    expect(content.files.map((f) => f.path)).toEqual(['a.txt', 'wip.txt']);
    expect((await diffOk(repo.dir, 'uncommitted')).files.map((f) => f.path)).toEqual(['wip.txt']);
  });

  it('prefers origin/HEAD, then main, then master', async () => {
    const repo = new Repo('master');
    repo.write('a.txt', 'a\n').commit('base');
    expect((await diffOk(repo.dir, 'branch')).source.base).toBe('master');
    repo.git('branch', 'main');
    expect((await diffOk(repo.dir, 'branch')).source.base).toBe('main');
    repo.git('update-ref', 'refs/remotes/origin/trunk', 'HEAD');
    repo.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
    expect((await diffOk(repo.dir, 'branch')).source.base).toBe('origin/trunk');
  });

  it('refuses with no_base when there is no default branch', async () => {
    const repo = new Repo('trunk');
    repo.write('a.txt', 'a\n').commit('base');
    const result = await readGitDiff({ cwd: repo.dir, scope: 'branch' });
    expect(result).toMatchObject({ ok: false, code: 'no_base' });
    expect((await readGitDiff({ cwd: repo.dir, scope: 'uncommitted' })).ok).toBe(true);
  });
});

describe('readGitDiff: refusals', () => {
  function refused(result: GitDiffResult): { code: string; msg: string } {
    if (result.ok) throw new Error('expected a refusal');
    return { code: result.code, msg: result.msg };
  }

  it('says not_a_repo for a plain folder, a missing folder and a missing git', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'augdeck-plain-'));
    dirs.push(plain);
    expect(refused(await readGitDiff({ cwd: plain, scope: 'uncommitted' }))).toMatchObject({
      code: 'not_a_repo',
      msg: expect.stringMatching(/not a git repository/i),
    });
    expect(refused(await readGitDiff({ cwd: join(plain, 'nope'), scope: 'uncommitted' })).code).toBe(
      'not_a_repo',
    );
    const path = process.env['PATH'];
    process.env['PATH'] = plain;
    try {
      expect(refused(await readGitDiff({ cwd: plain, scope: 'uncommitted' }))).toEqual({
        code: 'not_a_repo',
        msg: 'git is not installed',
      });
    } finally {
      process.env['PATH'] = path;
    }
  });

  it.skipIf(process.platform === 'win32')('kills a git that runs past the deadline', async () => {
    const bin = mkdtempSync(join(tmpdir(), 'augdeck-slow-'));
    dirs.push(bin);
    writeFileSync(join(bin, 'git'), '#!/bin/sh\nexec /bin/sleep 30\n');
    chmodSync(join(bin, 'git'), 0o755);
    const path = process.env['PATH'];
    process.env['PATH'] = bin;
    const started = Date.now();
    try {
      const run = await runGit(['status'], { cwd: bin, deadline: Date.now() + 200 });
      expect(run).toMatchObject({ ok: false, reason: 'timeout' });
    } finally {
      process.env['PATH'] = path;
    }
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe('git path quoting', () => {
  it('reads back what git quotes', () => {
    for (const path of ['plain.txt', 'tab\there', 'quo"te', 'back\\slash', 'new\nline', 'ü']) {
      expect(unquote(quote(path))).toBe(path);
    }
    expect(unquote('"caf\\303\\251"')).toBe('café');
  });
});

describe('git.diff on the bus (C1 3.1.0)', () => {
  it('upserts the session panel for everyone, answers git.diff.ok to the asker alone, and stores it', async () => {
    const repo = new Repo();
    repo.write('a.txt', 'a\n').commit('base');
    repo.write('a.txt', 'b\n');
    const daemon = await startDaemon({ port: 0 });
    const inboxes: Inbox[] = [];
    try {
      const sid = daemon.context.registry.create({ cwd: repo.dir, name: 'diff' }).sid;
      const asker = await connect(daemon.port);
      const watcher = await connect(daemon.port);
      inboxes.push(asker, watcher);

      asker.send('git.diff', { sid, scope: 'uncommitted', reqId: 'r1' });
      const upsert = await asker.waitFor((m) => m.t === 'panel.upsert');
      const ok = await asker.waitFor((m) => m.t === 'git.diff.ok');
      expect(ok.data).toEqual({ reqId: 'r1', panelId: 'augdeck-diff' });
      expect(asker.messages.indexOf(upsert)).toBeLessThan(asker.messages.indexOf(ok));
      if (upsert.t !== 'panel.upsert') throw new Error('unreachable');
      expect(upsert.data.panel).toMatchObject({
        panelId: 'augdeck-diff',
        sid,
        title: 'Diff',
        kind: 'diff',
        placement: 'context',
        pin: false,
        content: { source: { kind: 'git', scope: 'uncommitted' } },
      });

      await watcher.waitFor((m) => m.t === 'panel.upsert');
      await watcher.settle(100);
      expect(watcher.types()).not.toContain('git.diff.ok');

      const late = await connect(daemon.port);
      inboxes.push(late);
      late.send('hello.client', {});
      const hello = await late.waitFor((m) => m.t === 'hello');
      if (hello.t !== 'hello') throw new Error('unreachable');
      expect(hello.data.panels.some((p) => p.panelId === 'augdeck-diff' && p.sid === sid)).toBe(true);
    } finally {
      for (const inbox of inboxes) await inbox.close();
      await daemon.close();
    }
  });

  // C3 4.2.0: a refresh is an upsert of an existing panel, so the operator's drafts stay.
  it("keeps the operator's review when the panel is read again", async () => {
    const repo = new Repo();
    repo.write('a.txt', 'a\n').commit('base');
    repo.write('a.txt', 'b\n');
    const daemon = await startDaemon({ port: 0 });
    const inboxes: Inbox[] = [];
    try {
      const sid = daemon.context.registry.create({ cwd: repo.dir, name: 'kept' }).sid;
      const client = await connect(daemon.port);
      inboxes.push(client);
      client.send('git.diff', { sid, scope: 'uncommitted', reqId: 'r1' });
      await client.waitFor((m) => m.t === 'git.diff.ok');

      const draft = { id: 'draft-1', path: 'a.txt', line: 1, side: 'new' as const, body: 'why b?', createdAt: 1 };
      client.send('review.save', { sid, panelId: 'augdeck-diff', drafts: [draft], dismissed: [] });
      await client.waitFor((m) => m.t === 'panel.upsert' && 'review' in (m.data.panel.content as object));

      repo.write('a.txt', 'c\n');
      client.send('git.diff', { sid, scope: 'uncommitted', reqId: 'r2' });
      await client.waitFor((m) => m.t === 'git.diff.ok' && m.data.reqId === 'r2');
      const last = client.messages.filter((m) => m.t === 'panel.upsert').at(-1);
      if (last?.t !== 'panel.upsert') throw new Error('unreachable');
      const content = last.data.panel.content as { files: DiffFile[]; review?: unknown };
      expect(content.files[0]?.unified).toContain('+c');
      expect(content.review).toEqual({ drafts: [draft], dismissed: [], sent: [] });
    } finally {
      for (const inbox of inboxes) await inbox.close();
      await daemon.close();
    }
  });

  it('refuses with the reqId and leaves the panels alone', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'augdeck-plain-'));
    dirs.push(plain);
    const daemon = await startDaemon({ port: 0 });
    const inboxes: Inbox[] = [];
    try {
      const sid = daemon.context.registry.create({ cwd: plain, name: 'plain' }).sid;
      const client = await connect(daemon.port);
      inboxes.push(client);

      client.send('git.diff', { sid: 's_missing1', scope: 'uncommitted', reqId: 'r-unknown' });
      const unknown = await client.waitFor((m) => m.t === 'error');
      expect(unknown.data).toMatchObject({ code: 'unknown_session', reqId: 'r-unknown' });

      client.send('git.diff', { sid, scope: 'branch', reqId: 'r-plain' });
      const notRepo = await client.waitFor((m) => m.t === 'error' && m.data.reqId === 'r-plain');
      expect(notRepo.data).toMatchObject({ code: 'not_a_repo' });
      await client.settle(100);
      expect(client.types()).not.toContain('panel.upsert');
    } finally {
      for (const inbox of inboxes) await inbox.close();
      await daemon.close();
    }
  });
});
