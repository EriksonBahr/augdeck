import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { assertPort, runRoot } from './env.js';

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function commandOf(pid: number): string {
  try {
    return execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

export interface Proc {
  pid: number;
  ppid: number;
  command: string;
}

function table(): Proc[] {
  let out: string;
  try {
    out = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  } catch {
    return [];
  }
  const procs: Proc[] = [];
  for (const line of out.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (match === null) continue;
    procs.push({ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] ?? '' });
  }
  return procs;
}

/** Every process below `root`, from one `ps` snapshot. */
export function tree(root: number): Proc[] {
  const procs = table();
  const children = new Map<number, Proc[]>();
  for (const proc of procs) {
    const list = children.get(proc.ppid) ?? [];
    list.push(proc);
    children.set(proc.ppid, list);
  }
  const out: Proc[] = [];
  const queue = [...(children.get(root) ?? [])];
  while (queue.length > 0) {
    const proc = queue.shift() as Proc;
    out.push(proc);
    queue.push(...(children.get(proc.pid) ?? []));
  }
  return out;
}

export function descendants(root: number): number[] {
  return tree(root).map((proc) => proc.pid);
}

/** A pid is only ours while it still runs the command it ran when we saw it: pids get reused. */
export function stillOurs(seen: ReadonlyMap<number, string>): number[] {
  const now = new Map(table().map((proc) => [proc.pid, proc.command]));
  return [...seen].filter(([pid, command]) => now.get(pid) === command).map(([pid]) => pid);
}

export async function waitGone(pid: number, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (!alive(pid)) return true;
    await delay(100);
  }
  return !alive(pid);
}

function signal(pid: number, sig: NodeJS.Signals): void {
  try {
    process.kill(pid, sig);
  } catch {
    // already gone
  }
}

export interface StopReport {
  pid: number;
  how: 'graceful' | 'second-signal' | 'killed' | 'absent';
  /** Descendants still running after the daemon was gone, ended here by pid. */
  leftovers: number[];
}

/**
 * A daemon with a session mid-turn can need a second SIGTERM before it exits; past that it is
 * killed. Its descendants are snapshotted first, because once it is gone they are no longer
 * findable as its children, and every one still alive is ended by pid.
 */
export async function stopTree(pid: number): Promise<StopReport> {
  if (!alive(pid)) return { pid, how: 'absent', leftovers: [] };
  const seen = new Map(tree(pid).map((proc) => [proc.pid, proc.command]));
  let how: StopReport['how'] = 'graceful';
  signal(pid, 'SIGTERM');
  if (!(await waitGone(pid, 8_000))) {
    how = 'second-signal';
    signal(pid, 'SIGTERM');
    if (!(await waitGone(pid, 5_000))) {
      how = 'killed';
      signal(pid, 'SIGKILL');
      await waitGone(pid, 3_000);
    }
  }
  const leftovers = await endAll(stillOurs(seen));
  return { pid, how, leftovers };
}

/** Returns the pids that needed a signal from us. */
export async function endAll(pids: readonly number[]): Promise<number[]> {
  const living = pids.filter(alive);
  for (const pid of living) signal(pid, 'SIGTERM');
  for (const pid of living) {
    if (!(await waitGone(pid, 3_000))) signal(pid, 'SIGKILL');
  }
  for (const pid of living) await waitGone(pid, 2_000);
  return living;
}

export function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

export async function waitPortFree(port: number, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (!(await listening(port))) return true;
    await delay(100);
  }
  return !(await listening(port));
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (address === null || typeof address === 'string') {
          reject(new Error('no port'));
          return;
        }
        try {
          assertPort(address.port);
          resolve(address.port);
        } catch (err) {
          reject(err);
        }
      });
    });
  });
}

/** One line per process we start or see under ours, so the global teardown can finish what a crash left. */
export interface PidRecord {
  pid: number;
  role: 'daemon' | 'child' | 'desktop';
  command?: string;
  port?: number;
  home?: string;
  stopped?: boolean;
}

function registry(): string {
  return join(runRoot(), 'pids.jsonl');
}

export function record(entry: PidRecord): void {
  appendFileSync(registry(), `${JSON.stringify(entry)}\n`);
}

export function recorded(): PidRecord[] {
  const file = registry();
  if (!existsSync(file)) return [];
  const byPid = new Map<number, PidRecord>();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.trim().length === 0) continue;
    const entry = JSON.parse(line) as PidRecord;
    byPid.set(entry.pid, { ...byPid.get(entry.pid), ...entry });
  }
  return [...byPid.values()];
}
