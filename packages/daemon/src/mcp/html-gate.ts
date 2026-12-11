import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { augdeckHome, homePaths } from '@augdeck/shared';
import { log } from '../log.js';

/** C3: `ui_panel_upsert` refuses an `html` payload larger than this instead of truncating it. */
export const HTML_MAX_BYTES = 512 * 1024;

const HTML_ENABLED_DEFAULT = true;

const configSchema = z.object({
  panels: z.object({ html: z.boolean().optional() }).optional(),
});

/**
 * `panels.html` in `${AUGDECK_HOME}/config.json`, read per call so the operator can revoke the
 * kind without a restart. Anything missing or unusable keeps the default: config is a
 * preference, not a dependency.
 */
export function isHtmlEnabled(home: string = augdeckHome()): boolean {
  const path = homePaths(home).config;
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      log.warn({ err, path }, 'config.json unreadable');
    }
    return HTML_ENABLED_DEFAULT;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    log.warn({ err, path }, 'config.json is not valid json');
    return HTML_ENABLED_DEFAULT;
  }
  const config = configSchema.safeParse(parsed);
  if (!config.success) {
    log.warn({ path, issues: config.error.issues }, 'config.json panels.html ignored');
    return HTML_ENABLED_DEFAULT;
  }
  return config.data.panels?.html ?? HTML_ENABLED_DEFAULT;
}
