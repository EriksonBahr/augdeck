import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { WORKSPACES_ROOT, assertHome } from './env.js';

/**
 * A project folder the operator opens a session in. Its path is stable across runs (see
 * `WORKSPACES_ROOT`); its contents are not, so every scenario starts from an empty folder.
 */
export function workspace(name: string, options: { askBeforeTools?: boolean } = {}): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`workspace names are lowercase slugs: ${name}`);
  const dir = join(WORKSPACES_ROOT, name);
  assertHome(dir);
  if (existsSync(dir)) {
    for (const entry of readdirSync(dir)) rmSync(join(dir, entry), { recursive: true, force: true });
  } else {
    mkdirSync(dir, { recursive: true });
  }
  if (options.askBeforeTools === true) {
    // The project's settings outrank the operator's own (an auto mode would approve a harmless command).
    mkdirSync(join(dir, '.claude'), { recursive: true });
    writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
  }
  return dir;
}

export function removeWorkspaces(): void {
  if (!existsSync(WORKSPACES_ROOT)) return;
  for (const entry of readdirSync(WORKSPACES_ROOT)) {
    rmSync(join(WORKSPACES_ROOT, entry), { recursive: true, force: true });
  }
}
