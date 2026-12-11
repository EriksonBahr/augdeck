import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveAsset } from '../src/webui/index.js';

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'webui-'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'index.html'), '<!doctype html>');
  writeFileSync(join(root, 'assets', 'app-abc123.js'), 'console.log(1)');
  return root;
}

describe('resolveAsset', () => {
  const root = fixture();

  it('serves a file inside the build', () => {
    expect(resolveAsset(root, '/index.html')).toBe(join(root, 'index.html'));
    expect(resolveAsset(root, '/assets/app-abc123.js')).toBe(join(root, 'assets', 'app-abc123.js'));
  });

  it('refuses to climb out of the build', () => {
    for (const attempt of [
      '/../../../../etc/passwd',
      '/assets/../../../../etc/passwd',
      '/%2e%2e/%2e%2e/etc/passwd',
    ]) {
      expect(resolveAsset(root, attempt)).toBeNull();
    }
  });

  it('returns null for what does not exist, so the caller can fall back to the document', () => {
    expect(resolveAsset(root, '/sessions/abc')).toBeNull();
    expect(resolveAsset(root, '/assets/missing.js')).toBeNull();
  });

  it('never serves a directory as a file', () => {
    expect(resolveAsset(root, '/assets')).toBeNull();
  });
});
