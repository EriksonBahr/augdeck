import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Panel, Session } from '@augdeck/shared';
import {
  createRepos,
  loadMigrations,
  openDatabase,
  version,
  type Db,
  type Repos,
} from '../src/db/index.js';

const homes: string[] = [];
const dbs: Db[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function open(home = makeHome()): { db: Db; repos: Repos; home: string } {
  const db = openDatabase(join(home, 'state.db'));
  dbs.push(db);
  return { db, repos: createRepos(db), home };
}

function makeHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'augdeck-db-'));
  homes.push(home);
  return home;
}

function session(overrides: Partial<Session> = {}): Session {
  return {
    sid: 's_1',
    name: 'alpha',
    cwd: '/tmp/alpha',
    state: 'idle',
    needsYou: [],
    flags: { unread: false, compacting: false, bgTasks: 0, keepHot: false },
    createdAt: 1000,
    lastEventAt: 2000,
    ...overrides,
  };
}

function panel(overrides: Partial<Panel> = {}): Panel {
  return {
    panelId: 'plan',
    sid: 's_1',
    title: 'Plan',
    kind: 'markdown',
    content: '# plan',
    placement: 'context',
    pin: false,
    updatedAt: 3000,
    ...overrides,
  };
}

describe('migrations', () => {
  it('applies every migration once and is idempotent across opens', () => {
    const latest = loadMigrations().at(-1)?.version;
    expect(latest).toBeGreaterThan(0);
    const home = makeHome();
    const first = open(home);
    expect(version(first.db)).toBe(latest);
    first.repos.kv.set('k', 'v');
    first.db.close();
    dbs.splice(dbs.indexOf(first.db), 1);

    const second = open(home);
    expect(version(second.db)).toBe(latest);
    expect(second.repos.kv.get('k')).toBe('v');
  });
});

describe('SessionRepo', () => {
  it('round-trips a session through the C5 columns', () => {
    const { repos } = open();
    repos.sessions.upsert(
      session({
        claudeSessionId: 'claude-1',
        goal: 'ship f12',
        parkedAt: 4000,
        state: 'parked',
        flags: { unread: true, compacting: true, bgTasks: 3, keepHot: true },
      }),
      5000,
    );

    const [restored] = repos.sessions.list();
    expect(restored).toMatchObject({
      sid: 's_1',
      claudeSessionId: 'claude-1',
      goal: 'ship f12',
      state: 'parked',
      parkedAt: 4000,
    });
    // The table has no column for these: a restored session starts clean but keeps keepHot.
    expect(restored?.flags).toEqual({
      unread: false,
      compacting: false,
      bgTasks: 0,
      keepHot: true,
    });
    expect(restored?.needsYou).toEqual([]);
  });

  it('stamps dead_at while dead and clears it when the session lives again', () => {
    const { db, repos } = open();
    repos.sessions.upsert(session({ state: 'dead' }), 5000);
    const deadAt = () =>
      (db.prepare('SELECT dead_at FROM sessions WHERE sid = ?').get('s_1') as {
        dead_at: number | null;
      }).dead_at;
    expect(deadAt()).toBe(5000);

    repos.sessions.upsert(session({ state: 'dead' }), 9000);
    expect(deadAt()).toBe(5000);

    repos.sessions.upsert(session({ state: 'idle' }), 9000);
    expect(deadAt()).toBeNull();
  });

  it('kills the states whose process cannot outlive the daemon', () => {
    const { repos } = open();
    for (const [index, state] of (['working', 'needs_you', 'starting', 'idle', 'parked'] as const).entries()) {
      repos.sessions.upsert(session({ sid: `s_${index}`, state }), 1);
    }

    expect(repos.sessions.markOrphansDead(7000)).toBe(3);
    const states = Object.fromEntries(repos.sessions.list().map((s) => [s.sid, s.state]));
    expect(states).toEqual({ s_0: 'dead', s_1: 'dead', s_2: 'dead', s_3: 'idle', s_4: 'parked' });
  });

  it('drops a row it cannot parse instead of throwing', () => {
    const { db, repos } = open();
    db.prepare(
      `INSERT INTO sessions (sid, name, cwd, state, keep_hot, created_at, last_event_at)
       VALUES ('bad', 'x', '/tmp', 'not-a-state', 0, 1, 1)`,
    ).run();
    repos.sessions.upsert(session(), 1);
    expect(repos.sessions.list().map((s) => s.sid)).toEqual(['s_1']);
  });
});

describe('GroupRepo', () => {
  it('round-trips a group and loosens its members on remove', () => {
    const { repos } = open();
    repos.groups.upsert({ gid: 'g_1', name: 'release', createdAt: 100 });
    repos.sessions.upsert(session({ gid: 'g_1' }), 1);
    repos.sessions.upsert(session({ sid: 's_2' }), 1);

    expect(repos.groups.list()).toEqual([{ gid: 'g_1', name: 'release', createdAt: 100 }]);
    expect(repos.sessions.list().map((s) => s.gid)).toEqual(['g_1', undefined]);

    repos.groups.remove('g_1');
    expect(repos.groups.list()).toEqual([]);
    // C4 rule 3: the folder goes, the sessions stay.
    expect(repos.sessions.list().map((s) => s.sid)).toEqual(['s_1', 's_2']);
    expect(repos.sessions.list().map((s) => s.gid)).toEqual([undefined, undefined]);
  });

  it('refuses a second group whose name differs only by case', () => {
    const { repos } = open();
    repos.groups.upsert({ gid: 'g_1', name: 'Release', createdAt: 100 });
    expect(() => repos.groups.upsert({ gid: 'g_2', name: 'release', createdAt: 200 })).toThrow();
  });
});

describe('PanelRepo', () => {
  it('upserts on (panel_id, sid) and removes per session', () => {
    const { repos } = open();
    repos.panels.upsert(panel());
    repos.panels.upsert(panel({ title: 'Plan v2', content: '# plan v2' }));
    repos.panels.upsert(panel({ sid: 's_2' }));
    expect(repos.panels.list()).toHaveLength(2);
    expect(repos.panels.list()[0]).toMatchObject({ title: 'Plan v2', content: '# plan v2' });

    repos.panels.removeBySid('s_2');
    expect(repos.panels.list().map((p) => p.sid)).toEqual(['s_1']);
    repos.panels.remove('s_1', 'plan');
    expect(repos.panels.list()).toEqual([]);
  });

  // C5 3.0.0: `actions_json` is a dead column, so a row an older build wrote still loads whole.
  it('ignores the dead actions_json column on read and on upsert', () => {
    const { db, repos } = open();
    db.prepare(
      `INSERT INTO panels (panel_id, sid, title, kind, content_json, actions_json, placement, pin, updated_at)
       VALUES ('plan', 's_1', 'Plan', 'markdown', '"# plan"', '[{"id":"rerun"}]', 'context', 0, 1)`,
    ).run();
    expect(repos.panels.list()).toEqual([panel({ updatedAt: 1 })]);

    repos.panels.upsert(panel({ content: '# plan v2' }));
    expect(repos.panels.list()).toEqual([panel({ content: '# plan v2' })]);
    expect(
      (db.prepare("SELECT actions_json FROM panels WHERE panel_id = 'plan'").get() as {
        actions_json: string | null;
      }).actions_json,
    ).toBe('[{"id":"rerun"}]');
  });

  // C1 2.1.0: a database written before the bottom dock must not lose its panels.
  it('reads a legacy bottom placement as context', () => {
    const { db, repos } = open();
    db.prepare(
      `INSERT INTO panels (panel_id, sid, title, kind, content_json, placement, pin, updated_at)
       VALUES ('old', 's_1', 'x', 'markdown', '"# hi"', 'bottom', 0, 1)`,
    ).run();
    expect(repos.panels.list()[0]).toMatchObject({ panelId: 'old', placement: 'context' });
  });

  it('drops a panel whose content no longer matches its kind', () => {
    const { db, repos } = open();
    db.prepare(
      `INSERT INTO panels (panel_id, sid, title, kind, content_json, placement, pin, updated_at)
       VALUES ('broken', 's_1', 'x', 'markdown', '{oops', 'context', 0, 1)`,
    ).run();
    expect(repos.panels.list()).toEqual([]);
  });
});

describe('LayoutRepo', () => {
  it('overwrites a layout by id', () => {
    const { repos } = open();
    expect(repos.layouts.get('workspace')).toBeUndefined();
    repos.layouts.save('workspace', { grid: ['a'] }, 1000);
    repos.layouts.save('workspace', { grid: ['a', 'b'] }, 2000);

    expect(repos.layouts.get('workspace')).toEqual({ id: 'workspace', json: { grid: ['a', 'b'] } });
  });

  it('drops an unreadable row', () => {
    const { db, repos } = open();
    db.prepare(`INSERT INTO layouts (id, json, updated_at) VALUES ('workspace', '{oops', 1)`).run();
    expect(repos.layouts.get('workspace')).toBeUndefined();
  });
});

describe('KvRepo', () => {
  it('sets, overwrites and removes', () => {
    const { repos } = open();
    expect(repos.kv.get('missing')).toBeUndefined();
    repos.kv.set('daemon.shutdown', 'dirty');
    repos.kv.set('daemon.shutdown', 'clean');
    expect(repos.kv.get('daemon.shutdown')).toBe('clean');
    repos.kv.remove('daemon.shutdown');
    expect(repos.kv.get('daemon.shutdown')).toBeUndefined();
  });
});
