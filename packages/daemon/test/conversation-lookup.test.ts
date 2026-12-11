import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveConversationCwd } from '../src/conversations/resolve.js';

const dirs: string[] = [];
function projects(): string {
  const root = mkdtempSync(join(tmpdir(), 'claude-projects-'));
  dirs.push(root);
  return root;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function transcript(projectsDir: string, slug: string, id: string, lines: string[]): void {
  mkdirSync(join(projectsDir, slug), { recursive: true });
  writeFileSync(join(projectsDir, slug, `${id}.jsonl`), `${lines.join('\n')}\n`);
}

describe('finding where a conversation lives', () => {
  it('reads the cwd the conversation recorded, not the directory slug', () => {
    const root = projects();
    const real = mkdtempSync(join(tmpdir(), 'repo-with-dashes-'));
    dirs.push(real);
    // The slug is ambiguous once a directory name contains dashes; the recorded cwd is not.
    transcript(root, '-tmp-repo-with-dashes', 'conv-1', [
      JSON.stringify({ sessionId: 'conv-1' }),
      JSON.stringify({ type: 'user', cwd: real }),
    ]);

    expect(resolveConversationCwd('conv-1', { projectsDir: root })).toBe(real);
  });

  it('gives up quietly on anything unexpected', () => {
    const root = projects();
    transcript(root, 'a', 'conv-gone', [
      JSON.stringify({ type: 'user', cwd: '/definitely/not/here' }),
    ]);
    transcript(root, 'a', 'conv-broken', ['{not json', '{"cwd": 12}']);

    expect(resolveConversationCwd('conv-gone', { projectsDir: root })).toBeNull();
    expect(resolveConversationCwd('conv-broken', { projectsDir: root })).toBeNull();
    expect(resolveConversationCwd('missing', { projectsDir: root })).toBeNull();
    expect(resolveConversationCwd('../escape', { projectsDir: root })).toBeNull();
    expect(resolveConversationCwd('x', { projectsDir: '/no/such/dir' })).toBeNull();
  });

  it('finds the projects dir from USERPROFILE when HOME is unset', () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'winhome-'));
    dirs.push(fakeHome);
    const real = mkdtempSync(join(tmpdir(), 'repo-'));
    dirs.push(real);
    transcript(join(fakeHome, '.claude', 'projects'), 'slug', 'conv-win', [
      JSON.stringify({ type: 'user', cwd: real }),
    ]);

    vi.stubEnv('HOME', undefined);
    vi.stubEnv('USERPROFILE', fakeHome);
    try {
      expect(resolveConversationCwd('conv-win')).toBe(real);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
