import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  ClientMessageType,
  ServerData,
  ServerMessageType,
  Session,
  SessionState,
} from '@augdeck/shared';
import { createBus } from '../src/bus/index.js';
import { createRepos, openDatabase } from '../src/db/index.js';
import { createHookIngest, type HookIngest } from '../src/hooks/index.js';
import { log } from '../src/log.js';
import {
  DEFAULT_IDLE_MINUTES,
  eligible,
  MS_PER_MINUTE,
  ParkingConfig,
  Parker,
  startParking,
  treeRssBytes,
  type ParkingPolicy,
} from '../src/parking/index.js';
import { PS_ARGS, parsePs, treeStats, type PsRow } from '../src/platform/index.js';
import { Persistence } from '../src/persist/index.js';
import { PtyManager } from '../src/pty/manager.js';
import { SessionRegistry, SessionStateManager } from '../src/state/index.js';
import type {
  BusClient,
  BusLike,
  ClientMessageHandler,
  DaemonContext,
  PtyLike,
  PtySpec,
} from '../src/seams.js';
import { connect, Inbox, TEST_VERSION } from './harness.js';
import { startDaemon } from '../src/server.js';

const run = promisify(execFile);

const homes: string[] = [];
const closers: Array<() => void | Promise<void>> = [];
const inboxes: Inbox[] = [];

afterEach(async () => {
  for (const inbox of inboxes.splice(0)) await inbox.close();
  for (const close of closers.splice(0)) await close();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function makeHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'augdeck-f13-'));
  homes.push(home);
  return home;
}

const NOW = 1_700_000_000_000;

function session(overrides: Partial<Session> = {}): Session {
  return {
    sid: 's_test',
    name: 'test',
    cwd: '/tmp',
    state: 'idle',
    needsYou: [],
    flags: { unread: false, compacting: false, bgTasks: 0, keepHot: false },
    createdAt: NOW - 10 * MS_PER_MINUTE,
    lastEventAt: NOW - 10 * MS_PER_MINUTE,
    ...overrides,
  };
}

const POLICY: ParkingPolicy = { enabled: true, idleMinutes: 5 };

/** PtyLike double that can withhold the exit, so SIGKILL escalation is observable. */
class ParkPty implements PtyLike {
  readonly spawned: PtySpec[] = [];
  readonly signals: Array<{ sid: string; signal: NodeJS.Signals }> = [];
  readonly disposed: string[] = [];
  /** A child that never honours SIGTERM. */
  stubborn = false;

  private readonly alive = new Map<string, number>();
  private readonly exitFns: Array<(sid: string, code: number) => void> = [];
  private nextPid = 4000;

  spawn(spec: PtySpec): void {
    this.spawned.push(spec);
    this.nextPid += 1;
    this.alive.set(spec.sid, this.nextPid);
  }

  write(): void {}
  resize(): void {}

  kill(sid: string, signal: NodeJS.Signals = 'SIGTERM'): void {
    if (!this.alive.has(sid)) return;
    this.signals.push({ sid, signal });
    if (this.stubborn && signal !== 'SIGKILL') return;
    this.alive.delete(sid);
    queueMicrotask(() => {
      for (const fn of this.exitFns) fn(sid, 0);
    });
  }

  dispose(sid: string): void {
    this.disposed.push(sid);
    this.alive.delete(sid);
  }

  disposeAll(): void {
    for (const sid of [...this.alive.keys()]) this.dispose(sid);
  }

  has(sid: string): boolean {
    return this.alive.has(sid);
  }

  pid(sid: string): number | undefined {
    return this.alive.get(sid);
  }

  snapshot(): string {
    return 'frozen screen';
  }

  onData(): void {}

  onExit(fn: (sid: string, code: number) => void): void {
    this.exitFns.push(fn);
  }
}

/** BusLike double whose `dispatch` awaits handlers in registration order, like the real bus. */
class RecordingBus implements BusLike {
  readonly published: Array<{ t: ServerMessageType; data: unknown }> = [];
  private readonly handlers = new Map<ClientMessageType, ClientMessageHandler[]>();

  publish<T extends ServerMessageType>(t: T, data: ServerData[T]): void {
    this.published.push({ t, data });
  }

  sendTo(): void {}

  handle(t: ClientMessageType, fn: ClientMessageHandler): void {
    const existing = this.handlers.get(t);
    if (existing) existing.push(fn);
    else this.handlers.set(t, [fn]);
  }

  observe(): void {}
  snapshotProvider(): void {}
  keybindingsProvider(): void {}
  broadcastPty(): void {}
  clientCount(): number {
    return 0;
  }
  async close(): Promise<void> {}

  async dispatch(t: ClientMessageType, data: unknown): Promise<void> {
    for (const fn of this.handlers.get(t) ?? []) await fn(data, {} as BusClient);
  }

}

const PS_TABLE: PsRow[] = [
  { pid: 4001, ppid: 1, rssBytes: 300 * 1024 * 1024, uptimeS: 900 },
  { pid: 9001, ppid: 4001, rssBytes: 20 * 1024 * 1024, uptimeS: 900 },
];

interface Rig {
  bus: RecordingBus;
  pty: ParkPty;
  registry: SessionRegistry;
  parking: ReturnType<typeof startParking>;
  sid: string;
  state: () => Session;
  post: (event: string, body?: Record<string, unknown>) => Promise<void>;
}

function bindClaudeSession(ingest: HookIngest, sid: string, claudeSessionId: string): Promise<void> {
  ingest.enqueue({
    event: 'SessionStart',
    sid,
    raw: JSON.stringify({ session_id: claudeSessionId, source: 'startup' }),
    receivedAt: Date.now(),
  });
  return ingest.drained();
}

/**
 * The wiring `server.ts` does, with parking ahead of the C4 state machine so a `session.park`
 * reaches the policy before F07 kills the process.
 */
async function rig(
  options: { enabled?: boolean; idleMinutes?: number; killGraceMs?: number } = {},
): Promise<Rig> {
  const home = makeHome();
  const bus = new RecordingBus();
  const pty = new ParkPty();
  const registry = new SessionRegistry();
  registry.bindPty(pty);
  registry.onUpsert((s) => bus.publish('session.upsert', { session: s }));
  registry.onRemoved((sid) => bus.publish('session.removed', { sid }));

  const ctx: DaemonContext = { log, bus, pty, registry, version: TEST_VERSION };
  writeFileSync(
    join(home, 'config.json'),
    JSON.stringify({
      parking: { enabled: options.enabled ?? true, idleMinutes: options.idleMinutes ?? 0 },
    }),
  );
  const parking = startParking(ctx, {
    home,
    intervalMs: 3_600_000,
    killGraceMs: options.killGraceMs ?? 30,
    psTable: async () => PS_TABLE,
  });
  closers.push(() => parking.close());

  const ingest = createHookIngest(ctx);
  const manager = new SessionStateManager(ctx);
  manager.attach(ingest);
  closers.push(() => manager.close());

  const created = registry.create({ cwd: tmpdir(), name: 'repo' });
  const post = (event: string, body: Record<string, unknown> = {}): Promise<void> => {
    ingest.enqueue({ event, sid: created.sid, raw: JSON.stringify(body), receivedAt: Date.now() });
    return ingest.drained();
  };
  await bindClaudeSession(ingest, created.sid, 'claude-abc');

  return {
    bus,
    pty,
    registry,
    parking,
    sid: created.sid,
    state: () => registry.get(created.sid) as Session,
    post,
  };
}

describe('C4 parking eligibility', () => {
  const table: Array<[string, Session, boolean]> = [
    ['idle and cold', session(), true],
    ['idle exactly at the threshold', session({ lastEventAt: NOW - 5 * MS_PER_MINUTE }), true],
    ['idle but still warm', session({ lastEventAt: NOW - MS_PER_MINUTE }), false],
    ['working', session({ state: 'working' }), false],
    ['needs_you', session({ state: 'needs_you', needsYou: ['permission'] }), false],
    ['idle with background tasks', session({ flags: { unread: false, compacting: false, bgTasks: 2, keepHot: false } }), false],
    ['keepHot', session({ flags: { unread: false, compacting: false, bgTasks: 0, keepHot: true } }), false],
    ['starting', session({ state: 'starting' }), false],
    ['already parked', session({ state: 'parked' }), false],
    ['dead', session({ state: 'dead' }), false],
    ['idle and unread', session({ flags: { unread: true, compacting: false, bgTasks: 0, keepHot: false } }), true],
  ];

  for (const [name, candidate, expected] of table) {
    it(`${expected ? 'parks' : 'never parks'}: ${name}`, () => {
      expect(eligible(candidate, POLICY, NOW)).toBe(expected);
    });
  }

  it('honours the configured idleMinutes', () => {
    const cold = session({ lastEventAt: NOW - 130 * MS_PER_MINUTE });
    expect(eligible(cold, { enabled: true, idleMinutes: DEFAULT_IDLE_MINUTES }, NOW)).toBe(true);
    expect(eligible(cold, { enabled: true, idleMinutes: 240 }, NOW)).toBe(false);
  });
});

describe('parking config', () => {
  it('defaults when config.json is absent', () => {
    const config = new ParkingConfig(log, makeHome());
    config.start();
    closers.push(() => config.close());
    expect(config.current()).toEqual({ enabled: true, idleMinutes: DEFAULT_IDLE_MINUTES });
  });

  it('reads the parking block', () => {
    const home = makeHome();
    writeFileSync(join(home, 'config.json'), JSON.stringify({ parking: { idleMinutes: 1 } }));
    const config = new ParkingConfig(log, home);
    config.start();
    closers.push(() => config.close());
    expect(config.current()).toEqual({ enabled: true, idleMinutes: 1 });
  });

  it('falls back to defaults on invalid content', () => {
    const home = makeHome();
    writeFileSync(join(home, 'config.json'), '{ not json');
    const config = new ParkingConfig(log, home);
    config.start();
    closers.push(() => config.close());
    expect(config.current().idleMinutes).toBe(DEFAULT_IDLE_MINUTES);

    writeFileSync(join(home, 'config.json'), JSON.stringify({ parking: { idleMinutes: 'soon' } }));
    expect(config.reload().idleMinutes).toBe(DEFAULT_IDLE_MINUTES);
  });

  it('hot-reloads when the file changes', async () => {
    const home = makeHome();
    writeFileSync(join(home, 'config.json'), JSON.stringify({ parking: { idleMinutes: 120 } }));
    const config = new ParkingConfig(log, home, 10);
    config.start();
    closers.push(() => config.close());
    expect(config.current().idleMinutes).toBe(120);

    writeFileSync(join(home, 'config.json'), JSON.stringify({ parking: { enabled: false, idleMinutes: 1 } }));
    // Drives the reload path directly instead of waiting for `fs.watch`: its delivery is unbounded
    // under load, so the old version failed the suite for being busy and said nothing about this
    // class. What is under test is that a change to *this* file reloads the policy.
    config.notifyChanged('config.json');
    const deadline = Date.now() + 2_000;
    while (config.current().idleMinutes !== 1 && Date.now() < deadline) await delay(10);
    expect(config.current()).toEqual({ enabled: false, idleMinutes: 1 });
  });
});

describe('parking the process', () => {
  it('parks a cold session and reports what it freed', async () => {
    const r = await rig();
    await r.parking.parker.tick();

    expect(r.state().state).toBe('parked');
    expect(r.state().parkedAt).toBeGreaterThan(0);
    expect(r.pty.signals).toEqual([{ sid: r.sid, signal: 'SIGTERM' }]);
    expect(r.pty.disposed).toEqual([r.sid]);
  });

  it('keeps claudeSessionId across the park', async () => {
    const r = await rig();
    expect(r.state().claudeSessionId).toBe('claude-abc');
    await r.parking.parker.tick();
    expect(r.state().claudeSessionId).toBe('claude-abc');
  });

  it('a deliberate park never turns into dead', async () => {
    const r = await rig();
    await r.parking.parker.tick();
    await delay(20);
    expect(r.state().state).toBe('parked');

    // Whatever the child does on its way out, the session stays parked.
    r.pty.kill(r.sid, 'SIGTERM');
    await delay(20);
    expect(r.state().state).toBe('parked');
  });

  it('resumes the same conversation', async () => {
    const r = await rig();
    r.registry.patch(r.sid, { lastActiveAt: r.state().createdAt + 1 });
    await r.parking.parker.tick();

    await r.bus.dispatch('session.resume', { sid: r.sid });
    expect(r.state().state).toBe('starting');
    const spawn = r.pty.spawned.at(-1) as PtySpec;
    expect(spawn.resume).toBe('claude-abc');
    expect(spawn.sid).toBe(r.sid);
  });

  it('resumes after the park when the resume comes while the process is still dying', async () => {
    const r = await rig({ killGraceMs: 200 });
    r.registry.patch(r.sid, { lastActiveAt: r.state().createdAt + 1 });
    r.pty.stubborn = true;
    const parking = r.bus.dispatch('session.park', { sid: r.sid });
    for (let i = 0; i < 100 && r.state().state !== 'parked'; i += 1) await delay(1);
    expect(r.state().state).toBe('parked');

    await r.bus.dispatch('session.resume', { sid: r.sid });
    await parking;
    expect(r.state().state).toBe('starting');
    expect(r.pty.has(r.sid)).toBe(true);
    expect(r.pty.spawned.at(-1)?.resume).toBe('claude-abc');
  });

  it('escalates to SIGKILL when SIGTERM is ignored', async () => {
    const r = await rig({ killGraceMs: 20 });
    r.pty.stubborn = true;
    await r.parking.parker.tick();

    expect(r.pty.signals.map((s) => s.signal)).toEqual(['SIGTERM', 'SIGKILL']);
    expect(r.pty.disposed).toEqual([r.sid]);
    expect(r.state().state).toBe('parked');
  });

  it('never parks a working session', async () => {
    const r = await rig();
    await r.post('UserPromptSubmit');
    expect(r.state().state).toBe('working');
    await r.parking.parker.tick();
    expect(r.state().state).toBe('working');
    expect(r.pty.signals).toEqual([]);
  });

  it('never parks a session holding a permission prompt', async () => {
    const r = await rig();
    await r.post('UserPromptSubmit');
    await r.post('PermissionRequest');
    expect(r.state().state).toBe('needs_you');
    await r.parking.parker.tick();
    expect(r.state().state).toBe('needs_you');
    expect(r.pty.signals).toEqual([]);
  });

  it('never parks a session whose question outlived the turn', async () => {
    const r = await rig();
    await r.post('UserPromptSubmit');
    await r.post('Notification', { message: 'Claude is waiting for your input' });
    await r.post('Stop');
    expect(r.state()).toMatchObject({ state: 'needs_you', needsYou: ['idle_prompt'] });
    await r.parking.parker.tick();
    expect(r.state().state).toBe('needs_you');
    expect(r.pty.signals).toEqual([]);
  });

  it('parks a session that answered and was then reminded it is idle', async () => {
    const r = await rig();
    await r.post('UserPromptSubmit');
    await r.post('Stop');
    await r.post('Notification', {
      notification_type: 'idle_prompt',
      message: 'Claude is waiting for your input',
    });
    expect(r.state()).toMatchObject({ state: 'idle', needsYou: [] });
    await r.parking.parker.tick();
    expect(r.state().state).toBe('parked');
  });

  it('never parks a session with background tasks', async () => {
    const r = await rig();
    await r.post('SubagentStart');
    await r.post('Stop');
    expect(r.state()).toMatchObject({ state: 'idle', flags: { bgTasks: 1 } });
    await r.parking.parker.tick();
    expect(r.state().state).toBe('idle');
    expect(r.pty.signals).toEqual([]);
  });

  it('never parks a keepHot session', async () => {
    const r = await rig();
    const current = r.state();
    r.registry.patch(r.sid, { flags: { ...current.flags, keepHot: true } });
    await r.parking.parker.tick();
    expect(r.state().state).toBe('idle');
    expect(r.pty.signals).toEqual([]);
  });

  it('does nothing while the policy is disabled', async () => {
    const r = await rig({ enabled: false });
    await r.parking.parker.tick();
    expect(r.state().state).toBe('idle');
    expect(r.pty.signals).toEqual([]);
  });

  it('waits out idleMinutes before parking', async () => {
    const r = await rig({ idleMinutes: 60 });
    await r.parking.parker.tick();
    expect(r.state().state).toBe('idle');

    const current = r.state();
    r.registry.patch(r.sid, { lastEventAt: current.lastEventAt - 61 * MS_PER_MINUTE });
    await r.parking.parker.tick();
    expect(r.state().state).toBe('parked');
  });

  it('parks on the C1 session.park and stays idempotent', async () => {
    const r = await rig({ idleMinutes: 999 });
    await r.bus.dispatch('session.park', { sid: r.sid });
    expect(r.state().state).toBe('parked');
    expect(r.pty.signals).toEqual([{ sid: r.sid, signal: 'SIGTERM' }]);

    await r.bus.dispatch('session.park', { sid: r.sid });
    expect(r.pty.signals).toHaveLength(1);
  });

  it('drops an invalid session.park instead of throwing', async () => {
    const r = await rig();
    await expect(r.bus.dispatch('session.park', { sid: 42 })).resolves.toBeUndefined();
    expect(r.state().state).toBe('idle');
  });

  it('parks even when the process table says nothing', async () => {
    const r = await rig();
    r.parking.close();
    const quiet = new Parker(
      { log, bus: r.bus, pty: r.pty, registry: r.registry, version: TEST_VERSION },
      { policy: () => ({ enabled: true, idleMinutes: 0 }), psTable: async () => [], killGraceMs: 30 },
    );
    quiet.start();
    closers.push(() => quiet.close());
    await quiet.tick();
    expect(r.state().state).toBe('parked');
  });

  it('a park still measuring at shutdown does not wait out the kill grace', async () => {
    const r = await rig();
    r.parking.close();
    r.pty.stubborn = true;
    let measured!: () => void;
    const table = new Promise<void>((resolve) => (measured = resolve));
    const parker = new Parker(
      { log, bus: r.bus, pty: r.pty, registry: r.registry, version: TEST_VERSION },
      {
        policy: () => ({ enabled: true, idleMinutes: 0 }),
        psTable: async () => table.then(() => PS_TABLE),
        killGraceMs: 60_000,
      },
    );
    parker.start();
    const parked = parker.park(r.sid);
    parker.close();
    measured();

    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), 2_000)));
    expect(await Promise.race([parked, late])).toBe(true);
    clearTimeout(timer);
    expect(r.state().state).toBe('parked');
    expect(r.pty.signals).toEqual([{ sid: r.sid, signal: 'SIGTERM' }]);
  });
});

describe('savings', () => {
  it('sums the whole process tree', () => {
    expect(treeRssBytes(PS_TABLE, 4001)).toBe(320 * 1024 * 1024);
    expect(treeRssBytes(PS_TABLE, undefined)).toBe(0);
    expect(treeRssBytes(PS_TABLE, 12345)).toBe(0);
  });
});

describe('parked session across a restart', () => {
  it('persists the conversation and resumes it lazily on attach', async () => {
    const home = makeHome();
    writeFileSync(join(home, 'config.json'), JSON.stringify({ parking: { idleMinutes: 0 } }));
    const bus = createBus({ version: TEST_VERSION });
    const pty = new ParkPty();
    const registry = new SessionRegistry();
    registry.bindPty(pty);
    bus.bindRuntime({ pty, registry });
    bus.snapshotProvider('sessions', () => registry.list());
    registry.onUpsert((s) => bus.publish('session.upsert', { session: s }));
    registry.onRemoved((sid) => bus.publish('session.removed', { sid }));

    const server: Server = createServer();
    bus.attach(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;

    const ctx: DaemonContext = { log, bus, pty, registry, version: TEST_VERSION };
    const parking = startParking(ctx, {
      home,
      intervalMs: 3_600_000,
      killGraceMs: 30,
      psTable: async () => PS_TABLE,
    });
    const ingest = createHookIngest(ctx);
    const manager = new SessionStateManager(ctx);
    manager.attach(ingest);
    // F12 blocks the auto-retry of a session that died within 5s of starting; a session goes
    // cold long after that, and the clock is what says so.
    let clock = Date.now();
    const persistence = new Persistence(ctx, home, { handleSignals: false, now: () => clock });
    persistence.start();

    closers.push(async () => {
      parking.close();
      manager.close();
      await bus.close();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      persistence.close();
    });

    const created = registry.create({ cwd: home, name: 'repo' });
    await bindClaudeSession(ingest, created.sid, 'claude-xyz');
    registry.patch(created.sid, { lastActiveAt: created.createdAt + 1 });

    clock += 60 * MS_PER_MINUTE;
    await parking.parker.tick();
    expect(registry.get(created.sid)?.state).toBe('parked');

    const repos = createRepos(openDatabase(join(home, 'state.db')));
    const stored = repos.sessions.list().find((s) => s.sid === created.sid) as Session;
    expect(stored.state).toBe('parked');
    expect(stored.claudeSessionId).toBe('claude-xyz');

    const inbox = await connect(port);
    inboxes.push(inbox);
    inbox.send('attach', { sid: created.sid, cols: 100, rows: 30 });
    const deadline = Date.now() + 5_000;
    while (pty.spawned.length < 2 && Date.now() < deadline) await delay(20);

    const respawn = pty.spawned.at(-1) as PtySpec;
    expect(respawn.resume).toBe('claude-xyz');
    expect(registry.get(created.sid)?.state).toBe('starting');
  });
});

/**
 * The only test that runs a real process tree: `bash` stands in for `claude` (conventions), and
 * what it proves is that the RSS the activity line reports is RSS the OS actually gets back.
 */
describe('real process tree', () => {
  it('frees the measured memory', async () => {
    const home = makeHome();
    const bus = new RecordingBus();
    const pty = new PtyManager({ home, command: 'bash', pluginDir: null });
    const registry = new SessionRegistry();
    registry.bindPty(pty);
    registry.onUpsert((s) => bus.publish('session.upsert', { session: s }));

    const ctx: DaemonContext = { log, bus, pty, registry, version: TEST_VERSION };
    const parking = startParking(ctx, { home, intervalMs: 3_600_000, killGraceMs: 2_000 });
    closers.push(() => {
      parking.close();
      pty.disposeAll();
    });

    const created = registry.create({ cwd: home, name: 'shell' });
    registry.patch(created.sid, { state: 'idle', lastEventAt: 0 });
    const pid = pty.pid(created.sid) as number;
    expect(pid).toBeGreaterThan(0);

    const before = treeStats(parsePs((await run('ps', [...PS_ARGS])).stdout), pid);
    expect(before?.rssBytes).toBeGreaterThan(0);

    await parking.parker.tick();
    expect(registry.get(created.sid)?.state).toBe('parked');

    const deadline = Date.now() + 5_000;
    let after = treeStats(parsePs((await run('ps', [...PS_ARGS])).stdout), pid);
    while (after !== null && Date.now() < deadline) {
      await delay(50);
      after = treeStats(parsePs((await run('ps', [...PS_ARGS])).stdout), pid);
    }
    expect(after).toBeNull();
  });
});

const STATES: SessionState[] = ['starting', 'working', 'needs_you', 'idle', 'parked', 'dead'];

describe('policy surface', () => {
  it('covers every C4 state', () => {
    const policy: ParkingPolicy = { enabled: true, idleMinutes: 0 };
    const parkable = STATES.filter((state) => eligible(session({ state }), policy, NOW));
    expect(parkable).toEqual(['idle']);
  });
});

/**
 * A park kills the process on purpose. Persistence blocks auto-retry for a process that dies
 * right after starting (the blinking-terminal guard), and that guard used to fire on our own
 * SIGTERM: the operator parked a session and got "this session failed to start" on the way back,
 * with the resume permanently suppressed. Found by driving the real attach path, not the parker.
 */
describe('parking does not poison the resume', () => {
  it('wakes a parked session on the next attach', async () => {
    const previous = process.env['AUGDECK_CMD'];
    // A path, not a shell line: the manager execs it and appends its own args. `sleep 300`
    // would be looked up as one binary and die with code 1 before the park ever runs.
    process.env['AUGDECK_CMD'] = 'bash';
    const home = makeHome();
    const previousHome = process.env['AUGDECK_HOME'];
    process.env['AUGDECK_HOME'] = home;
    const daemon = await startDaemon({ port: 0 });
    try {
      const { registry, pty } = daemon.context;
      const created = registry.create({ cwd: tmpdir(), name: 'parked-then-woken' });
      registry.patch(created.sid, { claudeSessionId: 'conversation-1', state: 'idle' });
      await waitFor(() => pty.has(created.sid));

      const inbox = await connect(daemon.port);
      inboxes.push(inbox);
      inbox.send('session.park', { sid: created.sid });
      await waitFor(() => registry.get(created.sid)?.state === 'parked');
      await waitFor(() => !pty.has(created.sid), 10_000);

      inbox.send('attach', { sid: created.sid, cols: 80, rows: 24 });
      await waitFor(() => pty.has(created.sid), 10_000);

      expect(registry.get(created.sid)?.claudeSessionId).toBe('conversation-1');
      const banners = inbox.messages
        .filter((m) => m.t === 'pty.snapshot')
        .map((m) => Buffer.from((m.data as { snapshotB64: string }).snapshotB64, 'base64').toString());
      expect(banners.join('')).not.toContain('failed to start');
    } finally {
      await daemon.close();
      if (previous === undefined) delete process.env['AUGDECK_CMD'];
      else process.env['AUGDECK_CMD'] = previous;
      if (previousHome === undefined) delete process.env['AUGDECK_HOME'];
      else process.env['AUGDECK_HOME'] = previousHome;
    }
  });
});

async function waitFor(predicate: () => boolean, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(100);
  }
  throw new Error('timed out waiting for a condition');
}
