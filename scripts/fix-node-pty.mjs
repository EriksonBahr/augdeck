// node-pty ships prebuilds/<platform>/spawn-helper without the execute bit, so every
// pty spawn dies with "posix_spawnp failed". Re-applied after every install.
import { chmodSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// The desktop stage copies the daemon, and pnpm's copy is not guaranteed to keep the execute bit,
// so the stage runs this too -- not only `pnpm install`.
const base = process.argv[2] ?? process.cwd();
const roots = [
  join(base, 'node_modules', '.pnpm'),
  join(base, 'node_modules'),
  join(base, 'packages', 'daemon', 'node_modules', '.pnpm'),
  join(base, 'packages', 'daemon', 'node_modules'),
];

let fixed = 0;

function fixPrebuilds(nodePtyDir) {
  const prebuilds = join(nodePtyDir, 'prebuilds');
  if (!existsSync(prebuilds)) return;
  for (const platform of readdirSync(prebuilds)) {
    const helper = join(prebuilds, platform, 'spawn-helper');
    if (!existsSync(helper)) continue;
    const mode = statSync(helper).mode;
    if (mode & 0o111) continue;
    chmodSync(helper, 0o755);
    fixed += 1;
  }
}

for (const root of roots) {
  if (!existsSync(root)) continue;
  for (const entry of readdirSync(root)) {
    if (entry === 'node-pty') {
      fixPrebuilds(join(root, entry));
      continue;
    }
    if (!entry.startsWith('node-pty@')) continue;
    fixPrebuilds(join(root, entry, 'node_modules', 'node-pty'));
  }
}

if (fixed > 0) console.log(`fix-node-pty: made ${fixed} spawn-helper(s) executable`);
