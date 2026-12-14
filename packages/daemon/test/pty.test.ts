import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { homePaths } from '@augdeck/shared';
import { log } from '../src/log.js';
import { PtyManager } from '../src/pty/manager.js';
import { OutputLog } from '../src/pty/output-log.js';

/** The class node-pty hands back on unix; spying its prototype shows what `kill` received. */
const { UnixTerminal } = createRequire(import.meta.url)('node-pty/lib/unixTerminal.js') as {
  UnixTerminal: { prototype: { kill(signal?: string): void } };
};

const homes: string[] = [];
const managers: PtyManager[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const manager of managers.splice(0)) manager.disposeAll();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function makeHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'augdeck-pty-'));
  homes.push(home);
  return home;
}

/** bash with HOME inside the temp dir: no user rc file, deterministic prompt.
 * HISTFILE is neutralized so the dying shell cannot race the teardown rmSync. */
function makeManager(home: string): PtyManager {
  const manager = new PtyManager({
    home,
    command: 'bash',
    pluginDir: null,
    env: { ...process.env, HOME: home, HISTFILE: '/dev/null' },
  });
  managers.push(manager);
  return manager;
}

const ANSI = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b[@-Z\\-_]/g;

function lines(snapshot: string): string[] {
  return snapshot.replace(ANSI, '').split(/\r?\n/);
}

/** Whitespace-free view: a token stays intact across the row breaks serialize emits. */
function compact(snapshot: string): string {
  return snapshot.replace(ANSI, '').replace(/\s+/g, '');
}

/** Executable that prints its own argv, named so `basename` decides the plugin flag. */
function fakeBinary(dir: string, name: string): string {
  const path = join(dir, name);
  writeFileSync(path, "#!/bin/sh\nprintf 'ARGV\\n'\nprintf '%s\\n' \"$@\"\n", { mode: 0o755 });
  return path;
}

async function waitFor(predicate: () => boolean, what: string, timeout = 10_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(25);
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function waitForLine(manager: PtyManager, sid: string, want: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (lines(manager.snapshot(sid)).some((line) => line.trim() === want)) return;
    await delay(25);
  }
  throw new Error(`timed out waiting for line "${want}"; snapshot:\n${manager.snapshot(sid)}`);
}

async function waitForPrompt(manager: PtyManager, sid: string): Promise<void> {
  await waitFor(() => manager.snapshot(sid).trim().length > 0, 'shell prompt');
}

async function start(manager: PtyManager, sid: string, cwd = tmpdir()): Promise<void> {
  manager.spawn({ sid, cwd });
  await waitForPrompt(manager, sid);
}

describe('PtyManager', () => {
  it('mirrors command output and appends the raw log', async () => {
    const home = makeHome();
    const manager = makeManager(home);
    await start(manager, 's_echo');

    const logPath = homePaths(home).outputLog('s_echo');
    await waitFor(() => existsSync(logPath), 'output.log to be created');
    const before = statSync(logPath).size;

    manager.write('s_echo', 'echo hi\r');
    await waitForLine(manager, 's_echo', 'hi');

    await waitFor(() => statSync(logPath).size > before, 'output.log to grow');
    expect(readFileSync(logPath, 'utf8')).toContain('hi');
  });

  it('emits data only after the mirror already holds it', async () => {
    const manager = makeManager(makeHome());
    const markers = 200;
    const last = `MARK-${String(markers - 1).padStart(4, '0')}`;
    const seen = new Set<string>();
    const missing: string[] = [];
    let stream = '';

    // Asserting inside the listener is the point: no timer may sit between emit and snapshot.
    manager.onData((sid, chunk) => {
      stream += Buffer.from(chunk).toString('utf8');
      const snapshot = compact(manager.snapshot(sid));
      for (const marker of stream.match(/MARK-\d{4}/g) ?? []) {
        if (seen.has(marker)) continue;
        seen.add(marker);
        if (!snapshot.includes(marker)) missing.push(marker);
      }
    });

    await start(manager, 's_order');
    manager.write('s_order', `for i in $(seq 0 ${markers - 1}); do printf 'MARK-%04d\\n' $i; done\r`);
    await waitFor(() => seen.has(last), 'every marker to be emitted');

    expect(missing).toEqual([]);
    expect(seen.size).toBe(markers);
  });

  it('resizes the pty and the mirror together', async () => {
    const manager = makeManager(makeHome());
    await start(manager, 's_resize');

    manager.write('s_resize', 'tput cols\r');
    await waitForLine(manager, 's_resize', '120');

    manager.resize('s_resize', 80, 20);
    manager.write('s_resize', 'tput cols\r');
    await waitForLine(manager, 's_resize', '80');
  });

  it('exposes AUGDECK_SESSION to the child', async () => {
    const manager = makeManager(makeHome());
    await start(manager, 's_env');

    manager.write('s_env', 'echo $AUGDECK_SESSION\r');
    await waitForLine(manager, 's_env', 's_env');
  });

  it('strips an inherited NO_COLOR so sessions keep their colors', async () => {
    const home = makeHome();
    const manager = new PtyManager({
      home,
      command: 'bash',
      pluginDir: null,
      env: { ...process.env, HOME: home, HISTFILE: '/dev/null', NO_COLOR: '1' },
    });
    managers.push(manager);
    await start(manager, 's_color');

    manager.write('s_color', 'echo "no_color=[$NO_COLOR]"\r');
    await waitForLine(manager, 's_color', 'no_color=[]');
  });

  it('emits exit on kill and forgets the session on dispose', async () => {
    const manager = makeManager(makeHome());
    const exits: Array<[string, number]> = [];
    manager.onExit((sid, code) => exits.push([sid, code]));
    await start(manager, 's_kill');

    manager.kill('s_kill', 'SIGKILL');
    await waitFor(() => exits.length === 1, 'exit event');
    expect(exits[0]?.[0]).toBe('s_kill');

    expect(manager.has('s_kill')).toBe(true);
    expect(manager.snapshot('s_kill')).not.toBe('');

    manager.dispose('s_kill');
    expect(manager.has('s_kill')).toBe(false);
    expect(manager.snapshot('s_kill')).toBe('');
  });

  it('releases every handle it opened', async () => {
    const manager = makeManager(makeHome());
    const baseline = process.getActiveResourcesInfo().length;

    for (const sid of ['s_h1', 's_h2', 's_h3']) await start(manager, sid);
    expect(process.getActiveResourcesInfo().length).toBeGreaterThan(baseline);

    manager.disposeAll();
    await waitFor(
      () => process.getActiveResourcesInfo().length <= baseline,
      'active handles to return to baseline',
    );
  });

  it('reports a missing binary as an exit instead of throwing', async () => {
    const home = makeHome();
    const manager = new PtyManager({ home, command: 'augdeck-no-such-binary', pluginDir: null });
    managers.push(manager);
    const exits: string[] = [];
    manager.onExit((sid) => exits.push(sid));

    expect(() => manager.spawn({ sid: 's_bad', cwd: tmpdir() })).not.toThrow();
    await waitFor(() => exits.length === 1, 'exit event');
    expect(exits[0]).toBe('s_bad');
  });

  it('passes --plugin-dir, --resume and the opted-in skip flag to claude', async () => {
    const home = makeHome();
    const pluginDir = join(home, 'plugin');
    mkdirSync(pluginDir);
    const manager = new PtyManager({
      home,
      command: fakeBinary(home, 'claude'),
      pluginDir,
      env: { ...process.env, AUGDECK_SKIP_PERMISSIONS: '1' },
    });
    managers.push(manager);

    manager.spawn({ sid: 's_claude', cwd: tmpdir(), resume: 'sess-42' });
    await waitForLine(manager, 's_claude', 'ARGV');

    expect(lines(manager.snapshot('s_claude')).map((line) => line.trim())).toEqual(
      expect.arrayContaining([
        '--resume',
        'sess-42',
        '--plugin-dir',
        pluginDir,
        '--dangerously-skip-permissions',
      ]),
    );
  });

  it.each([undefined, '0'])('leaves --dangerously-skip-permissions out with AUGDECK_SKIP_PERMISSIONS=%s', async (value) => {
    const home = makeHome();
    const manager = new PtyManager({
      home,
      command: fakeBinary(home, 'claude'),
      pluginDir: null,
      env: { ...process.env, AUGDECK_SKIP_PERMISSIONS: value },
    });
    managers.push(manager);

    manager.spawn({ sid: 's_prompts', cwd: tmpdir() });
    await waitForLine(manager, 's_prompts', 'ARGV');

    expect(compact(manager.snapshot('s_prompts'))).not.toContain('skip-permissions');
  });

  it('withholds --plugin-dir from a non-claude AUGDECK_CMD', async () => {
    const home = makeHome();
    const pluginDir = join(home, 'plugin');
    mkdirSync(pluginDir);
    const manager = new PtyManager({ home, command: fakeBinary(home, 'bash-fake'), pluginDir });
    managers.push(manager);

    manager.spawn({ sid: 's_fake', cwd: tmpdir() });
    await waitForLine(manager, 's_fake', 'ARGV');

    const argv = compact(manager.snapshot('s_fake'));
    expect(argv).not.toContain('--plugin-dir');
    expect(argv).not.toContain('skip-permissions');
  });

  it('ignores writes to unknown sessions', () => {
    const manager = makeManager(makeHome());
    expect(() => manager.write('s_ghost', 'x')).not.toThrow();
    expect(() => manager.resize('s_ghost', 80, 20)).not.toThrow();
    expect(() => manager.kill('s_ghost')).not.toThrow();
    expect(manager.snapshot('s_ghost')).toBe('');
  });
});

/**
 * Drives the win32 branch against a real unix pty: node-pty's Windows terminal throws on any
 * signal name, so the contract is that `kill` reaches it with no argument at all.
 */
describe('PtyManager on windows', () => {
  function windowsManager(home: string): PtyManager {
    const manager = new PtyManager({
      home,
      command: 'bash',
      pluginDir: null,
      env: { ...process.env, HOME: home, HISTFILE: '/dev/null' },
      platform: 'win32',
    });
    managers.push(manager);
    return manager;
  }

  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  it('parks a session without naming a signal and without a warning', async () => {
    const manager = windowsManager(makeHome());
    const kills = vi.spyOn(UnixTerminal.prototype, 'kill');
    const warn = vi.spyOn(log, 'warn');
    const exits: string[] = [];
    manager.onExit((sid) => exits.push(sid));
    await start(manager, 's_win');

    manager.kill('s_win', 'SIGTERM');
    await waitFor(() => exits.length === 1, 'exit event');

    expect(kills.mock.calls).toEqual([[]]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('ends a live session the same way when it is disposed', async () => {
    const manager = windowsManager(makeHome());
    const kills = vi.spyOn(UnixTerminal.prototype, 'kill');
    const warn = vi.spyOn(log, 'warn');
    await start(manager, 's_win_dispose');
    const pid = manager.pid('s_win_dispose') as number;

    manager.dispose('s_win_dispose');
    await waitFor(() => !alive(pid), 'the disposed shell to die');

    expect(kills.mock.calls).toEqual([[]]);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('OutputLog', () => {
  it('rotates keeping two generations', () => {
    const home = makeHome();
    const path = join(home, 'sessions', 's_rot', 'output.log');
    const outputLog = new OutputLog(path, { maxBytes: 8, generations: 2 });

    for (const text of ['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'dddddddd']) {
      outputLog.write(Buffer.from(text));
    }
    outputLog.close();

    expect(readFileSync(path, 'utf8')).toBe('dddddddd');
    expect(readFileSync(`${path}.1`, 'utf8')).toBe('cccccccc');
    expect(readFileSync(`${path}.2`, 'utf8')).toBe('bbbbbbbb');
    expect(existsSync(`${path}.3`)).toBe(false);
  });
});

/** Acceptance 5: manual run — `AUGDECK_PTY_BENCH=1 pnpm --filter @augdeck/daemon test`. */
describe.skipIf(!process.env['AUGDECK_PTY_BENCH'])('PtyManager load', () => {
  const SESSIONS = 10;

  it('plateaus after every scrollback is full', async () => {
    const manager = makeManager(makeHome());
    const sids = Array.from({ length: SESSIONS }, (_, i) => `s_load_${i}`);
    const received = new Map<string, number>(sids.map((sid) => [sid, 0]));
    manager.onData((sid, chunk) => received.set(sid, (received.get(sid) ?? 0) + chunk.byteLength));

    for (const sid of sids) await start(manager, sid);
    const baseline = rssAfterGc();

    const round = async (target: number): Promise<number> => {
      for (const sid of sids) manager.write(sid, 'yes 0123456789abcdef | head -n 65536\r');
      await waitFor(
        () => [...received.values()].every((bytes) => bytes >= target),
        `${target} bytes per session`,
        180_000,
      );
      await settle(received);
      return rssAfterGc();
    };

    const first = await round(1_000_000);
    const second = await round(2_000_000);

    const usage = process.memoryUsage();
    console.log(
      `[bench] sessions=${SESSIONS} baseline=${mb(baseline)}MB ` +
        `after1MB=${mb(first)}MB (delta ${mb(first - baseline)}MB) ` +
        `after2MB=${mb(second)}MB (delta ${mb(second - first)}MB) ` +
        `heapUsed=${mb(usage.heapUsed)}MB arrayBuffers=${mb(usage.arrayBuffers)}MB ` +
        `snapshotChars=${sids.reduce((sum, sid) => sum + manager.snapshot(sid).length, 0)}`,
    );

    // The second MB lands on already-full scrollbacks: nothing but the mirrors may grow.
    expect(second - first).toBeLessThan(30 * 1024 * 1024);
  }, 600_000);
});

async function settle(received: Map<string, number>): Promise<void> {
  let previous = -1;
  await waitFor(
    () => {
      const total = [...received.values()].reduce((a, b) => a + b, 0);
      const stable = total === previous;
      previous = total;
      return stable;
    },
    'output to settle',
    60_000,
  );
}

function rssAfterGc(): number {
  (globalThis as { gc?: () => void }).gc?.();
  return process.memoryUsage().rss;
}

function mb(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(1);
}
