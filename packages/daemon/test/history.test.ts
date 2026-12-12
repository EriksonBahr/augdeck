import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { homePaths, type ServerData, type ServerMessage, type Session } from '@augdeck/shared';
import { createBus, type Bus } from '../src/bus/index.js';
import { createRepos, loadMigrations, openDatabase, version } from '../src/db/index.js';
import { createHookIngest, type HookIngest } from '../src/hooks/index.js';
import { log } from '../src/log.js';
import {
  archivable,
  DEFAULT_ARCHIVE_POLICY,
  MS_PER_DAY,
  MS_PER_MINUTE,
  ParkingConfig,
  startParking,
  type ArchiveGuard,
} from '../src/parking/index.js';
import { Persistence } from '../src/persist/index.js';
import { reduce, SessionRegistry, SessionStateManager, type StateEvent } from '../src/state/index.js';
import type { DaemonContext } from '../src/seams.js';
import { startDaemon } from '../src/server.js';
import { FakePty } from './fakes.js';
import { connect, Inbox, TEST_VERSION } from './harness.js';

const NOW = 1_760_000_000_000;
const DAY = MS_PER_DAY;

const homes: string[] = [];
const closers: Array<() => void | Promise<void>> = [];
const inboxes: Inbox[] = [];

afterEach(async () => {
  for (const inbox of inboxes.splice(0)) await inbox.close();
  for (const close of closers.splice(0).reverse()) await close();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function makeHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'augdeck-f33-'));
  homes.push(home);
  return home;
}

function session(overrides: Partial<Session> = {}): Session {
  return {
    sid: 's_old',
    name: 'old',
    cwd: '/tmp/old',
    state: 'parked',
    needsYou: [],
    flags: { unread: false, compacting: false, bgTasks: 0, keepHot: false },
    createdAt: NOW - 30 * DAY,
    lastEventAt: NOW - 10 * DAY,
    lastActiveAt: NOW - 10 * DAY,
    ...overrides,
  };
}

const GUARD: ArchiveGuard = { afterDays: 7, quietMinutes: 120, focusedSid: null };
const FLAGS = { unread: false, compacting: false, bgTasks: 0, keepHot: false };

/* ------------------------------ eligibility (pure) ------------------------------ */

describe('C4 2.3.0 archive eligibility', () => {
  const table: Array<[string, Session, boolean]> = [
    ['parked, inactive past afterDays', session(), true],
    ['dead, inactive past afterDays', session({ state: 'dead' }), true],
    ['idle with a live process, cold', session({ state: 'idle' }), true],
    ['starting for days with nothing happening', session({ state: 'starting' }), true],
    ['exactly at the threshold', session({ lastActiveAt: NOW - 7 * DAY, lastEventAt: NOW - 7 * DAY }), true],
    ['an hour short of the threshold', session({ lastActiveAt: NOW - 7 * DAY + 3_600_000 }), false],
    ['working', session({ state: 'working' }), false],
    ['needs_you on a permission', session({ state: 'needs_you', needsYou: ['permission'] }), false],
    ['needs_you on a question that outlived the turn', session({ state: 'needs_you', needsYou: ['idle_prompt'] }), false],
    ['a pending source on an idle session', session({ state: 'idle', needsYou: ['idle_prompt'] }), false],
    ['background tasks', session({ state: 'idle', flags: { ...FLAGS, bgTasks: 1 } }), false],
    ['keepHot', session({ flags: { ...FLAGS, keepHot: true } }), false],
    ['already archived', session({ archivedAt: NOW - DAY }), false],
    ['opened a minute ago (lazy resume), old activity', session({ state: 'idle', lastEventAt: NOW - MS_PER_MINUTE }), false],
    ['parked inside the parking window', session({ lastEventAt: NOW - 119 * MS_PER_MINUTE }), false],
    ['restored a day ago, activity ten days old', session({ restoredAt: NOW - DAY }), false],
    ['restored eight days ago and left alone', session({ restoredAt: NOW - 8 * DAY }), true],
    ['older daemon row without lastActiveAt', session({ lastActiveAt: undefined, lastEventAt: NOW - 9 * DAY }), true],
    ['unread does not keep it', session({ flags: { ...FLAGS, unread: true } }), true],
  ];

  for (const [name, candidate, expected] of table) {
    it(`${expected ? 'archives' : 'keeps'}: ${name}`, () => {
      expect(archivable(candidate, GUARD, NOW)).toBe(expected);
    });
  }

  it('never takes the session a viewer is looking at', () => {
    expect(archivable(session(), { ...GUARD, focusedSid: 's_old' }, NOW)).toBe(false);
    expect(archivable(session(), { ...GUARD, focusedSid: 's_other' }, NOW)).toBe(true);
  });

  it('honours a fractional afterDays, which is how a live check runs in seconds', () => {
    const fresh = session({ lastActiveAt: NOW - 10_000, lastEventAt: NOW - 10_000 });
    expect(archivable(fresh, { afterDays: 5 / 86_400, quietMinutes: 0, focusedSid: null }, NOW)).toBe(true);
    expect(archivable(fresh, { afterDays: 20 / 86_400, quietMinutes: 0, focusedSid: null }, NOW)).toBe(false);
  });
});

/* ------------------------------ what moves lastActiveAt ------------------------------ */

describe('C4 2.3.0 lastActiveAt is real activity only', () => {
  const OLD = NOW - 10 * DAY;
  const base = (overrides: Partial<Session> = {}): Session =>
    session({ state: 'idle', lastActiveAt: OLD, lastEventAt: OLD, ...overrides });
  const hook = (name: string, body: Record<string, unknown> = {}): StateEvent => ({
    kind: 'hook',
    name,
    body,
    at: NOW,
    focused: false,
  });

  const moves: Array<[string, Partial<Session>, StateEvent]> = [
    ['UserPromptSubmit', {}, hook('UserPromptSubmit')],
    ['PreToolUse', { state: 'working' }, hook('PreToolUse', { tool_name: 'Bash' })],
    ['PostToolUse', { state: 'working' }, hook('PostToolUse', { tool_name: 'Bash' })],
    ['Stop', { state: 'working' }, hook('Stop')],
    ['an answered permission', { state: 'needs_you', needsYou: ['permission'] }, hook('PermissionDenied')],
    ['a subagent starting', { state: 'working' }, hook('SubagentStart')],
    ['a compaction', {}, hook('PreCompact')],
  ];
  for (const [name, from, event] of moves) {
    it(`moves on ${name}`, () => {
      expect(reduce(base(from), event).lastActiveAt).toBe(NOW);
    });
  }

  const stays: Array<[string, Partial<Session>, StateEvent]> = [
    ['SessionStart of a lazy resume', { state: 'starting' }, hook('SessionStart', { source: 'resume' })],
    ['SessionStart of a fresh start', { state: 'starting' }, hook('SessionStart', { source: 'startup' })],
    // Outside a turn it is no event at all (C4 3.0.1): the reducer test covers that.
    ['an idle reminder', { state: 'working' }, hook('Notification', { message: 'Claude is waiting for your input' })],
    ['a redrawn message', {}, hook('MessageDisplay', { message: 'old text' })],
    ['SessionEnd', {}, hook('SessionEnd')],
    ['a park', {}, { kind: 'action', action: 'park', at: NOW }],
    ['a resume', { state: 'parked' }, { kind: 'action', action: 'resume', at: NOW }],
    ['a kill', {}, { kind: 'action', action: 'kill', at: NOW }],
    ['the process exiting', {}, { kind: 'exit', at: NOW }],
  ];
  for (const [name, from, event] of stays) {
    it(`stays on ${name}`, () => {
      const next = reduce(base(from), event);
      expect(next.lastActiveAt).toBe(OLD);
      // Still events: parking keeps its own clock.
      expect(next.lastEventAt).toBe(NOW);
    });
  }
});

/* ------------------------------ migration 005 ------------------------------ */

/** The 004-era write, verbatim: what a daemon rolled back past 005 still runs. */
const V4_INSERT = `INSERT INTO sessions (sid, name, cwd, claude_session_id, state, keep_hot, goal, gid,
  created_at, last_event_at, parked_at, dead_at)
  VALUES (@sid, @name, @cwd, 'c-1', 'parked', 0, NULL, NULL, 1, @at, NULL, NULL)`;

describe('migration 005 (C5 2.3.0)', () => {
  it('ships under a name the loader accepts, right after 004', () => {
    const migrations = loadMigrations();
    expect(migrations.map((m) => m.version)).toEqual(migrations.map((_, i) => i + 1));
    expect(migrations.find((m) => m.version === 5)?.name).toBe('005_session-history.sql');
  });

  it('applies over a v4 database, backfills activity and leaves everything visible', () => {
    const path = homePaths(makeHome()).db;
    const before = new Database(path);
    for (const migration of loadMigrations().filter((m) => m.version <= 4)) before.exec(migration.sql);
    before.pragma('user_version = 4');
    before.prepare(V4_INSERT).run({ sid: 's_v4', name: 'v4', cwd: '/tmp/v4', at: 4242 });
    before.close();

    const after = openDatabase(path);
    closers.push(() => after.close());
    expect(version(after)).toBe(5);
    const [row] = createRepos(after).sessions.list();
    expect(row).toMatchObject({ sid: 's_v4', lastEventAt: 4242, lastActiveAt: 4242, claudeSessionId: 'c-1' });
    expect(row?.archivedAt).toBeUndefined();
    expect(row?.restoredAt).toBeUndefined();
  });

  it('stays writable by a daemon without it, and that write keeps the archive stamp', () => {
    const path = homePaths(makeHome()).db;
    const db = openDatabase(path);
    closers.push(() => db.close());
    const repos = createRepos(db);
    repos.sessions.upsert(session({ sid: 's_a', archivedAt: NOW }), NOW);

    db.prepare(V4_INSERT).run({ sid: 's_legacy', name: 'legacy', cwd: '/tmp/legacy', at: 7 });
    // The rolled-back daemon's upsert never names the new columns, so it cannot clear them.
    db.prepare(`UPDATE sessions SET last_event_at = ? WHERE sid = 's_a'`).run(NOW + 1);

    const bySid = Object.fromEntries(repos.sessions.list().map((s) => [s.sid, s]));
    expect(bySid['s_legacy']?.lastActiveAt).toBeUndefined();
    expect(bySid['s_a']?.archivedAt).toBe(NOW);
  });

  it('round-trips the three new fields and clears them back to NULL', () => {
    const db = openDatabase(homePaths(makeHome()).db);
    closers.push(() => db.close());
    const repos = createRepos(db);
    repos.sessions.upsert(
      session({ lastActiveAt: 111, archivedAt: 222, restoredAt: 333, gid: 'g_1' }),
      NOW,
    );
    expect(repos.sessions.list()[0]).toMatchObject({
      lastActiveAt: 111,
      archivedAt: 222,
      restoredAt: 333,
      gid: 'g_1',
    });

    repos.sessions.upsert(session({ lastActiveAt: 111, gid: 'g_1' }), NOW);
    const [cleared] = repos.sessions.list();
    expect(cleared?.archivedAt).toBeUndefined();
    expect(cleared?.restoredAt).toBeUndefined();
  });
});

/* ------------------------------ the daemon side, wired ------------------------------ */

interface Rig {
  bus: Bus;
  pty: FakePty;
  registry: SessionRegistry;
  parking: ReturnType<typeof startParking>;
  persistence: Persistence;
  ingest: HookIngest;
  port: number;
  clock: { now: number };
  stop: () => Promise<void>;
}

/**
 * `server.ts` wiring, minus hono and real processes: the provider `server.ts` installs, then
 * parking (which replaces it), then persistence. The clock is injected; nothing waits on time.
 */
async function rig(
  home: string,
  config: Record<string, unknown> = { archive: { afterDays: 7 }, parking: { idleMinutes: 120 } },
): Promise<Rig> {
  writeFileSync(homePaths(home).config, JSON.stringify(config));
  const clock = { now: NOW };
  const pty = new FakePty();
  const registry = new SessionRegistry();
  registry.bindPty(pty);
  const bus = createBus({ version: TEST_VERSION, pty, registry });
  bus.snapshotProvider('sessions', () => registry.list());
  registry.onUpsert((s) => bus.publish('session.upsert', { session: s }));
  registry.onRemoved((sid) => bus.publish('session.removed', { sid }));
  const ctx: DaemonContext = { log, bus, pty, registry, version: TEST_VERSION };

  const parking = startParking(ctx, {
    home,
    intervalMs: 3_600_000,
    killGraceMs: 10,
    now: () => clock.now,
    psTable: async () => [],
  });
  const ingest = createHookIngest(ctx);
  const manager = new SessionStateManager(ctx);
  manager.attach(ingest);
  const persistence = new Persistence(ctx, home, {
    now: () => clock.now,
    handleSignals: false,
    snapshotIntervalMs: 3_600_000,
  });
  persistence.start();

  const server: Server = createServer();
  bus.attach(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    await bus.close();
    parking.close();
    manager.close();
    persistence.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  closers.push(stop);
  return { bus, pty, registry, parking, persistence, ingest, port, clock, stop };
}

/** A tab from long ago: born, bound to a conversation, foldered, then left alone. */
function seedOld(r: Rig, overrides: Partial<Session> = {}): string {
  const created = r.registry.create({ cwd: '/tmp/old', name: 'old' });
  r.registry.patch(created.sid, {
    state: 'idle',
    claudeSessionId: 'conversation-1',
    gid: 'g_release',
    createdAt: NOW - 30 * DAY,
    lastEventAt: NOW - 10 * DAY,
    lastActiveAt: NOW - 10 * DAY,
    ...overrides,
  });
  return created.sid;
}

async function client(port: number): Promise<Inbox> {
  const inbox = await connect(port);
  inboxes.push(inbox);
  return inbox;
}

function dataOf<T extends ServerMessage['t']>(message: ServerMessage, t: T): ServerData[T] {
  expect(message.t).toBe(t);
  return message.data as ServerData[T];
}

async function hello(port: number): Promise<ServerData['hello']> {
  const inbox = await client(port);
  inbox.send('hello.client', {});
  return dataOf(await inbox.waitForType('hello'), 'hello');
}

async function history(inbox: Inbox): Promise<Session[]> {
  const seen = inbox.messages.length;
  inbox.send('session.history', {});
  const reply = await inbox.waitFor(
    (m) => m.t === 'session.history.ok' && inbox.messages.indexOf(m) >= seen,
  );
  return dataOf(reply, 'session.history.ok').sessions;
}

describe('F33 auto-archive', () => {
  it('parks and archives a tab nobody worked in, keeping what a restore needs', async () => {
    const r = await rig(makeHome());
    const sid = seedOld(r);
    expect(r.pty.has(sid)).toBe(true);

    expect(await r.parking.archiver.tick()).toEqual([sid]);

    const archived = r.registry.get(sid) as Session;
    expect(archived).toMatchObject({
      state: 'parked',
      archivedAt: NOW,
      claudeSessionId: 'conversation-1',
      gid: 'g_release',
      lastActiveAt: NOW - 10 * DAY,
    });
    expect(r.pty.has(sid)).toBe(false);
    expect(r.persistence.repos.sessions.list().find((s) => s.sid === sid)?.archivedAt).toBe(NOW);
  });

  it('leaves a session in use alone', async () => {
    const r = await rig(makeHome());
    const sid = seedOld(r);
    r.ingest.enqueue({ event: 'UserPromptSubmit', sid, raw: '{}', receivedAt: NOW });
    await r.ingest.drained();
    expect(r.registry.get(sid)).toMatchObject({ state: 'working', lastActiveAt: NOW });

    r.clock.now = NOW + 30 * DAY;
    expect(await r.parking.archiver.tick()).toEqual([]);
    expect(r.registry.get(sid)?.archivedAt).toBeUndefined();
  });

  it('does nothing when disabled in config.json', async () => {
    const r = await rig(makeHome(), { archive: { enabled: false } });
    const sid = seedOld(r);
    expect(await r.parking.archiver.tick()).toEqual([]);
    expect(r.registry.get(sid)?.archivedAt).toBeUndefined();
  });
});

describe('F33 opening an old tab is not activity', () => {
  it('a lazy resume leaves lastActiveAt alone, and the tab goes back once the parking window passes', async () => {
    const r = await rig(makeHome());
    const sid = seedOld(r, { state: 'parked' });
    r.pty.dispose(sid);

    const inbox = await client(r.port);
    inbox.send('attach', { sid, cols: 80, rows: 24 });
    await inbox.waitForType('attach.ok');
    expect(r.pty.has(sid)).toBe(true);
    r.ingest.enqueue({
      event: 'SessionStart',
      sid,
      raw: JSON.stringify({ session_id: 'conversation-1', source: 'resume' }),
      receivedAt: NOW,
    });
    await r.ingest.drained();

    const opened = r.registry.get(sid) as Session;
    expect(opened.state).toBe('idle');
    expect(opened.lastEventAt).toBe(NOW);
    expect(opened.lastActiveAt).toBe(NOW - 10 * DAY);

    r.clock.now = NOW + MS_PER_MINUTE;
    expect(await r.parking.archiver.tick()).toEqual([]);

    r.clock.now = NOW + 120 * MS_PER_MINUTE;
    expect(await r.parking.archiver.tick()).toEqual([sid]);
    expect(r.registry.get(sid)?.state).toBe('parked');
  });

  it('an attach never wakes an archived session', async () => {
    const r = await rig(makeHome());
    const sid = seedOld(r);
    await r.parking.archiver.tick();
    const spawned = r.pty.spawned.length;

    const inbox = await client(r.port);
    inbox.send('attach', { sid, cols: 80, rows: 24 });
    const frozen = dataOf(await inbox.waitForType('pty.snapshot'), 'pty.snapshot');
    expect(Buffer.from(frozen.snapshotB64, 'base64').toString()).toContain('archived');
    await inbox.waitForType('attach.ok');
    expect(r.pty.spawned.length).toBe(spawned);
    expect(r.registry.get(sid)?.state).toBe('parked');
  });
});

describe('F33 history on the wire (C1 2.5.0)', () => {
  it('hello leaves archived sessions out and session.history brings them', async () => {
    const r = await rig(makeHome());
    const old = seedOld(r);
    const fresh = r.registry.create({ cwd: '/tmp/fresh', name: 'fresh' });
    r.registry.patch(fresh.sid, { lastActiveAt: NOW, lastEventAt: NOW, state: 'idle' });
    await r.parking.archiver.tick();

    const snapshot = await hello(r.port);
    expect(snapshot.sessions.map((s) => s.sid)).toEqual([fresh.sid]);

    const inbox = await client(r.port);
    const listed = await history(inbox);
    expect(listed.map((s) => s.sid)).toEqual([old]);
    expect(listed[0]?.archivedAt).toBe(NOW);
  });

  it('lists the history by most recent activity first', async () => {
    const r = await rig(makeHome());
    const older = seedOld(r, { lastActiveAt: NOW - 20 * DAY, lastEventAt: NOW - 20 * DAY });
    const newer = seedOld(r, { lastActiveAt: NOW - 9 * DAY, lastEventAt: NOW - 9 * DAY });
    await r.parking.archiver.tick();

    const inbox = await client(r.port);
    expect((await history(inbox)).map((s) => s.sid)).toEqual([newer, older]);
  });

  it('a manual archive takes a live session with fresh activity, parking it first', async () => {
    const r = await rig(makeHome());
    const sid = seedOld(r, { lastActiveAt: NOW, lastEventAt: NOW });
    const inbox = await client(r.port);

    inbox.send('session.archive', { sid });
    const upsert = await inbox.waitFor(
      (m) => m.t === 'session.upsert' && m.data.session.archivedAt !== undefined,
    );
    expect(dataOf(upsert, 'session.upsert').session).toMatchObject({ sid, state: 'parked' });
    expect(r.pty.has(sid)).toBe(false);
  });

  it('answers an unknown sid with an error', async () => {
    const r = await rig(makeHome());
    const inbox = await client(r.port);
    inbox.send('session.archive', { sid: 's_nope' });
    const first = await inbox.waitForType('error');
    expect(dataOf(first, 'error').code).toBe('unknown_session');
    inbox.send('session.restore', { sid: 's_nope' });
    const second = await inbox.waitFor((m) => m.t === 'error' && m !== first);
    expect(dataOf(second, 'error').code).toBe('unknown_session');
  });
});

describe('F33 restore', () => {
  it('brings the tab back parked, untouched, and the next tick does not take it again', async () => {
    const r = await rig(makeHome());
    const sid = seedOld(r);
    await r.parking.archiver.tick();
    const inbox = await client(r.port);

    r.clock.now = NOW + DAY;
    inbox.send('session.restore', { sid });
    const back = dataOf(
      await inbox.waitFor((m) => m.t === 'session.upsert' && m.data.session.archivedAt === undefined),
      'session.upsert',
    ).session;
    expect(back).toMatchObject({
      sid,
      state: 'parked',
      restoredAt: NOW + DAY,
      claudeSessionId: 'conversation-1',
      gid: 'g_release',
      // Restoring is not work on the conversation: the history said 10d, the tab still says so.
      lastActiveAt: NOW - 10 * DAY,
    });
    expect((await hello(r.port)).sessions.map((s) => s.sid)).toEqual([sid]);

    expect(await r.parking.archiver.tick()).toEqual([]);
    r.clock.now = NOW + DAY + 7 * DAY - 1;
    expect(await r.parking.archiver.tick()).toEqual([]);

    // The grace is a fresh afterDays, not forever: left alone, it goes back.
    r.clock.now = NOW + DAY + 7 * DAY;
    expect(await r.parking.archiver.tick()).toEqual([sid]);
  });

  it('a restore that is followed by work counts from the work', async () => {
    const r = await rig(makeHome());
    const sid = seedOld(r);
    await r.parking.archiver.tick();
    r.parking.archiver.restore(sid);
    r.registry.patch(sid, { state: 'idle' });
    r.ingest.enqueue({ event: 'UserPromptSubmit', sid, raw: '{}', receivedAt: NOW + 3 * DAY });
    r.ingest.enqueue({ event: 'Stop', sid, raw: '{}', receivedAt: NOW + 3 * DAY });
    await r.ingest.drained();

    r.clock.now = NOW + 9 * DAY;
    expect(await r.parking.archiver.tick()).toEqual([]);
    r.clock.now = NOW + 10 * DAY;
    expect(await r.parking.archiver.tick()).toEqual([sid]);
  });
});

describe('F33 survives a restart', () => {
  it('an archived session comes back archived, out of hello and in the history', async () => {
    const home = makeHome();
    const first = await rig(home);
    const sid = seedOld(first);
    await first.parking.archiver.tick();
    await first.stop();

    const second = await rig(home);
    expect(second.registry.get(sid)).toMatchObject({
      archivedAt: NOW,
      claudeSessionId: 'conversation-1',
      gid: 'g_release',
      lastActiveAt: NOW - 10 * DAY,
    });
    expect((await hello(second.port)).sessions).toEqual([]);
    const inbox = await client(second.port);
    expect((await history(inbox)).map((s) => s.sid)).toEqual([sid]);
    // Booting is not activity either.
    expect(await second.parking.archiver.tick()).toEqual([]);
  });
});

describe('F33 the real server wiring', () => {
  // The hello filter rides on registration order inside `server.ts`; this boots that file.
  it('hello from startDaemon leaves archived sessions out', async () => {
    const daemon = await startDaemon({ port: 0 });
    closers.push(() => daemon.close());
    daemon.context.registry.upsert(session({ sid: 's_archived', archivedAt: NOW }));
    daemon.context.registry.upsert(session({ sid: 's_visible' }));

    expect((await hello(daemon.port)).sessions.map((s) => s.sid)).toEqual(['s_visible']);
    const inbox = await client(daemon.port);
    expect((await history(inbox)).map((s) => s.sid)).toEqual(['s_archived']);
  });
});

describe('archive config (config.json)', () => {
  it('defaults when the block is absent', () => {
    const config = new ParkingConfig(log, makeHome());
    config.start();
    closers.push(() => config.close());
    expect(config.archive()).toEqual(DEFAULT_ARCHIVE_POLICY);
    expect(DEFAULT_ARCHIVE_POLICY).toEqual({ enabled: true, afterDays: 7 });
  });

  it('reads the archive block, and a bad one never resets parking', () => {
    const home = makeHome();
    writeFileSync(
      homePaths(home).config,
      JSON.stringify({ parking: { idleMinutes: 5 }, archive: { afterDays: 0.5 } }),
    );
    const config = new ParkingConfig(log, home);
    config.start();
    closers.push(() => config.close());
    expect(config.archive()).toEqual({ enabled: true, afterDays: 0.5 });

    writeFileSync(
      homePaths(home).config,
      JSON.stringify({ parking: { idleMinutes: 5 }, archive: { afterDays: 'soon' } }),
    );
    config.reload();
    expect(config.archive()).toEqual(DEFAULT_ARCHIVE_POLICY);
    expect(config.current().idleMinutes).toBe(5);
  });

  it('hot-reloads with the parking block', async () => {
    const home = makeHome();
    writeFileSync(homePaths(home).config, JSON.stringify({ archive: { afterDays: 7 } }));
    const config = new ParkingConfig(log, home, 1);
    config.start();
    closers.push(() => config.close());

    writeFileSync(homePaths(home).config, JSON.stringify({ archive: { enabled: false, afterDays: 1 } }));
    // The reload path a real filesystem event takes; `fs.watch` delivery is not under test.
    config.notifyChanged('config.json');
    await new Promise<void>((resolve) => {
      const poll = (): void => {
        if (config.archive().afterDays === 1) resolve();
        else setTimeout(poll, 5);
      };
      poll();
    });
    expect(config.archive()).toEqual({ enabled: false, afterDays: 1 });
  });
});
