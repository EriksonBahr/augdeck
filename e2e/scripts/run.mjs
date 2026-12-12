#!/usr/bin/env node
// pnpm e2e [--tags "<expression>"] [--desktop] [playwright options...]
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { E2E_DIR, problems } from './tags.mjs';

const BDDGEN = join(E2E_DIR, 'node_modules', 'playwright-bdd', 'dist', 'cli', 'index.js');
const PLAYWRIGHT = join(E2E_DIR, 'node_modules', '@playwright', 'test', 'cli.js');

const args = process.argv.slice(2);
let tags = null;
let desktop = false;
const rest = [];
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--tags') tags = args[++i] ?? null;
  else if (arg.startsWith('--tags=')) tags = arg.slice('--tags='.length);
  else if (arg === '--desktop') desktop = true;
  else if (arg !== '--') rest.push(arg);
}
if (tags !== null && tags.trim().length === 0) {
  console.error('--tags needs an expression, e.g. --tags "@panels and not @journey"');
  process.exit(2);
}

const found = problems();
if (found.length > 0) {
  for (const problem of found) console.error(`tags: ${problem}`);
  process.exit(1);
}

const scope = desktop ? '@desktop' : 'not @desktop';
const expression = tags === null ? scope : `(${tags}) and ${scope}`;

function run(script, argv) {
  const result = spawnSync(process.execPath, [script, ...argv], { cwd: E2E_DIR, stdio: 'inherit', env: process.env });
  return result.status ?? 1;
}

console.log(`e2e: ${expression}`);
const generated = run(BDDGEN, ['--tags', expression]);
if (generated !== 0) process.exit(generated);
process.exit(run(PLAYWRIGHT, ['test', '--project', desktop ? 'desktop' : 'browser', ...rest]));
