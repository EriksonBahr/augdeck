import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DAEMON_ENTRY, E2E_ROOT, UI_INDEX } from './env.js';
import { alive, commandOf, endAll, recorded, stillOurs } from './processes.js';

const RUNS_KEPT = 5;

/**
 * Checks the build is there, finishes what an interrupted run left running (only pids it recorded,
 * only while they still run the command they ran then), and opens this run's directory.
 */
export default async function globalSetup(): Promise<void> {
  for (const file of [DAEMON_ENTRY, UI_INDEX]) {
    if (!existsSync(file)) throw new Error(`${file} is missing: run \`pnpm -w build\` first`);
  }

  const runs = join(E2E_ROOT, 'runs');
  mkdirSync(runs, { recursive: true });
  const previous = readdirSync(runs)
    .map((name) => join(runs, name))
    .filter((dir) => statSync(dir).isDirectory())
    .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);

  // Scenario folders have fixed paths and are emptied on use: two runs at once would share them.
  for (const dir of previous) {
    const runner = Number(/-(\d+)$/.exec(dir)?.[1]);
    if (Number.isInteger(runner) && runner !== process.pid && alive(runner) && /node/.test(commandOf(runner))) {
      throw new Error(`another e2e run is in progress (runner pid ${runner}); wait for it to finish`);
    }
  }

  for (const dir of previous) {
    process.env['E2E_RUN_ROOT'] = dir;
    const left = new Map<number, string>();
    for (const entry of recorded()) {
      if (entry.stopped !== true && entry.command !== undefined) left.set(entry.pid, entry.command);
    }
    const ended = await endAll(stillOurs(left));
    if (ended.length > 0) console.warn(`[e2e] ended ${ended.length} process(es) left by ${dir}`);
  }
  for (const dir of previous.slice(0, Math.max(0, previous.length - RUNS_KEPT + 1))) {
    rmSync(dir, { recursive: true, force: true });
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const root = join(runs, `${stamp}-${process.pid}`);
  mkdirSync(root, { recursive: true });
  process.env['E2E_RUN_ROOT'] = root;
}
