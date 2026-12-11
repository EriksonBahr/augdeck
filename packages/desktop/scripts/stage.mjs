// Assembles what the app ships in its resources: the built daemon, UI and plugin in the repo
// layout the daemon resolves itself against (`packages/daemon`, `packages/ui/dist`, `plugin`).
// Nothing is recompiled: the daemon runs on Electron's
// Node, so every native module it ships must be N-API, and the stage refuses one that does not
// load there.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(desktop, '..', '..');
const stage = join(desktop, 'dist', 'stage', 'augdeck');
const daemon = join(stage, 'packages', 'daemon');

rmSync(stage, { recursive: true, force: true });
mkdirSync(join(stage, 'packages', 'ui'), { recursive: true });

// Hoisted: a real-file tree with no symlinks into this machine's pnpm store.
execFileSync(
  'pnpm',
  ['--filter', '@augdeck/daemon', 'deploy', '--prod', '--config.node-linker=hoisted', daemon],
  { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' },
);
rmSync(join(daemon, 'src'), { recursive: true, force: true });
rmSync(join(daemon, 'test'), { recursive: true, force: true });
cpSync(join(root, 'packages', 'ui', 'dist'), join(stage, 'packages', 'ui', 'dist'), { recursive: true });
cpSync(join(root, 'plugin'), join(stage, 'plugin'), { recursive: true });
execFileSync(process.execPath, [join(root, 'scripts', 'fix-node-pty.mjs'), stage], { stdio: 'inherit' });

const electron = createRequire(import.meta.url)('electron');
const probe = "new (require('better-sqlite3'))(':memory:').close(); require('node-pty');";
try {
  execFileSync(electron, ['-e', probe], {
    cwd: daemon,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'inherit',
  });
} catch {
  console.error('stage: a native module of the daemon does not load under Electron (it must be N-API)');
  process.exit(1);
}
console.log(`stage: ${stage}`);
