import { readFileSync } from 'node:fs';
import { homePaths } from '@augdeck/shared';
import { log } from '../log.js';

/**
 * `${AUGDECK_HOME}/keybindings.json` (C6) as `hello.keybindings` (C1 1.2.0): the raw object,
 * `null` when the file is missing or unusable. The UI owns the schema, so nothing is dropped
 * here beyond what cannot be an object at all.
 */
export function readKeybindings(home: string): Record<string, unknown> | null {
  const path = homePaths(home).keybindings;
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      log.warn({ err, path }, 'keybindings.json unreadable');
    }
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    log.warn({ err, path }, 'keybindings.json is not valid json');
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    log.warn({ path }, 'keybindings.json is not an object');
    return null;
  }
  return parsed as Record<string, unknown>;
}
