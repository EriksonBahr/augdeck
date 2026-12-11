import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { homePaths } from '@augdeck/shared';
import { log } from '../log.js';

/**
 * `${AUGDECK_HOME}/sessions/<sid>/snapshot.bin` (C5): the addon-serialize output of the last
 * screen, written tmp+rename so a crash mid-write cannot leave a half-parsed scrollback.
 */
export function writeSnapshot(home: string, sid: string, text: string): boolean {
  const path = homePaths(home).snapshotBin(sid);
  const tmp = `${path}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(tmp, text, 'utf8');
    renameSync(tmp, path);
    return true;
  } catch (err) {
    log.warn({ err, sid }, 'snapshot write failed');
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* the tmp file is already gone or unreachable */
    }
    return false;
  }
}

export function readSnapshot(home: string, sid: string): string | null {
  const path = homePaths(home).snapshotBin(sid);
  try {
    return existsSync(path) ? readFileSync(path, 'utf8') : null;
  } catch (err) {
    log.warn({ err, sid }, 'snapshot read failed');
    return null;
  }
}

/**
 * C5 policy 5: a closed session keeps its raw log under `${AUGDECK_HOME}/archive/<sid>/`.
 * Rotated generations travel with it; the live session directory goes away.
 */
export function archiveSession(home: string, sid: string): void {
  const paths = homePaths(home);
  const dir = paths.sessionDir(sid);
  if (!existsSync(dir)) return;
  const target = paths.archiveDir(sid);
  const logName = basename(paths.outputLog(sid));
  try {
    mkdirSync(target, { recursive: true });
    for (const entry of readdirSync(dir)) {
      if (!entry.startsWith(logName)) continue;
      renameSync(join(dir, entry), join(target, entry));
    }
    rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    log.warn({ err, sid }, 'session archive failed');
  }
}
