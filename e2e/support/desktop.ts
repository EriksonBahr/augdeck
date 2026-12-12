import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { REPO_ROOT, assertHome, assertPort, ensureDir, runRoot } from './env.js';
import { alive, commandOf, endAll, freePort, record, stillOurs, tree, waitGone, waitPortFree } from './processes.js';

export const DESKTOP_DIR = join(REPO_ROOT, 'packages', 'desktop');
const MAIN = join(DESKTOP_DIR, 'dist', 'app', 'main.js');
const STAGED_DAEMON = join(DESKTOP_DIR, 'dist', 'stage', 'augdeck', 'packages', 'daemon', 'dist', 'index.js');

function electronBinary(): string {
  const binary = createRequire(join(DESKTOP_DIR, 'package.json'))('electron') as unknown;
  if (typeof binary !== 'string' || !existsSync(binary)) {
    throw new Error('no Electron binary in packages/desktop: its electron dependency did not download one');
  }
  return binary;
}

export function desktopBuilt(): void {
  if (!existsSync(MAIN)) throw new Error(`${MAIN} is missing: run \`pnpm -w build\``);
  if (!existsSync(STAGED_DAEMON)) throw new Error(`${STAGED_DAEMON} is missing: run \`pnpm e2e:desktop\`, which stages it`);
  electronBinary();
}

/** The pid that listens on `port`, from the OS: what is actually serving, not what we assume. */
export function listenerOf(port: number): number | null {
  try {
    const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' });
    const pid = Number(out.trim().split('\n')[0]);
    return Number.isNaN(pid) ? null : pid;
  } catch {
    return null;
  }
}

/** The Electron app from the working tree, on a temp home and a free port like every other daemon here. */
export class DesktopApp {
  app: ElectronApplication | null = null;
  window: Page | null = null;
  pid: number | null = null;
  private readonly seen = new Map<number, string>();

  private constructor(
    readonly home: string,
    readonly port: number,
  ) {
    assertHome(home);
    assertPort(port);
  }

  static async fresh(): Promise<DesktopApp> {
    const homes = ensureDir(join(runRoot(), 'homes'));
    return new DesktopApp(mkdtempSync(join(homes, 'desktop-')), await freePort());
  }

  static on(home: string, port: number): DesktopApp {
    return new DesktopApp(home, port);
  }

  async launch(): Promise<Page> {
    desktopBuilt();
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined && !key.startsWith('AUGDECK_') && !key.startsWith('ELECTRON_')) env[key] = value;
    }
    env['AUGDECK_HOME'] = this.home;
    env['AUGDECK_PORT'] = String(this.port);
    env['AUGDECK_CMD'] = 'false';
    this.app = await electron.launch({ executablePath: electronBinary(), args: [DESKTOP_DIR], cwd: DESKTOP_DIR, env });
    this.pid = this.app.process().pid ?? null;
    if (this.pid !== null) record({ pid: this.pid, role: 'desktop', port: this.port, home: this.home, command: this.commandOfSelf() });
    this.window = await this.app.firstWindow();
    this.remember();
    return this.window;
  }

  private commandOfSelf(): string {
    return this.pid === null ? '' : commandOf(this.pid);
  }

  remember(): void {
    if (this.pid === null) return;
    this.seen.set(this.pid, this.commandOfSelf());
    for (const proc of tree(this.pid)) {
      this.seen.set(proc.pid, proc.command);
      record({ pid: proc.pid, role: 'child', command: proc.command, port: this.port });
    }
  }

  /** Every process the app runs, the daemon included. */
  processes(): number[] {
    return this.pid === null ? [] : tree(this.pid).map((proc) => proc.pid);
  }

  /**
   * Quitting with its own daemon alive asks in a native dialog, which no browser automation can
   * click: the answer the operator would give ("Quit") is put in its place.
   */
  async quit(): Promise<void> {
    const app = this.app;
    if (app === null) return;
    this.remember();
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({ response: 0, checkboxChecked: false })) as typeof dialog.showMessageBox;
    });
    await app.close();
    if (this.pid !== null) await waitGone(this.pid, 15_000);
    this.app = null;
    this.window = null;
  }

  async dispose(): Promise<void> {
    if (this.app !== null) {
      try {
        await this.quit();
      } catch {
        // already gone
      }
    }
    if (this.pid !== null && alive(this.pid)) this.remember();
    await endAll(stillOurs(this.seen));
    await waitPortFree(this.port, 10_000);
  }

  leftovers(): number[] {
    return stillOurs(this.seen);
  }
}
