import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listRecentCwds } from '../src/conversations/recent.js';

const dirs: string[] = [];
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = 1_800_000_000_000;

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** One project directory: `count` transcripts pointing at `cwd`, last touched `ageMs` ago. */
function project(projectsDir: string, slug: string, cwd: string, count: number, ageMs: number): void {
  const dir = join(projectsDir, slug);
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < count; i += 1) {
    const path = join(dir, `conv-${slug}-${i}.jsonl`);
    writeFileSync(path, `${JSON.stringify({ type: 'user', cwd })}\n`);
    const seconds = (NOW - ageMs - i * 1000) / 1000;
    utimesSync(path, seconds, seconds);
  }
}

describe('ranking the directories worked in', () => {
  it('weighs recency against count instead of trusting either alone', () => {
    const projects = temp('projects-');
    const old = temp('old-project-');
    const today = temp('today-project-');
    const scratch = temp('scratch-');
    project(projects, 'old', old, 76, 21 * DAY);
    project(projects, 'today', today, 29, 2 * HOUR);
    project(projects, 'scratch', scratch, 1, HOUR / 2);

    const ranked = listRecentCwds({ projectsDir: projects, now: NOW });

    // 29 uses today beat 76 from three weeks ago, and a single fresh scratch beats neither.
    expect(ranked.map((r) => r.cwd)).toEqual([today, old, scratch]);
    expect(ranked[0]).toMatchObject({ uses: 29 });
  });

  it('drops directories that no longer exist', () => {
    const projects = temp('projects-');
    const alive = temp('alive-');
    const gone = temp('gone-');
    project(projects, 'alive', alive, 1, HOUR);
    project(projects, 'gone', gone, 5, HOUR);
    rmSync(gone, { recursive: true, force: true });

    expect(listRecentCwds({ projectsDir: projects, now: NOW }).map((r) => r.cwd)).toEqual([alive]);
  });

  it('merges two slugs that decode to the same directory', () => {
    const projects = temp('projects-');
    const shared = temp('shared-');
    project(projects, 'first', shared, 2, HOUR);
    project(projects, 'second', shared, 3, DAY);

    const ranked = listRecentCwds({ projectsDir: projects, now: NOW });
    expect(ranked).toHaveLength(1);
    expect(ranked[0]).toMatchObject({ cwd: shared, uses: 5 });
  });

  it('honours the limit and stays quiet when there is nothing to read', () => {
    const projects = temp('projects-');
    for (const n of [1, 2, 3]) project(projects, `p${n}`, temp(`p${n}-`), n, HOUR);

    expect(listRecentCwds({ projectsDir: projects, now: NOW, limit: 2 })).toHaveLength(2);
    expect(listRecentCwds({ projectsDir: '/no/such/dir' })).toEqual([]);
    expect(listRecentCwds({ projectsDir: temp('empty-') })).toEqual([]);
  });

  it('ignores a project whose transcripts say nothing usable', () => {
    const projects = temp('projects-');
    const dir = join(projects, 'broken');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'a.jsonl'), '{not json\n{"cwd": 12}\n');
    writeFileSync(join(dir, 'b.txt'), 'not a transcript\n');

    expect(listRecentCwds({ projectsDir: projects, now: NOW })).toEqual([]);
  });
});
