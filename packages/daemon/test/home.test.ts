import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { augdeckHome, LEGACY_HOME_DIR, resolveAugdeckHome, type Session } from '@augdeck/shared';
import { createRepos, openDatabase } from '../src/db/index.js';
import { pinHome, type PinHomeOptions } from '../src/home.js';
import { DAEMON_ID_KEY } from '../src/identity.js';
import { log } from '../src/log.js';
import { startDaemon } from '../src/server.js';
import { connect } from './harness.js';

/**
 * Every machine here is a throwaway directory standing in for the user's home, passed as `HOME`.
 * The operator's real `~/.augdeck` and its legacy sibling are never named.
 */

const users: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const user of users.splice(0)) rmSync(user, { recursive: true, force: true });
});

function machine() {
  const user = realpathSync(mkdtempSync(join(tmpdir(), 'augdeck-home-')));
  users.push(user);
  return {
    user,
    home: join(user, '.augdeck'),
    legacy: join(user, LEGACY_HOME_DIR),
    env: { HOME: user } as Record<string, string | undefined>,
  };
}

function put(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** The real disk, with every path the rule asks about recorded. */
function recordDisk() {
  const asked: string[] = [];
  const exists = (path: string): boolean => {
    asked.push(path);
    return existsSync(path);
  };
  return { asked, exists };
}

function recordLog() {
  const logged: Array<{ fields: Record<string, unknown>; message: string }> = [];
  const info = (fields: Record<string, unknown>, message: string): void => {
    logged.push({ fields, message });
  };
  return { logged, log: { info } as unknown as PinHomeOptions['log'] };
}

describe('the home rule', () => {
  it('takes an explicit AUGDECK_HOME without looking at the disk', () => {
    const m = machine();
    put(join(m.legacy, 'state.db'), 'legacy');
    const elsewhere = join(m.user, 'elsewhere');
    const disk = recordDisk();

    expect(resolveAugdeckHome({ ...m.env, AUGDECK_HOME: elsewhere }, disk.exists)).toBe(elsewhere);
    expect(disk.asked).toEqual([]);
  });

  it('takes an explicit AUGDECK_HOME naming the default home even when only the legacy one has a db', () => {
    const m = machine();
    put(join(m.legacy, 'state.db'), 'legacy');
    const disk = recordDisk();

    expect(resolveAugdeckHome({ ...m.env, AUGDECK_HOME: m.home }, disk.exists)).toBe(m.home);
    expect(disk.asked).toEqual([]);
  });

  it('uses the default home on a machine that has neither', () => {
    const m = machine();
    expect(resolveAugdeckHome(m.env, existsSync)).toBe(m.home);
    expect(readdirSync(m.user)).toEqual([]);
  });

  it('uses the default home when it holds a state.db, and never asks about the legacy one', () => {
    const m = machine();
    put(join(m.home, 'state.db'), 'new');
    put(join(m.legacy, 'state.db'), 'legacy');
    const disk = recordDisk();

    expect(resolveAugdeckHome(m.env, disk.exists)).toBe(m.home);
    expect(disk.asked).toEqual([join(m.home, 'state.db')]);
  });

  it('uses the legacy home in place when only it holds a state.db', () => {
    const m = machine();
    put(join(m.legacy, 'state.db'), 'legacy');

    expect(resolveAugdeckHome(m.env, existsSync)).toBe(m.legacy);
    expect(readdirSync(m.user)).toEqual([LEGACY_HOME_DIR]);
  });

  it('uses the legacy home when the default one exists without a state.db', () => {
    const m = machine();
    put(join(m.home, 'versions', 'v0.6.1', 'package.json'), 'release');
    put(join(m.legacy, 'state.db'), 'legacy');

    expect(resolveAugdeckHome(m.env, existsSync)).toBe(m.legacy);
  });

  it('keeps the default home when the legacy one has no state.db', () => {
    const m = machine();
    put(join(m.legacy, 'config.json'), '{}');

    expect(resolveAugdeckHome(m.env, existsSync)).toBe(m.home);
  });

  it('treats an empty AUGDECK_HOME as unset', () => {
    const m = machine();
    put(join(m.legacy, 'state.db'), 'legacy');

    expect(resolveAugdeckHome({ ...m.env, AUGDECK_HOME: '' }, existsSync)).toBe(m.legacy);
  });
});

describe('pinning the home', () => {
  it('states the legacy home in AUGDECK_HOME and says so once, at info, with the path', () => {
    const m = machine();
    put(join(m.legacy, 'state.db'), 'legacy');
    const { logged, log: info } = recordLog();

    expect(pinHome({ env: m.env, log: info })).toBe(m.legacy);
    expect(m.env['AUGDECK_HOME']).toBe(m.legacy);
    expect(logged).toEqual([{ fields: { home: m.legacy }, message: `legacy home in use: ${m.legacy}` }]);
  });

  it('says nothing on the default home', () => {
    const m = machine();
    const { logged, log: info } = recordLog();

    expect(pinHome({ env: m.env, log: info })).toBe(m.home);
    expect(m.env['AUGDECK_HOME']).toBe(m.home);
    expect(logged).toEqual([]);
  });

  it('says so too when a parent already resolved the legacy home and handed it over', () => {
    const m = machine();
    const disk = recordDisk();
    const { logged, log: info } = recordLog();

    expect(pinHome({ env: { ...m.env, AUGDECK_HOME: m.legacy }, exists: disk.exists, log: info })).toBe(
      m.legacy,
    );
    expect(disk.asked).toEqual([]);
    expect(logged).toEqual([{ fields: { home: m.legacy }, message: `legacy home in use: ${m.legacy}` }]);
  });
});

describe('a daemon started on a machine that ran a legacy build', () => {
  const saved = {
    HOME: process.env['HOME'],
    USERPROFILE: process.env['USERPROFILE'],
    AUGDECK_HOME: process.env['AUGDECK_HOME'],
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  /** The daemon reads the ambient env: the default home must land in the throwaway user. */
  function runAs(user: string): void {
    process.env['HOME'] = user;
    process.env['USERPROFILE'] = user;
    delete process.env['AUGDECK_HOME'];
    expect(resolve(augdeckHome())).toBe(join(user, '.augdeck'));
  }

  /** A home as a build leaves it: one session and the daemon id, written by the real schema. */
  function seedHome(home: string, sid: string, daemonId: string, cwd: string): void {
    const db = openDatabase(join(home, 'state.db'));
    const repos = createRepos(db);
    const session: Session = {
      sid,
      name: `${sid} work`,
      cwd,
      state: 'parked',
      needsYou: [],
      flags: { unread: false, compacting: false, bgTasks: 0, keepHot: false },
      createdAt: 1000,
      lastEventAt: 2000,
      parkedAt: 2000,
    };
    repos.sessions.upsert(session, 2000);
    repos.kv.set(DAEMON_ID_KEY, daemonId);
    db.close();
  }

  async function helloFrom(port: number) {
    const inbox = await connect(port);
    try {
      inbox.send('hello.client', {});
      const hello = await inbox.waitForType('hello');
      if (hello.t !== 'hello') throw new Error('expected hello');
      return hello.data;
    } finally {
      await inbox.close();
    }
  }

  it('serves the legacy sessions from the legacy home and creates nothing beside it', async () => {
    const m = machine();
    seedHome(m.legacy, 's_legacy', 'legacy-daemon', m.user);
    put(join(m.legacy, 'sessions', 's_legacy', 'output.log'), 'legacy output');
    const before = readdirSync(m.user).sort();
    const info = vi.spyOn(log, 'info');

    runAs(m.user);
    const daemon = await startDaemon({ port: 0 });
    try {
      expect(process.env['AUGDECK_HOME']).toBe(m.legacy);
      const hello = await helloFrom(daemon.port);
      expect(hello.daemonId).toBe('legacy-daemon');
      expect(hello.sessions.map(({ sid, name, state }) => ({ sid, name, state }))).toEqual([
        { sid: 's_legacy', name: 's_legacy work', state: 'parked' },
      ]);
    } finally {
      await daemon.close();
    }

    expect(readdirSync(m.user).sort()).toEqual(before);
    expect(existsSync(m.home)).toBe(false);
    expect(readFileSync(join(m.legacy, 'sessions', 's_legacy', 'output.log'), 'utf8')).toBe('legacy output');
    const said = info.mock.calls.filter(([, message]) => String(message).startsWith('legacy home'));
    expect(said).toEqual([[{ home: m.legacy }, `legacy home in use: ${m.legacy}`]]);
  });

  it('uses .augdeck on a machine with both homes and never opens the legacy one', async () => {
    const m = machine();
    seedHome(m.legacy, 's_old', 'legacy-daemon', m.user);
    seedHome(m.home, 's_new', 'augdeck-daemon', m.user);
    const legacyFiles = readdirSync(m.legacy).sort();
    const legacyDb = readFileSync(join(m.legacy, 'state.db'));
    const info = vi.spyOn(log, 'info');

    runAs(m.user);
    const daemon = await startDaemon({ port: 0 });
    try {
      expect(process.env['AUGDECK_HOME']).toBe(m.home);
      const hello = await helloFrom(daemon.port);
      expect(hello.daemonId).toBe('augdeck-daemon');
      expect(hello.sessions.map(({ sid }) => sid)).toEqual(['s_new']);
      // An open SQLite db in WAL mode keeps its -wal and -shm beside it.
      expect(readdirSync(m.home)).toEqual(expect.arrayContaining(['state.db-wal', 'state.db-shm']));
      expect(readdirSync(m.legacy).sort()).toEqual(legacyFiles);
    } finally {
      await daemon.close();
    }

    expect(readdirSync(m.legacy).sort()).toEqual(legacyFiles);
    expect(readFileSync(join(m.legacy, 'state.db')).equals(legacyDb)).toBe(true);
    expect(info.mock.calls.filter(([, message]) => String(message).startsWith('legacy home'))).toEqual([]);
  });
});
