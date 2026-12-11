import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { homePaths } from '@augdeck/shared';
import { HTML_MAX_BYTES, isHtmlEnabled } from '../src/mcp/html-gate.js';

let home: string;

function writeConfig(config: string): void {
  writeFileSync(homePaths(home).config, config);
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'augdeck-html-'));
});

describe('html gate', () => {
  it('is on without any config', () => {
    expect(isHtmlEnabled(home)).toBe(true);
  });

  it('lets the operator revoke the kind', () => {
    writeConfig(JSON.stringify({ panels: { html: false } }));
    expect(isHtmlEnabled(home)).toBe(false);
  });

  it('re-reads the file, so a change needs no restart', () => {
    writeConfig(JSON.stringify({ panels: { html: false } }));
    expect(isHtmlEnabled(home)).toBe(false);
    writeConfig(JSON.stringify({ panels: { html: true } }));
    expect(isHtmlEnabled(home)).toBe(true);
  });

  it('keeps the default when the config is unusable', () => {
    writeConfig('{ not json');
    expect(isHtmlEnabled(home)).toBe(true);
    writeConfig(JSON.stringify({ panels: { html: 'sure' } }));
    expect(isHtmlEnabled(home)).toBe(true);
    writeConfig(JSON.stringify({ parking: { idleMinutes: 5 } }));
    expect(isHtmlEnabled(home)).toBe(true);
  });

  it('caps the payload at the C3 limit', () => {
    expect(HTML_MAX_BYTES).toBe(512 * 1024);
  });
});
