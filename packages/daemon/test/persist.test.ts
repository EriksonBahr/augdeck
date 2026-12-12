import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { homePaths, PROTOCOL_VERSION, type Panel, type ServerMessage } from '@augdeck/shared';
import { createBus, type Bus } from '../src/bus/index.js';
import { createRepos, openDatabase } from '../src/db/index.js';
import { log } from '../src/log.js';
import { Persistence, readKeybindings, type PersistenceOptions } from '../src/persist/index.js';
import { PtyManager } from '../src/pty/manager.js';
import { SessionRegistry } from '../src/state/index.js';
import type { DaemonContext, PtyLike } from '../src/seams.js';
import { FakePty } from './fakes.js';
import { connect, Inbox, TEST_VERSION } from './harness.js';

const homes: string[] = [];
const running: Array<() => Promise<void>> = [];
const inboxes: Inbox[] = [];

afterEach(async () => {
  for (const inbox of inboxes.splice(0)) await inbox.close();
  for (const stop of running.splice(0)) await stop();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function makeHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'augdeck-f12-'));
  homes.push(home);
  return home;
}

interface Booted {
  bus: Bus;
  pty: FakePty;
  registry: SessionRegistry;
  persistence: Persistence;
  port: number;
  /** `kill -9`: sockets and the db handle go away with no graceful shutdown. */
  crash(): Promise<void>;
}

/** The wiring `server.ts` does, in the same order, with persistence attached last. */
async function boot(home: string, options: PersistenceOptions = {}): Promise<Booted> {
  const pty = new FakePty();
  const registry = new SessionRegistry();
  const bus = createBus({ version: TEST_VERSION, pty, registry });
  bus.snapshotProvider('sessions', () => registry.list());
  registry.onUpsert((session) => bus.publish('session.upsert', { session }));
  registry.onRemoved((sid) => bus.publish('session.removed', { sid }));

  const server = createServer();
  bus.attach(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  const ctx: DaemonContext = { log, bus, pty, registry, version: TEST_VERSION };
  const persistence = new Persistence(ctx, home, { handleSignals: false, ...options });
  persistence.start();

  const crash = async (): Promise<void> => {
    await bus.close();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
    persistence.db.close();
  };
  running.push(async () => {
    try {
      await crash();
    } catch {
      /* already torn down by the test */
    }
  });
  return { bus, pty, registry, persistence, port, crash };
}

async function client(port: number): Promise<Inbox> {
  const inbox = await connect(port);
  inboxes.push(inbox);
  return inbox;
}

function dataOf<T extends ServerMessage['t']>(
  message: ServerMessage,
  t: T,
): Extract<ServerMessage, { t: T }>['data'] {
  if (message.t !== t) throw new Error(`expected ${t}, got ${message.t}`);
  return (message as Extract<ServerMessage, { t: T }>).data;
}

function decode(b64: string): string {
  return Buffer.from(b64, 'base64').toString('utf8');
}

function panelOf(sid: string, panelId: string, title = 'Plan'): Panel {
  return {
    panelId,
    sid,
    title,
    kind: 'markdown',
    content: `# ${title}`,
    placement: 'context',
    pin: false,
    updatedAt: Date.now(),
  };
}

async function hello(inbox: Inbox) {
  inbox.send('hello.client', {});
  return dataOf(await inbox.waitForType('hello'), 'hello');
}

describe('F12 acceptance 1 and 3: nothing is lost and nothing spawns on boot', () => {
  it('restores sessions, panels and the custom layout, then resumes lazily on attach', async () => {
    const home = makeHome();
    const first = await boot(home, { snapshotIntervalMs: 20 });
    const alpha = first.registry.create({ cwd: '/tmp/alpha', name: 'alpha' });
    const beta = first.registry.create({ cwd: '/tmp/beta', name: 'beta' });
    first.registry.patch(alpha.sid, {
      claudeSessionId: 'claude-alpha',
      state: 'working',
      lastActiveAt: alpha.createdAt + 1,
    });
    first.bus.publish('panel.upsert', { panel: panelOf(alpha.sid, 'plan') });
    first.bus.publish('panel.upsert', { panel: panelOf(beta.sid, 'notes', 'Notes') });

    const saver = await client(first.port);
    saver.send('layout.save', { id: 'workspace', json: { grid: ['alpha', 'beta'] } });
    await saver.settle();

    // Scrollback reaches disk through the periodic job, which only fires past 4KB.
    first.pty.setSnapshot(alpha.sid, 'FROZEN-ALPHA-SCREEN');
    first.pty.emit(alpha.sid, new Uint8Array(5 * 1024));
    first.pty.emit(beta.sid, new Uint8Array(64));
    await delay(80);
    expect(existsSync(homePaths(home).snapshotBin(alpha.sid))).toBe(true);
    expect(existsSync(homePaths(home).snapshotBin(beta.sid))).toBe(false);

    await first.crash();

    const second = await boot(home);
    expect(second.pty.spawned).toEqual([]);

    const viewer = await client(second.port);
    const snapshot = await hello(viewer);
    expect(snapshot.sessions.map((s) => [s.name, s.state])).toEqual([
      ['alpha', 'dead'],
      ['beta', 'dead'],
    ]);
    expect(snapshot.sessions[0]?.claudeSessionId).toBe('claude-alpha');
    expect(snapshot.panels.map((p) => p.panelId).sort()).toEqual(['notes', 'plan']);
    expect(snapshot.layouts).toEqual([{ id: 'workspace', json: { grid: ['alpha', 'beta'] } }]);

    viewer.send('attach', { sid: alpha.sid, cols: 100, rows: 30 });
    const frozen = dataOf(await viewer.waitForType('pty.snapshot'), 'pty.snapshot');
    expect(decode(frozen.snapshotB64)).toContain('FROZEN-ALPHA-SCREEN');
    expect(decode(frozen.snapshotB64)).toContain('resuming this conversation');

    // The frozen screen is on the wire before the resume moves the session to `starting`.
    await viewer.waitFor((m) => m.t === 'session.upsert');
    expect(viewer.types().indexOf('pty.snapshot')).toBeLessThan(
      viewer.types().indexOf('session.upsert'),
    );
    expect(second.pty.spawned).toEqual([
      { sid: alpha.sid, cwd: '/tmp/alpha', name: 'alpha', cols: 100, rows: 30, resume: 'claude-alpha' },
    ]);
    expect(second.registry.get(alpha.sid)?.state).toBe('starting');
    // The tab nobody focused is still cold.
    expect(second.registry.get(beta.sid)?.state).toBe('dead');
  });

  it('does not treat a deliberate park as a session that failed to start', async () => {
    const home = makeHome();
    const booted = await boot(home);
    const session = booted.registry.create({ cwd: '/tmp/parked', name: 'parked' });
    booted.registry.patch(session.sid, { state: 'starting' });
    booted.registry.patch(session.sid, {
      claudeSessionId: 'claude-parked',
      lastActiveAt: session.createdAt + 1,
    });

    // What F13 does: mark parked, then kill. The SIGTERM is ours and lands inside the window
    // that guards against a start loop -- counting it would block the way back.
    booted.registry.patch(session.sid, { state: 'parked' });
    booted.pty.kill(session.sid);
    booted.pty.exit(session.sid, 143);

    const viewer = await client(booted.port);
    viewer.send('attach', { sid: session.sid, cols: 80, rows: 24 });
    const frozen = dataOf(await viewer.waitForType('pty.snapshot'), 'pty.snapshot');
    expect(decode(frozen.snapshotB64)).not.toContain('failed to start');
    expect(booted.pty.spawned.at(-1)).toMatchObject({ resume: 'claude-parked' });
  });

  it('warns in the terminal when there is no conversation to resume', async () => {
    const home = makeHome();
    const first = await boot(home);
    const session = first.registry.create({ cwd: '/tmp/solo', name: 'solo' });
    await first.crash();

    const second = await boot(home);
    const viewer = await client(second.port);
    viewer.send('attach', { sid: session.sid, cols: 80, rows: 24 });
    const frozen = dataOf(await viewer.waitForType('pty.snapshot'), 'pty.snapshot');
    expect(decode(frozen.snapshotB64)).toContain('starting a new one');
    expect(second.pty.spawned[0]).not.toHaveProperty('resume');
  });
});

describe('F12 acceptance 1: the frozen screen is a real terminal snapshot', () => {
  it('serves the scrollback of a session whose shell is long gone', async () => {
    const home = makeHome();
    const pty = new PtyManager({
      home,
      command: 'bash',
      pluginDir: null,
      env: { ...process.env, HOME: home, HISTFILE: '/dev/null' },
    });
    const registry = new SessionRegistry();
    const bus = createBus({ version: TEST_VERSION, pty, registry });
    bus.snapshotProvider('sessions', () => registry.list());
    registry.onUpsert((session) => bus.publish('session.upsert', { session }));
    const ctx: DaemonContext = { log, bus, pty: pty as PtyLike, registry, version: TEST_VERSION };
    const persistence = new Persistence(ctx, home, { handleSignals: false });
    persistence.start();

    const session = registry.create({ cwd: home, name: 'real' });
    pty.write(session.sid, 'echo augdeck-marker\r');
    const deadline = Date.now() + 10_000;
    while (!pty.snapshot(session.sid).includes('augdeck-marker')) {
      if (Date.now() > deadline) throw new Error('bash never echoed the marker');
      await delay(50);
    }

    persistence.close();
    pty.disposeAll();
    await bus.close();

    const second = await boot(home);
    const viewer = await client(second.port);
    viewer.send('attach', { sid: session.sid, cols: 80, rows: 24 });
    const frozen = dataOf(await viewer.waitForType('pty.snapshot'), 'pty.snapshot');
    expect(decode(frozen.snapshotB64)).toContain('augdeck-marker');
  });
});

describe('F12 acceptance 5: write-through under a burst', () => {
  it('keeps the db consistent and the socket answering', async () => {
    const home = makeHome();
    const booted = await boot(home);
    const session = booted.registry.create({ cwd: '/tmp/alpha', name: 'alpha' });
    const viewer = await client(booted.port);
    await hello(viewer);

    const total = 500;
    let worst = 0;
    const started = performance.now();
    for (let i = 0; i < total; i += 1) {
      const at = performance.now();
      booted.bus.publish('panel.upsert', { panel: panelOf(session.sid, `p-${i}`, `Panel ${i}`) });
      worst = Math.max(worst, performance.now() - at);
    }
    const perOp = (performance.now() - started) / total;

    const repoStarted = performance.now();
    for (let i = 0; i < total; i += 1) {
      booted.persistence.repos.panels.upsert(panelOf(session.sid, `p-${i}`, `Panel ${i}`));
    }
    const perWrite = (performance.now() - repoStarted) / total;

    console.log(
      `[F12 acceptance 5] ${total} panel upserts: ${perOp.toFixed(3)} ms/op end to end, ` +
        `${perWrite.toFixed(3)} ms/op sqlite only, worst single op ${worst.toFixed(3)} ms`,
    );
    // Logged, not asserted: this acceptance is that the burst loses no write and never blocks the
    // socket, and both are checked below. A ms/op ceiling asserts the hardware -- it held here and
    // broke a release on a shared CI runner at 62ms against a 50ms bar.

    viewer.send('ping', {});
    await viewer.waitForType('pong');

    const db = openDatabase(homePaths(home).db);
    const rows = (db.prepare('SELECT COUNT(*) AS n FROM panels').get() as { n: number }).n;
    db.close();
    expect(rows).toBe(total);
  });
});

describe('write-through details', () => {
  it('serves the workspace layout back from sqlite and overwrites it', async () => {
    const home = makeHome();
    const booted = await boot(home);
    const saver = await client(booted.port);
    saver.send('layout.save', { id: 'workspace', json: { v: 1 } });
    saver.send('layout.save', { id: 'workspace', json: { v: 2 } });
    await saver.settle();

    const snapshot = await hello(saver);
    expect(snapshot.layouts).toEqual([{ id: 'workspace', json: { v: 2 } }]);
  });

  it('refuses a named layout and never offers one an older build stored', async () => {
    const home = makeHome();
    const booted = await boot(home);
    booted.persistence.repos.layouts.save('review', { ui: { context: true } }, 1);
    const saver = await client(booted.port);
    saver.send('layout.save', { id: 'workspace', json: { v: 1 } });
    const named = { id: 'deep', json: { v: 9 } };
    saver.sendRaw(JSON.stringify({ v: PROTOCOL_VERSION, seq: 0, ts: 0, t: 'layout.save', data: named }));
    const refused = dataOf(await saver.waitForType('error'), 'error');
    expect(refused.code).toBe('bad_message');

    const snapshot = await hello(saver);
    expect(snapshot.layouts).toEqual([{ id: 'workspace', json: { v: 1 } }]);
    expect(booted.persistence.repos.layouts.get('deep')).toBeUndefined();
  });

  it('archives the raw log and forgets the rows when a session is closed', async () => {
    const home = makeHome();
    const booted = await boot(home);
    const session = booted.registry.create({ cwd: '/tmp/alpha', name: 'alpha' });
    booted.bus.publish('panel.upsert', { panel: panelOf(session.sid, 'plan') });

    const paths = homePaths(home);
    mkdirSync(paths.sessionDir(session.sid), { recursive: true });
    writeFileSync(paths.outputLog(session.sid), 'raw pty bytes');
    writeFileSync(`${paths.outputLog(session.sid)}.1`, 'older generation');

    const viewer = await client(booted.port);
    viewer.send('session.close', { sid: session.sid });
    await viewer.waitForType('session.removed');

    expect(existsSync(paths.sessionDir(session.sid))).toBe(false);
    expect(existsSync(join(paths.archiveDir(session.sid), 'output.log'))).toBe(true);
    expect(existsSync(join(paths.archiveDir(session.sid), 'output.log.1'))).toBe(true);
    expect(booted.persistence.repos.sessions.list()).toEqual([]);
    expect(booted.persistence.repos.panels.list()).toEqual([]);
  });

  it('reports the previous shutdown and snapshots on the graceful one', async () => {
    const home = makeHome();
    const first = await boot(home);
    const session = first.registry.create({ cwd: '/tmp/alpha', name: 'alpha' });
    first.pty.setSnapshot(session.sid, 'LAST-SCREEN');
    first.persistence.close();

    expect(existsSync(homePaths(home).snapshotBin(session.sid))).toBe(true);
    const db = openDatabase(homePaths(home).db);
    expect(createRepos(db).kv.get('daemon.shutdown')).toBe('clean');
    db.close();
  });
});

describe('keybindings (C1 hello)', () => {
  it('reads the raw object, and never throws on a broken file', () => {
    const home = makeHome();
    expect(readKeybindings(home)).toBeNull();

    writeFileSync(homePaths(home).keybindings, '{"leader":"ctrl+space","bindings":{"a":"b"}}');
    expect(readKeybindings(home)).toEqual({ leader: 'ctrl+space', bindings: { a: 'b' } });

    writeFileSync(homePaths(home).keybindings, '{ not json');
    expect(readKeybindings(home)).toBeNull();

    writeFileSync(homePaths(home).keybindings, '["nope"]');
    expect(readKeybindings(home)).toBeNull();
  });
});
