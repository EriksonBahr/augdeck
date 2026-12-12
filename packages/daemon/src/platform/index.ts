import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const isWindows = (platform: string = process.platform): boolean => platform === 'win32';

/** `-NoProfile`: a profile that prints a banner would land in stdout as if the script wrote it. */
export const POWERSHELL = {
  command: 'powershell.exe',
  args: ['-NoProfile', '-NonInteractive', '-Command'],
} as const;

/** `pid`, `ppid`, `rss` in KiB and `etime` -- the four columns the tree walk needs. */
export const PS_ARGS = ['-Ao', 'pid=,ppid=,rss=,etime='] as const;

/**
 * Windows has no `ps`. `Get-CimInstance Win32_Process` carries the same four facts, and CSV keeps
 * the parser a split instead of a PowerShell object graph. `WorkingSetSize` is the closest analogue
 * to RSS; it is bytes, so it is divided down to the KiB the unix parser already speaks.
 */
export const WIN_PS_SCRIPT =
  'Get-CimInstance Win32_Process | ForEach-Object { ' +
  '"{0},{1},{2},{3}" -f $_.ProcessId, $_.ParentProcessId, ' +
  '[int]($_.WorkingSetSize/1KB), ' +
  '[int](((Get-Date) - $_.CreationDate).TotalSeconds) }';

export async function processTable(platform = process.platform): Promise<string> {
  if (isWindows(platform)) {
    const { stdout } = await run(POWERSHELL.command, [...POWERSHELL.args, WIN_PS_SCRIPT], {
      maxBuffer: 16 * 1024 * 1024,
    });
    return stdout;
  }
  const { stdout } = await run('ps', [...PS_ARGS], { maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

export interface PsRow {
  pid: number;
  ppid: number;
  rssBytes: number;
  uptimeS: number;
}

export interface TreeStats {
  rssBytes: number;
  procCount: number;
  uptimeS: number;
}

/** One table per walk, not one per session: it already carries every tree. */
export async function readPsTable(): Promise<PsRow[]> {
  return parsePs(await processTable());
}

const SECONDS_PER = [1, 60, 3600] as const;
const DAY_SECONDS = 86_400;

/** Windows reports uptime already in seconds; only the shape has to be defended. */
function asSeconds(raw: string): number | null {
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;
}

/**
 * `etime` as both BSD and procps print it: `[[DD-]HH:]MM:SS`. Returns null for anything else so
 * a single unreadable row never poisons the sum.
 */
export function parseEtime(raw: string): number | null {
  const dash = raw.indexOf('-');
  const days = dash === -1 ? 0 : Number(raw.slice(0, dash));
  const clock = dash === -1 ? raw : raw.slice(dash + 1);
  if (!Number.isInteger(days) || days < 0) return null;

  const parts = clock.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  let seconds = 0;
  for (const [index, part] of [...parts].reverse().entries()) {
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0) return null;
    seconds += value * (SECONDS_PER[index] as number);
  }
  return days * DAY_SECONDS + seconds;
}

/**
 * Output of `processTable`: four whitespace-separated columns, `rss` in KiB. The Windows branch
 * emits the same four as CSV with the uptime already in seconds, so both land here and the tree
 * walk stays one implementation.
 */
export function parsePs(stdout: string): PsRow[] {
  const rows: PsRow[] = [];
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    const csv = trimmed.includes(',');
    const fields = csv ? trimmed.split(',') : trimmed.split(/\s+/);
    if (fields.length !== 4) continue;
    const [pid, ppid, rssKb, etime] = fields as [string, string, string, string];
    const uptimeS = csv ? asSeconds(etime) : parseEtime(etime);
    const parsed = {
      pid: Number(pid),
      ppid: Number(ppid),
      rssBytes: Number(rssKb) * 1024,
      uptimeS: uptimeS ?? 0,
    };
    if (uptimeS === null) continue;
    if (!Number.isInteger(parsed.pid) || !Number.isInteger(parsed.ppid)) continue;
    if (!Number.isFinite(parsed.rssBytes) || parsed.rssBytes < 0) continue;
    rows.push(parsed);
  }
  return rows;
}

/**
 * Whole subtree rooted at `rootPid`, root included: a session's RSS is the PTY process plus every
 * descendant, which is what makes stdio MCP servers count. `null` when the root is already gone.
 * `visited` also guards against a ppid cycle after pid reuse.
 */
export function treeStats(rows: readonly PsRow[], rootPid: number): TreeStats | null {
  const byPid = new Map<number, PsRow>();
  const children = new Map<number, PsRow[]>();
  for (const row of rows) {
    byPid.set(row.pid, row);
    const siblings = children.get(row.ppid);
    if (siblings) siblings.push(row);
    else children.set(row.ppid, [row]);
  }

  const root = byPid.get(rootPid);
  if (root === undefined) return null;

  const visited = new Set<number>([rootPid]);
  const queue: PsRow[] = [root];
  let rssBytes = 0;
  let procCount = 0;
  while (queue.length > 0) {
    const row = queue.pop() as PsRow;
    rssBytes += row.rssBytes;
    procCount += 1;
    for (const child of children.get(row.pid) ?? []) {
      if (visited.has(child.pid)) continue;
      visited.add(child.pid);
      queue.push(child);
    }
  }

  return { rssBytes, procCount, uptimeS: root.uptimeS };
}

/**
 * Killing a tree. Unix signals reach the process group, so the pty kill is enough; on Windows a
 * signal is emulated and never descends, which is how a parked session would keep its grandchildren
 * alive and give no RAM back.
 */
export async function killTree(pid: number, platform = process.platform): Promise<boolean> {
  if (!isWindows(platform)) return false;
  try {
    await run('taskkill.exe', ['/PID', String(pid), '/T', '/F']);
    return true;
  } catch {
    // Already gone, or never ours: the caller still has its own signal path.
    return false;
  }
}

/** The slice of node-pty's `IPty` that ending it needs. */
export interface PtyProcess {
  readonly pid: number;
  kill(signal?: string): void;
}

/**
 * Ends a pty child. node-pty on Windows throws on any signal name, and its own kill reaches only
 * the processes attached to the console, so there the tree goes first, while its root still has a
 * pid, and the console closes after. Windows has no graceful step: every end is final.
 */
export async function endPty(
  pty: PtyProcess,
  signal: NodeJS.Signals,
  platform: NodeJS.Platform = process.platform,
  tree: (pid: number, platform: NodeJS.Platform) => Promise<boolean> = killTree,
): Promise<void> {
  if (!isWindows(platform)) {
    pty.kill(signal);
    return;
  }
  await tree(pty.pid, platform);
  pty.kill();
}

export interface PipedRun {
  /** null when the program never ran, or was killed. */
  code: number | null;
  /** The program is not installed, or `cwd` does not exist. */
  missing: boolean;
  timedOut: boolean;
  /** At most `STDERR_KEEP` bytes: only its first line is ever shown. */
  stderr: string;
}

const STDERR_KEEP = 8 * 1024;

/**
 * Runs a program without a shell, every argument one argv entry, and streams its stdout. Killed,
 * not asked, when `timeoutMs` runs out.
 */
export function runPiped(
  file: string,
  args: readonly string[],
  options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    timeoutMs: number;
    input?: string;
    onStdout(chunk: Buffer): void;
  },
): Promise<PipedRun> {
  return new Promise((resolve) => {
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const done = (run: PipedRun): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(run);
    };
    const child = spawn(file, [...args], {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, Math.max(0, options.timeoutMs));
    child.stdout.on('data', (chunk: Buffer) => {
      if (!settled) options.onStdout(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < STDERR_KEEP) stderr += chunk.toString('utf8');
    });
    child.on('error', (err: NodeJS.ErrnoException) => {
      done({ code: null, missing: err.code === 'ENOENT', timedOut, stderr });
    });
    child.on('close', (code) => {
      done({ code, missing: false, timedOut, stderr: stderr.slice(0, STDERR_KEEP) });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(options.input ?? '');
  });
}
