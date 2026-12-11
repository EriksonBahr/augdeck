import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ENV_KEYS, legacyHome, resolveAugdeckHome } from '@augdeck/shared';
import { log as daemonLog, type Logger } from './log.js';

export interface PinHomeOptions {
  env?: Record<string, string | undefined>;
  exists?: (path: string) => boolean;
  log?: Pick<Logger, 'info'>;
}

/**
 * Resolves the home once (C5) and states it in `AUGDECK_HOME`, so every later reader in this
 * process and every child it spawns agrees on it. Must run before anything opens `state.db`.
 */
export function pinHome(options: PinHomeOptions = {}): string {
  const env = options.env ?? process.env;
  const home = resolveAugdeckHome(env, options.exists ?? existsSync);
  env[ENV_KEYS.home] = home;
  if (resolve(home) === resolve(legacyHome(env))) {
    (options.log ?? daemonLog).info({ home }, `legacy home in use: ${home}`);
  }
  return home;
}
