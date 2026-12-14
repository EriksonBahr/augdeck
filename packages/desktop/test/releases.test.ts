import { PROJECT_REPO } from '@augdeck/shared';
import { describe, expect, it } from 'vitest';
import { navigationVerdict } from '../src/policy.js';
import { compareVersions, newerRelease } from '../src/releases.js';

const REPO = 'EriksonBahr/augdeck';

function release(tag: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { tag_name: tag, draft: false, prerelease: true, html_url: `https://github.com/${REPO}/releases/tag/${String(tag)}`, ...extra };
}

describe('compareVersions', () => {
  it('orders by major, minor and patch as numbers, with or without the v', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBe(1);
    expect(compareVersions('v0.9.0', '0.9.0')).toBe(0);
    expect(compareVersions('0.9.0', 'v0.9.1')).toBe(-1);
    expect(compareVersions('1.0.0', '0.99.99')).toBe(1);
  });

  it('puts a pre-release below its release and orders its identifiers by semver', () => {
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBe(-1);
    expect(compareVersions('1.0.0-beta.2', '1.0.0-beta.10')).toBe(-1);
    expect(compareVersions('1.0.0-alpha', '1.0.0-alpha.1')).toBe(-1);
    expect(compareVersions('1.0.0-1', '1.0.0-alpha')).toBe(-1);
    expect(compareVersions('1.0.0-rc.1', '1.0.0-beta.9')).toBe(1);
    expect(compareVersions('1.0.0+build.5', '1.0.0')).toBe(0);
  });

  it('refuses what is not a version', () => {
    for (const bad of ['', 'latest', '1.0', 'v1.0.0.0', '1.0.0 ', 'nightly-2026']) {
      expect(compareVersions(bad, '1.0.0')).toBeNull();
    }
  });
});

describe('newerRelease', () => {
  it('finds the newest pre-release in the list as GitHub returns it', () => {
    const body = [release('v0.9.0'), release('v0.8.0'), release('v0.7.0')];
    expect(newerRelease(body, '0.8.0', REPO)).toEqual({
      version: '0.9.0',
      url: `https://github.com/${REPO}/releases/tag/v0.9.0`,
    });
  });

  it('counts only a strictly newer release', () => {
    const body = [release('v0.9.0'), release('v0.8.0')];
    expect(newerRelease(body, '0.9.0', REPO)).toBeNull();
    expect(newerRelease(body, '0.10.0', REPO)).toBeNull();
  });

  it('picks by version, not by the order of the list', () => {
    const body = [release('v0.9.1'), release('v0.10.0'), release('v0.9.2')];
    expect(newerRelease(body, '0.9.0', REPO)?.version).toBe('0.10.0');
  });

  it('skips drafts, tags that are not versions and malformed entries', () => {
    const body = [
      release('v2.0.0', { draft: true }),
      release('nightly'),
      release(42),
      null,
      'v3.0.0',
      {},
      release('v0.9.1'),
    ];
    expect(newerRelease(body, '0.9.0', REPO)?.version).toBe('0.9.1');
  });

  it('builds the page URL from the repository, never from the response', () => {
    const body = [release('v1.0.0', { html_url: 'https://evil.example/download' })];
    const found = newerRelease(body, '0.9.0', REPO);
    expect(found?.url).toBe(`https://github.com/${REPO}/releases/tag/v1.0.0`);
  });

  it('opens in the system browser, under the project repository releases', () => {
    const found = newerRelease([release('v1.0.0')], '0.9.0', PROJECT_REPO);
    expect(found?.url.startsWith(`https://github.com/${PROJECT_REPO}/releases/`)).toBe(true);
    expect(navigationVerdict(found?.url ?? '', 'http://127.0.0.1:47123')).toBe('external');
  });

  it('answers nothing for a body that is not a release list', () => {
    for (const body of [null, {}, 'v1.0.0', { message: 'API rate limit exceeded' }, []]) {
      expect(newerRelease(body, '0.9.0', REPO)).toBeNull();
    }
  });
});
