import type { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { utilityProcess } from 'electron';
import { isHealthy } from './policy.js';

const START_TIMEOUT_MS = 30_000;
const STOP_GRACE_MS = 5_000;
const KILL_WAIT_MS = 2_000;

export async function healthy(origin: string): Promise<boolean> {
  try {
    const res = await fetch(`${origin}/healthz`, { signal: AbortSignal.timeout(1_000) });
    return res.ok && isHealthy(await res.json());
  } catch {
    return false;
  }
}

export interface OwnedDaemon {
  readonly pid: number | undefined;
  alive(): boolean;
  /** Graceful first; forced once the grace is over. */
  stop(): Promise<'graceful' | 'forced'>;
  onExit(fn: (code: number) => void): void;
}

export interface StartSpec {
  host: string;
  entry: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  origin: string;
  log: Writable;
}

function within(promise: Promise<unknown>, ms: number): Promise<boolean> {
  return Promise.race([promise.then(() => true), sleep(ms).then(() => false)]);
}

/** Resolves once `/healthz` answers; rejects if the child dies or stays silent first. */
export async function startDaemon(spec: StartSpec): Promise<OwnedDaemon> {
  const child = utilityProcess.fork(spec.host, [spec.entry], {
    cwd: spec.cwd,
    env: spec.env,
    stdio: 'pipe',
    serviceName: 'augdeckd',
  });
  child.stdout?.pipe(spec.log, { end: false });
  child.stderr?.pipe(spec.log, { end: false });

  let exitCode: number | null = null;
  const exitListeners: Array<(code: number) => void> = [];
  const exited = new Promise<void>((resolve) => {
    child.once('exit', (code) => {
      exitCode = code;
      for (const fn of exitListeners) fn(code);
      resolve();
    });
  });
  const pid = await new Promise<number | undefined>((resolve) => {
    child.once('spawn', () => resolve(child.pid));
    void exited.then(() => resolve(undefined));
  });

  const force = async (): Promise<void> => {
    if (exitCode !== null) return;
    if (pid !== undefined) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
    await within(exited, KILL_WAIT_MS);
  };

  const handle: OwnedDaemon = {
    pid,
    alive: () => exitCode === null,
    async stop() {
      if (exitCode !== null) return 'graceful';
      child.postMessage('stop');
      if (await within(exited, STOP_GRACE_MS)) return 'graceful';
      await force();
      return 'forced';
    },
    onExit: (fn) => exitListeners.push(fn),
  };

  const deadline = Date.now() + START_TIMEOUT_MS;
  while (exitCode === null) {
    if (await healthy(spec.origin)) return handle;
    if (Date.now() > deadline) {
      await force();
      throw new Error(`no answer from ${spec.origin}/healthz after ${START_TIMEOUT_MS / 1000}s`);
    }
    await sleep(100);
  }
  throw new Error(`the daemon exited with code ${String(exitCode)}`);
}
