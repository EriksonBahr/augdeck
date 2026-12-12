import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { homePaths, type Group, type ServerMessage } from '@augdeck/shared';
import { createBus, type Bus } from '../src/bus/index.js';
import { createRepos, loadMigrations, openDatabase, version } from '../src/db/index.js';
import { attachGroups, groupNameKey, type GroupsHandle } from '../src/groups/index.js';
import { log } from '../src/log.js';
import { Persistence } from '../src/persist/index.js';
import { SessionRegistry } from '../src/state/index.js';
import type { DaemonContext } from '../src/seams.js';
import { FakePty } from './fakes.js';
import { connect, Inbox, TEST_VERSION } from './harness.js';

/** The pre-004 write, verbatim: what a daemon rolled back past this migration still runs. */
const LEGACY_INSERT = `INSERT INTO sessions (sid, name, cwd, claude_session_id, state, keep_hot,
  goal, created_at, last_event_at, parked_at, dead_at)
  VALUES (@sid, @name, @cwd, NULL, 'idle', 0, NULL, 1, 1, NULL, NULL)`;

const homes: string[] = [];
const running: Array<() => Promise<void>> = [];
const inboxes: Inbox[] = [];

afterEach(async () => {
  for (const inbox of inboxes.splice(0)) await inbox.close();
  for (const stop of running.splice(0)) await stop();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function makeHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'augdeck-f29-'));
  homes.push(home);
  return home;
}

interface Booted {
  bus: Bus;
  registry: SessionRegistry;
  groups: GroupsHandle;
  port: number;
  stop(): Promise<void>;
}

/** The order `server.ts` uses: groups before persistence, both before the socket accepts anyone. */
async function boot(home: string): Promise<Booted> {
  const pty = new FakePty();
  const registry = new SessionRegistry();
  const bus = createBus({ version: TEST_VERSION, pty, registry });
  bus.snapshotProvider('sessions', () => registry.list());
  registry.onUpsert((session) => bus.publish('session.upsert', { session }));
  registry.onRemoved((sid) => bus.publish('session.removed', { sid }));

  const server: Server = createServer();
  bus.attach(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  const ctx: DaemonContext = { log, bus, pty, registry, version: TEST_VERSION };
  const groups = attachGroups(ctx, { home });
  const persistence = new Persistence(ctx, home, { handleSignals: false });
  persistence.start();

  const stop = async (): Promise<void> => {
    await bus.close();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
    persistence.close();
    groups.close();
  };
  running.push(async () => {
    try {
      await stop();
    } catch {
      /* already torn down by the test */
    }
  });
  return { bus, registry, groups, port, stop };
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

/** Messages that arrived after `from`; the whole inbox is replayed by `waitFor` otherwise. */
function since(inbox: Inbox, from: number, t: ServerMessage['t']): ServerMessage[] {
  return inbox.messages.slice(from).filter((message) => message.t === t);
}

async function createGroup(inbox: Inbox, name: string): Promise<Group> {
  const from = inbox.messages.length;
  inbox.send('group.create', { name });
  await inbox.settle();
  const [message] = since(inbox, from, 'group.upsert');
  if (message === undefined) throw new Error(`no group.upsert for ${name}`);
  return dataOf(message, 'group.upsert').group;
}

describe('F29 acceptance 8: name normalisation and idempotent create', () => {
  it('folds trim and case into one key', () => {
    expect(groupNameKey('  Release  ')).toBe('release');
    expect(groupNameKey('RELEASE')).toBe(groupNameKey('release'));
  });

  it('answers a duplicate name with the group that already carries it', async () => {
    const booted = await boot(makeHome());
    const inbox = await client(booted.port);
    const from = inbox.messages.length;

    inbox.send('group.create', { name: 'release' });
    inbox.send('group.create', { name: '  RELEASE  ' });
    await inbox.settle();

    const groups = since(inbox, from, 'group.upsert').map((m) => dataOf(m, 'group.upsert').group);
    expect(groups).toHaveLength(2);
    expect(new Set(groups.map((g) => g.gid)).size).toBe(1);
    expect(groups.every((g) => g.name === 'release')).toBe(true);

    inbox.send('hello.client', {});
    const hello = dataOf(await inbox.waitForType('hello'), 'hello');
    expect(hello.groups).toHaveLength(1);
  });

  it('refuses a rename that collides and keeps the old name', async () => {
    const booted = await boot(makeHome());
    const inbox = await client(booted.port);
    const release = await createGroup(inbox, 'release');
    await createGroup(inbox, 'spike');

    const from = inbox.messages.length;
    inbox.send('group.rename', { gid: release.gid, name: ' SPIKE ' });
    await inbox.settle();
    expect(since(inbox, from, 'error').map((m) => dataOf(m, 'error').code)).toEqual([
      'group_exists',
    ]);
    expect(since(inbox, from, 'group.upsert')).toEqual([]);

    const before = inbox.messages.length;
    inbox.send('group.rename', { gid: release.gid, name: 'release 1.4' });
    await inbox.settle();
    const renamed = dataOf(since(inbox, before, 'group.upsert')[0] as ServerMessage, 'group.upsert');
    expect(renamed.group).toMatchObject({ gid: release.gid, name: 'release 1.4' });
  });
});

describe('F29 acceptance 1: the session is born inside the group', () => {
  it('creates the group from a typed name and lands the session in it', async () => {
    const booted = await boot(makeHome());
    const inbox = await client(booted.port);
    const from = inbox.messages.length;

    const alpha = makeHome();
    inbox.send('session.create', { cwd: alpha, name: 'alpha', groupName: ' Release ' });
    await inbox.settle();

    const group = dataOf(since(inbox, from, 'group.upsert')[0] as ServerMessage, 'group.upsert').group;
    expect(group.name).toBe('Release');
    const session = booted.registry.list()[0];
    expect(session).toMatchObject({ cwd: alpha, gid: group.gid });
  });

  it('puts the session in the picked gid and lets a second one join the same group', async () => {
    const booted = await boot(makeHome());
    const inbox = await client(booted.port);
    const group = await createGroup(inbox, 'release');

    const [a, b] = [makeHome(), makeHome()];
    inbox.send('session.create', { cwd: a, gid: group.gid });
    await inbox.settle();
    inbox.send('session.create', { cwd: b, gid: group.gid });
    await inbox.settle();

    const grouped = booted.registry.list().filter((s) => s.gid === group.gid);
    expect(grouped.map((s) => s.cwd)).toEqual([a, b]);
  });

  it('creates no group for a session refused for its folder', async () => {
    const booted = await boot(makeHome());
    const inbox = await client(booted.port);
    const from = inbox.messages.length;
    inbox.send('session.create', { cwd: join(makeHome(), 'missing'), groupName: 'Release' });
    await inbox.settle();
    expect(since(inbox, from, 'error').map((m) => dataOf(m, 'error').code)).toEqual(['bad_cwd']);
    expect(since(inbox, from, 'group.upsert')).toEqual([]);
    expect(booted.registry.list()).toEqual([]);
  });

  it('leaves a create without group fields loose', async () => {
    const booted = await boot(makeHome());
    const inbox = await client(booted.port);
    inbox.send('session.create', { cwd: makeHome() });
    await inbox.settle();
    expect(booted.registry.list().map((s) => s.gid)).toEqual([undefined]);
  });
});

describe('F29 acceptance 6 and 7: moving in, moving out and removing the folder', () => {
  it('moves a session in and back out through session.group', async () => {
    const booted = await boot(makeHome());
    const inbox = await client(booted.port);
    const group = await createGroup(inbox, 'release');
    const session = booted.registry.create({ cwd: '/tmp/a', name: 'a' });

    inbox.send('session.group', { sid: session.sid, gid: group.gid });
    await inbox.settle();
    expect(booted.registry.get(session.sid)?.gid).toBe(group.gid);

    const from = inbox.messages.length;
    inbox.send('session.group', { sid: session.sid, gid: null });
    await inbox.settle();
    expect(booted.registry.get(session.sid)?.gid).toBeUndefined();
    const upserts = since(inbox, from, 'session.upsert');
    expect(dataOf(upserts[0] as ServerMessage, 'session.upsert').session.gid).toBeUndefined();
  });

  it('refuses a gid the daemon never sent', async () => {
    const booted = await boot(makeHome());
    const inbox = await client(booted.port);
    const session = booted.registry.create({ cwd: '/tmp/a', name: 'a' });

    const from = inbox.messages.length;
    inbox.send('session.group', { sid: session.sid, gid: 'g_ghost' });
    await inbox.settle();
    expect(since(inbox, from, 'error').map((m) => dataOf(m, 'error').code)).toEqual([
      'unknown_group',
    ]);
    expect(booted.registry.get(session.sid)?.gid).toBeUndefined();
  });

  it('removes the group, keeps every session alive and loose, and kills no process', async () => {
    const booted = await boot(makeHome());
    const inbox = await client(booted.port);
    const group = await createGroup(inbox, 'release');
    const a = booted.registry.create({ cwd: '/tmp/a', name: 'a' });
    const b = booted.registry.create({ cwd: '/tmp/b', name: 'b' });
    booted.registry.patch(a.sid, { gid: group.gid });
    booted.registry.patch(b.sid, { gid: group.gid });
    await inbox.settle();

    const from = inbox.messages.length;
    inbox.send('group.remove', { gid: group.gid });
    await inbox.settle();

    expect(since(inbox, from, 'group.removed').map((m) => dataOf(m, 'group.removed').gid)).toEqual([
      group.gid,
    ]);
    const loosened = since(inbox, from, 'session.upsert').map(
      (m) => dataOf(m, 'session.upsert').session,
    );
    expect(loosened.map((s) => s.sid)).toEqual([a.sid, b.sid]);
    expect(loosened.every((s) => s.gid === undefined)).toBe(true);
    expect(booted.registry.list().map((s) => s.state)).toEqual(['starting', 'starting']);
    expect(since(inbox, from, 'session.removed')).toEqual([]);
  });
});

describe('F29 acceptance 2 and 9: groups outlive the daemon and 004 is additive', () => {
  it('brings an empty group and every gid back after a restart', async () => {
    const home = makeHome();
    const first = await boot(home);
    const inbox = await client(first.port);
    const release = await createGroup(inbox, 'release');
    const empty = await createGroup(inbox, 'spike');
    const session = first.registry.create({ cwd: '/tmp/a', name: 'a' });
    first.registry.patch(session.sid, { gid: release.gid });
    await inbox.settle();
    await first.stop();

    const second = await boot(home);
    const back = await client(second.port);
    back.send('hello.client', {});
    const hello = dataOf(await back.waitForType('hello'), 'hello');

    expect(hello.groups.map((g) => g.name)).toEqual(['release', 'spike']);
    expect(hello.groups.map((g) => g.gid)).toContain(empty.gid);
    expect(hello.sessions.map((s) => s.gid)).toEqual([release.gid]);
  });

  it('keeps an empty group after the last member leaves', async () => {
    const home = makeHome();
    const first = await boot(home);
    const inbox = await client(first.port);
    const group = await createGroup(inbox, 'release');
    const session = first.registry.create({ cwd: '/tmp/a', name: 'a' });
    first.registry.patch(session.sid, { gid: group.gid });
    await inbox.settle();

    inbox.send('session.group', { sid: session.sid, gid: null });
    await inbox.settle();
    await first.stop();

    const second = await boot(home);
    const back = await client(second.port);
    back.send('hello.client', {});
    const hello = dataOf(await back.waitForType('hello'), 'hello');
    expect(hello.groups.map((g) => g.gid)).toEqual([group.gid]);
    expect(hello.sessions.map((s) => s.gid)).toEqual([undefined]);
  });

  it('ships 004 under a name the loader accepts, with no gap before it', () => {
    const migrations = loadMigrations();
    expect(migrations.map((m) => m.version)).toEqual(migrations.map((_, i) => i + 1));
    expect(migrations.find((m) => m.version === 4)?.name).toBe('004_session-groups.sql');
  });

  it('applies 004 over a v3 database and stays writable by a daemon without it', () => {
    const path = homePaths(makeHome()).db;

    const before = new Database(path);
    for (const migration of loadMigrations().filter((m) => m.version <= 3)) {
      before.exec(migration.sql);
    }
    before.pragma('user_version = 3');
    before.prepare(LEGACY_INSERT).run({ sid: 's_old', name: 'old', cwd: '/tmp/old' });
    before.close();

    const after = openDatabase(path);
    expect(version(after)).toBe(loadMigrations().at(-1)?.version);
    const repos = createRepos(after);
    expect(repos.sessions.list().map((s) => s.sid)).toEqual(['s_old']);
    expect(repos.sessions.list()[0]?.gid).toBeUndefined();

    after.prepare(LEGACY_INSERT).run({ sid: 's_legacy', name: 'legacy', cwd: '/tmp/legacy' });
    expect(repos.sessions.list().map((s) => s.sid)).toEqual(['s_old', 's_legacy']);
    after.close();
  });
});
