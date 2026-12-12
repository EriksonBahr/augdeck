import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runRoot } from './env.js';
import { endAll, listening, recorded, stillOurs } from './processes.js';
import { removeWorkspaces } from './workspaces.js';

/** The last line of defence: nothing this run started may outlive it, nor keep a port. */
export default async function globalTeardown(): Promise<void> {
  const entries = recorded();
  const left = new Map<number, string>();
  for (const entry of entries) {
    if (entry.stopped !== true && entry.command !== undefined) left.set(entry.pid, entry.command);
  }
  const ended = await endAll(stillOurs(left));
  const ports = [...new Set(entries.map((entry) => entry.port).filter((port): port is number => port !== undefined))];
  const busy: number[] = [];
  for (const port of ports) if (await listening(port)) busy.push(port);
  removeWorkspaces();

  const summary = { processes: left.size, endedAtTeardown: ended, ports, stillListening: busy };
  writeFileSync(join(runRoot(), 'teardown.json'), JSON.stringify(summary, null, 2));
  if (ended.length > 0) console.warn(`[e2e] teardown ended ${ended.length} leftover process(es): ${ended.join(', ')}`);
  if (busy.length > 0) throw new Error(`[e2e] ports still listening after the run: ${busy.join(', ')}`);
}
