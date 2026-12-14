import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  DAEMON_ENTRY,
  MODEL,
  assertHome,
  assertPort,
  claudeBinary,
  claudeWithoutUserSettings,
  ensureDir,
  runRoot,
} from './env.js';
import { Observer } from './observer.js';
import {
  endAll,
  freePort,
  record,
  stillOurs,
  stopTree,
  tree,
  waitPortFree,
  type Proc,
  type StopReport,
} from './processes.js';

export interface DeckSettings {
  /** `true` starts sessions with the skip flag (AUGDECK_SKIP_PERMISSIONS=1); `false` is the product's default. */
  skipPermissions: boolean;
  /** Sessions run `false` instead of Claude Code: for scenarios that never open one. */
  noAgent: boolean;
  /** Written to `<home>/config.json` before the daemon starts. */
  config: Record<string, unknown>;
}

const DEFAULTS: DeckSettings = { skipPermissions: true, noAgent: false, config: {} };

/** The developer's own AugDeck exports these into every shell it runs; none may reach ours. */
const INHERITED_OUT = ['AUGDECK_HOME', 'AUGDECK_PORT', 'AUGDECK_CMD', 'AUGDECK_SESSION', 'AUGDECK_SKIP_PERMISSIONS'];

function merge(base: Record<string, unknown>, change: Record<string, unknown>): Record<string, unknown> {
  const out = { ...base };
  for (const [key, value] of Object.entries(change)) {
    const prev = out[key];
    out[key] =
      typeof prev === 'object' && prev !== null && !Array.isArray(prev) && typeof value === 'object' && value !== null
        ? { ...(prev as Record<string, unknown>), ...(value as Record<string, unknown>) }
        : value;
  }
  return out;
}

/**
 * One AugDeck daemon: its own home under the temp dir and its own port, both kept across
 * restarts so a restart is the same AugDeck coming back.
 */
export class Deck {
  readonly logs: string[] = [];
  /** Stops asked for by a scenario, and how each one ended. */
  readonly stops: Array<StopReport & { when: string }> = [];
  observer: Observer | null = null;
  private child: ChildProcess | null = null;
  private desired: DeckSettings = structuredClone(DEFAULTS);
  private running: DeckSettings | null = null;
  private starts = 0;
  /** Every process seen under the daemon, with the command it ran: a crash leaves nobody to ask. */
  private readonly seen = new Map<number, string>();
  private sweeper: NodeJS.Timeout | null = null;

  private constructor(
    readonly slug: string,
    readonly home: string,
    readonly port: number,
  ) {
    assertHome(home);
    assertPort(port);
  }

  static async create(slug: string): Promise<Deck> {
    const homes = ensureDir(join(runRoot(), 'homes'));
    return new Deck(slug, mkdtempSync(join(homes, `${slug}-`)), await freePort());
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}/`;
  }

  get pid(): number | undefined {
    return this.isRunning() ? this.child?.pid : undefined;
  }

  get settings(): DeckSettings {
    return this.desired;
  }

  isRunning(): boolean {
    return this.child !== null && this.child.exitCode === null && this.child.signalCode === null;
  }

  configure(change: Partial<DeckSettings>): void {
    this.desired = {
      ...this.desired,
      ...change,
      config: merge(this.desired.config, change.config ?? {}),
    };
  }

  /** Starts, or restarts when the settings asked for differ from the ones it runs with. */
  async ensureRunning(): Promise<void> {
    if (this.isRunning() && JSON.stringify(this.running) === JSON.stringify(this.desired)) return;
    if (this.isRunning()) await this.stop();
    await this.start();
  }

  async start(): Promise<void> {
    if (!existsSync(DAEMON_ENTRY)) throw new Error(`${DAEMON_ENTRY} is missing: run \`pnpm -w build\` first`);
    assertHome(this.home);
    assertPort(this.port);
    const settings = structuredClone(this.desired);
    if (Object.keys(settings.config).length > 0) {
      writeFileSync(join(this.home, 'config.json'), JSON.stringify(settings.config, null, 2));
    }

    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const name of INHERITED_OUT) delete env[name];
    env['AUGDECK_HOME'] = this.home;
    env['AUGDECK_PORT'] = String(this.port);
    env['LOG_LEVEL'] = process.env['E2E_LOG_LEVEL'] ?? 'info';
    env['AUGDECK_CMD'] = settings.noAgent
      ? 'false'
      : settings.skipPermissions
        ? claudeBinary().path
        : claudeWithoutUserSettings();
    // Claude Code reads it before its settings file, and the daemon hands its env to every session.
    env['ANTHROPIC_MODEL'] = MODEL;
    if (settings.skipPermissions) env['AUGDECK_SKIP_PERMISSIONS'] = '1';

    this.starts += 1;
    const logFile = join(ensureDir(join(runRoot(), 'logs')), `${this.slug}-${this.port}-${this.starts}.log`);
    this.logs.push(logFile);
    const out = createWriteStream(logFile, { flags: 'a' });
    const child = spawn(process.execPath, [DAEMON_ENTRY], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout?.pipe(out);
    child.stderr?.pipe(out);
    if (child.pid === undefined) throw new Error('the daemon did not spawn');
    record({ pid: child.pid, role: 'daemon', command: `${process.execPath} ${DAEMON_ENTRY}`, port: this.port, home: this.home });
    this.child = child;
    this.running = settings;

    await this.waitHealthy(child);
    this.sweep();
    this.observer = await Observer.connect(this.port);
  }

  private async waitHealthy(child: ChildProcess): Promise<void> {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('the daemon exited during start');
      try {
        const res = await fetch(`${this.url}healthz`, { signal: AbortSignal.timeout(1_000) });
        if (res.ok) return;
      } catch {
        // not listening yet
      }
      await delay(100);
    }
    throw new Error('the daemon never answered /healthz');
  }

  private sweep(): void {
    if (this.sweeper !== null) clearInterval(this.sweeper);
    const look = (): void => {
      for (const proc of this.processes()) {
        if (this.seen.get(proc.pid) === proc.command) continue;
        this.seen.set(proc.pid, proc.command);
        record({ pid: proc.pid, role: 'child', command: proc.command, port: this.port });
      }
    };
    look();
    this.sweeper = setInterval(look, 1_000);
    this.sweeper.unref();
  }

  helloNow(): ReturnType<typeof Observer.hello> {
    return Observer.hello(this.port);
  }

  /** Everything the daemon runs right now, sessions and whatever they started. */
  processes(): Proc[] {
    const pid = this.pid;
    return pid === undefined ? [] : tree(pid);
  }

  /** The Claude Code processes: direct children of the daemon running the agent (a wrapper execs it). */
  agentProcesses(): Proc[] {
    const pid = this.pid;
    if (pid === undefined) return [];
    const agent = this.running?.noAgent === true ? 'false' : claudeBinary().path;
    return tree(pid).filter((proc) => proc.ppid === pid && proc.command.startsWith(agent));
  }

  /** Graceful: SIGTERM, a second one if a session holds it up, then by force. */
  async stop(when = 'stop'): Promise<StopReport | null> {
    const pid = this.child?.pid;
    if (pid === undefined) return null;
    this.remember();
    const report = await stopTree(pid);
    if (when !== 'teardown') this.stops.push({ ...report, when });
    await this.settle(pid);
    return report;
  }

  /** `kill -9` on the daemon alone: its sessions are left to notice on their own. */
  async crash(): Promise<void> {
    const pid = this.child?.pid;
    if (pid === undefined) return;
    this.remember();
    process.kill(pid, 'SIGKILL');
    await this.settle(pid);
  }

  async restart(): Promise<void> {
    await this.stop('restart');
    await this.start();
  }

  async dispose(): Promise<StopReport | null> {
    const report = await this.stop('teardown');
    await endAll(stillOurs(this.seen));
    return report;
  }

  private remember(): void {
    for (const proc of this.processes()) this.seen.set(proc.pid, proc.command);
    if (this.sweeper !== null) clearInterval(this.sweeper);
    this.sweeper = null;
  }

  private async settle(pid: number): Promise<void> {
    const child = this.child;
    if (child !== null && child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((resolve) => {
        child.once('exit', () => resolve());
        setTimeout(resolve, 5_000).unref();
      });
    }
    record({ pid, role: 'daemon', stopped: true });
    this.child = null;
    this.running = null;
    this.observer?.close();
    this.observer = null;
    if (!(await waitPortFree(this.port, 10_000))) throw new Error(`port ${this.port} still listening after stop`);
  }

  /** Sessions a crash left behind, still running what they ran under the daemon. */
  orphans(): number[] {
    return stillOurs(this.seen);
  }

  async endOrphans(): Promise<number[]> {
    return endAll(this.orphans());
  }
}
