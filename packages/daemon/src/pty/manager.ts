import { EventEmitter } from 'node:events';
import { statSync } from 'node:fs';
import { basename, delimiter, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn as spawnPty } from 'node-pty';
import {
  ENV_KEYS,
  PTY_DEFAULT_COLS,
  PTY_DEFAULT_ROWS,
  augdeckCmd,
  augdeckHome,
  augdeckPort,
  homePaths,
  skipPermissions,
} from '@augdeck/shared';
import { log } from '../log.js';
import { endPty } from '../platform/index.js';
import { Mirror } from './mirror.js';
import { OutputLog } from './output-log.js';
import type { IDisposable, IEvent, IPty } from 'node-pty';
import type { PtyLike, PtySpec } from '../seams.js';

export type { PtySpec } from '../seams.js';

export interface PtyManagerOptions {
  /** AUGDECK_HOME override; sessions/<sid>/output.log hangs from it. */
  home?: string;
  /** AUGDECK_CMD override. */
  command?: string;
  /** Base env inherited by every child. */
  env?: NodeJS.ProcessEnv;
  /** `--plugin-dir` argument; passed only to `claude` and only when the dir exists. `null` disables it. */
  pluginDir?: string | null;
  /** Which OS the kill path speaks to. */
  platform?: NodeJS.Platform;
}

export interface PtyManagerEvents {
  data: [sid: string, chunk: Uint8Array];
  exit: [sid: string, code: number];
}

/** Exit code reported when the child never started. */
const SPAWN_FAILED = -1;

/**
 * Markers identifying the claude process that launched augdeckd. Inheriting them makes every
 * spawned session believe it is a nested child, which turns transcript saving off — and without
 * a transcript there is nothing for `--resume` to reattach to.
 */
const PARENT_SESSION_ENV = [
  'CLAUDECODE',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_PID',
] as const;

const MAX_DIM = 10_000;

interface Entry {
  readonly sid: string;
  readonly mirror: Mirror;
  readonly outputLog: OutputLog;
  readonly listeners: IDisposable[];
  pty: IPty | null;
}

/**
 * One PTY per session, mirrored into a headless xterm and appended to disk.
 * Knows nothing about WS: F03 consumes `onData`/`onExit` and `snapshot`.
 */
export class PtyManager extends EventEmitter<PtyManagerEvents> implements PtyLike {
  private readonly entries = new Map<string, Entry>();
  private readonly env: NodeJS.ProcessEnv;
  private readonly home: string;
  private readonly command: string;
  /** What node-pty is handed: see `resolveExecutable`. */
  private readonly executable: string;
  private readonly pluginDir: string | null;
  private readonly isClaude: boolean;
  private readonly platform: NodeJS.Platform;

  constructor(options: PtyManagerOptions = {}) {
    super();
    this.platform = options.platform ?? process.platform;
    this.env = options.env ?? process.env;
    this.home = options.home ?? augdeckHome(this.env);
    this.command = options.command ?? augdeckCmd(this.env);
    this.executable = resolveExecutable(this.command, this.env);
    this.isClaude = stem(this.command) === 'claude';
    this.pluginDir = this.resolvePluginDir(options.pluginDir);
  }

  /** The flag is claude-only: AUGDECK_CMD points at a plain shell in dev/test, which would
   * choke on it. */
  private resolvePluginDir(configured: string | null | undefined): string | null {
    if (configured === null || !this.isClaude) return null;
    return existingDir(configured ?? defaultPluginDir());
  }

  spawn(spec: PtySpec): void {
    if (this.entries.has(spec.sid)) {
      log.warn({ sid: spec.sid }, 'pty already spawned');
      return;
    }
    const cols = dimension(spec.cols, PTY_DEFAULT_COLS);
    const rows = dimension(spec.rows, PTY_DEFAULT_ROWS);
    const entry: Entry = {
      sid: spec.sid,
      mirror: new Mirror(cols, rows),
      outputLog: new OutputLog(homePaths(this.home).outputLog(spec.sid)),
      listeners: [],
      pty: null,
    };
    this.entries.set(spec.sid, entry);

    let pty: IPty;
    try {
      pty = spawnPty(this.executable, this.args(spec), {
        name: 'xterm-256color',
        cols,
        rows,
        cwd: spec.cwd,
        env: this.childEnv(spec.sid),
        encoding: null,
      });
    } catch (err) {
      log.error({ err, sid: spec.sid, cwd: spec.cwd, cmd: this.command }, 'pty spawn failed');
      this.entries.delete(spec.sid);
      teardown(entry, this.platform);
      queueMicrotask(() => this.emit('exit', spec.sid, SPAWN_FAILED));
      return;
    }

    entry.pty = pty;
    const onData = pty.onData as unknown as IEvent<Buffer | string>;
    entry.listeners.push(onData((chunk) => this.ingest(entry, toBytes(chunk))));
    entry.listeners.push(pty.onExit(({ exitCode }) => this.handleExit(entry, exitCode)));
    log.info({ sid: spec.sid, pid: pty.pid, cwd: spec.cwd }, 'pty spawned');
  }

  write(sid: string, data: string | Uint8Array): void {
    const pty = this.entries.get(sid)?.pty;
    if (!pty) {
      log.debug({ sid }, 'write to unknown or dead pty');
      return;
    }
    try {
      pty.write(typeof data === 'string' ? data : Buffer.from(data));
    } catch (err) {
      log.warn({ err, sid }, 'pty write failed');
    }
  }

  resize(sid: string, cols: number, rows: number): void {
    const entry = this.entries.get(sid);
    if (!entry) return;
    if (!isDimension(cols) || !isDimension(rows)) {
      log.warn({ sid, cols, rows }, 'invalid pty resize');
      return;
    }
    entry.mirror.resize(cols, rows);
    try {
      entry.pty?.resize(cols, rows);
    } catch (err) {
      log.warn({ err, sid }, 'pty resize failed');
    }
  }

  kill(sid: string, signal: NodeJS.Signals = 'SIGTERM'): void {
    const pty = this.entries.get(sid)?.pty;
    if (!pty) return;
    endPty(pty, signal, this.platform).catch((err: unknown) => {
      log.warn({ err, sid, signal }, 'pty kill failed');
    });
  }

  dispose(sid: string): void {
    const entry = this.entries.get(sid);
    if (!entry) return;
    this.entries.delete(sid);
    teardown(entry, this.platform);
  }

  disposeAll(): void {
    for (const sid of [...this.entries.keys()]) this.dispose(sid);
  }

  has(sid: string): boolean {
    return this.entries.has(sid);
  }

  pid(sid: string): number | undefined {
    return this.entries.get(sid)?.pty?.pid;
  }

  /** Survives the child: a dead session keeps its last screen until `dispose`. */
  snapshot(sid: string): string {
    return this.entries.get(sid)?.mirror.snapshot() ?? '';
  }

  onData(fn: (sid: string, chunk: Uint8Array) => void): void {
    this.on('data', fn);
  }

  onExit(fn: (sid: string, code: number) => void): void {
    this.on('exit', fn);
  }

  /**
   * Invariant: every byte handed to `data` is already in the mirror, so a consumer that
   * snapshots and only then subscribes cannot lose a chunk. Ordering is xterm's write queue.
   */
  private ingest(entry: Entry, chunk: Buffer): void {
    entry.outputLog.write(chunk);
    try {
      entry.mirror.write(chunk, () => this.emit('data', entry.sid, chunk));
    } catch (err) {
      log.error({ err, sid: entry.sid }, 'mirror rejected pty output; live stream kept');
      this.emit('data', entry.sid, chunk);
    }
  }

  /** The log and the mirror survive the child; only `dispose` releases them (node-pty can
   * still emit buffered output after the exit event). */
  private handleExit(entry: Entry, code: number): void {
    entry.pty = null;
    log.info({ sid: entry.sid, code }, 'pty exited');
    this.emit('exit', entry.sid, code);
  }

  private args(spec: PtySpec): string[] {
    const args: string[] = [];
    if (spec.resume) args.push('--resume', spec.resume);
    if (this.pluginDir) args.push('--plugin-dir', this.pluginDir);
    // claude-only, like --plugin-dir: AUGDECK_CMD points at a plain shell in dev/test.
    if (this.isClaude && skipPermissions(this.env)) args.push('--dangerously-skip-permissions');
    return args;
  }

  private childEnv(sid: string): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      ...withoutParentSession(this.env),
      TERM: 'xterm-256color',
      [ENV_KEYS.session]: sid,
      [ENV_KEYS.port]: String(augdeckPort(this.env)),
    };
    // A augdeckd started from inside a Claude Code session inherits NO_COLOR=1, which would
    // run every TUI in the fleet monochrome.
    delete env['NO_COLOR'];
    return env;
  }
}

function teardown(entry: Entry, platform: NodeJS.Platform): void {
  for (const listener of entry.listeners) listener.dispose();
  entry.listeners.length = 0;
  if (entry.pty) {
    endPty(entry.pty, 'SIGHUP', platform).catch((err: unknown) => {
      log.warn({ err, sid: entry.sid }, 'pty hangup failed');
    });
    entry.pty = null;
  }
  entry.mirror.dispose();
  entry.outputLog.close();
}

/**
 * `encoding: null` yields Buffers on unix but node-pty ignores it on Windows and emits strings.
 * Everything downstream measures `byteLength`, which a string does not have: the byte counters
 * silently become NaN, so the log stops rotating and the broadcaster never emits a frame.
 */
function toBytes(chunk: Buffer | string): Buffer {
  return typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
}

/** `env` for a `claude` that is nobody's child. */
export function withoutParentSession(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const own = { ...env };
  for (const key of PARENT_SESSION_ENV) delete own[key];
  return own;
}

/** The `claude` sessions run; null when AUGDECK_CMD is something else. */
export function claudeExecutable(env: NodeJS.ProcessEnv = process.env): string | null {
  const command = augdeckCmd(env);
  return stem(command) === 'claude' ? resolveExecutable(command, env) : null;
}

/** Command name without a Windows executable extension, so `claude.exe` still reads as claude. */
function stem(command: string): string {
  return basename(command, extname(command));
}

/**
 * node-pty matches a bare command name against the exact filename on disk and never expands
 * PATHEXT, so on Windows `claude` misses `claude.exe` and the spawn dies with "File not found".
 */
function resolveExecutable(command: string, env: NodeJS.ProcessEnv): string {
  if (process.platform !== 'win32') return command;
  if (command.includes('/') || command.includes('\\')) return command;
  const exts = (env['PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD').split(';').filter((ext) => ext.length > 0);
  for (const dir of (env['PATH'] ?? '').split(delimiter)) {
    if (dir.length === 0) continue;
    for (const name of [...exts.map((ext) => `${command}${ext}`), command]) {
      const candidate = join(dir, name);
      try {
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        // next candidate
      }
    }
  }
  return command;
}

function isDimension(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_DIM;
}

function dimension(value: number | undefined, fallback: number): number {
  return value !== undefined && isDimension(value) ? value : fallback;
}

function defaultPluginDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '../../../..', 'plugin');
}

function existingDir(path: string): string | null {
  try {
    return statSync(path).isDirectory() ? path : null;
  } catch {
    return null;
  }
}
