import { describe, expect, it } from 'vitest';
import { makeGroup, makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { lastUsedOf } from '../../src/shell/mru';
import { buildTabRows, groupStats, type TabRow } from '../../src/shell/tabRows';

const release = makeGroup({ gid: 'g1', name: 'release', createdAt: 1 });
const spike = makeGroup({ gid: 'g2', name: 'spike', createdAt: 2 });

function fleet() {
  return [
    makeSession({ sid: 's1', createdAt: 1, gid: 'g1' }),
    makeSession({ sid: 's2', createdAt: 2, gid: 'g1' }),
    makeSession({ sid: 's3', createdAt: 3 }),
  ];
}

/** What the operator reads on the strip, in order. */
function labels(rows: TabRow[]): string[] {
  return rows.map((row) => (row.kind === 'group' ? `[${row.group.name}]` : row.session.sid));
}

describe('F36: a grouped session has no tab', () => {
  it('renders groups by creation, then loose sessions, and never a member', () => {
    expect(labels(buildTabRows(fleet(), [spike, release], null))).toEqual([
      '[release]',
      '[spike]',
      's3',
    ]);
  });

  it('keeps the active member off the strip and names it on its group row', () => {
    const rows = buildTabRows(fleet(), [release], 's2');
    expect(labels(rows)).toEqual(['[release]', 's3']);
    expect(rows[0]?.kind === 'group' && rows[0].current?.sid).toBe('s2');
    expect(rows[0]?.kind === 'group' && rows[0].members.map((s) => s.sid)).toEqual(['s1', 's2']);
  });

  it('names nothing on a group whose sessions are not on the terminal', () => {
    const rows = buildTabRows(fleet(), [release], 's3');
    expect(rows[0]?.kind === 'group' && rows[0].current).toBeUndefined();
  });
});

describe('F29 acceptance 3: statistics are derived from the members', () => {
  it('counts total and needs_you, and lights the working and unread dots', () => {
    const members = [
      makeSession({ sid: 'a', state: 'needs_you' }),
      makeSession({ sid: 'b', state: 'working' }),
      makeSession({ sid: 'c', flags: { unread: true, compacting: false, bgTasks: 0, keepHot: false } }),
    ];
    expect(groupStats(members)).toEqual({ total: 3, needsYou: 1, working: true, unread: true });
    expect(groupStats([])).toEqual({ total: 0, needsYou: 0, working: false, unread: false });
  });

  it('treats starting as working and stays quiet on an idle group', () => {
    expect(groupStats([makeSession({ sid: 'a', state: 'starting' })]).working).toBe(true);
    expect(groupStats([makeSession({ sid: 'a' })])).toEqual({
      total: 1,
      needsYou: 0,
      working: false,
      unread: false,
    });
  });

  it('rebuilds the numbers from an empty group that survived its last member', () => {
    const rows = buildTabRows([makeSession({ sid: 's3', createdAt: 3 })], [release], null);
    expect(labels(rows)).toEqual(['[release]', 's3']);
    expect(rows[0]?.kind === 'group' && rows[0].stats.total).toBe(0);
  });
});

describe('C4 rule 2: the viewer never invents a group', () => {
  it('renders a session whose gid no group carries as a loose tab', () => {
    const rows = buildTabRows(
      [makeSession({ sid: 's1', createdAt: 1, gid: 'g_ghost' })],
      [release],
      's1',
    );
    expect(labels(rows)).toEqual(['[release]', 's1']);
    expect(rows[0]?.kind === 'group' && rows[0].current).toBeUndefined();
  });
});

describe('F36: a group tab goes to its last used session', () => {
  it('picks the most recent member in the MRU', () => {
    expect(lastUsedOf(['s3', 's2', 's1'], ['s1', 's2'])).toBe('s2');
  });

  it('falls back to the first member when none was used', () => {
    expect(lastUsedOf(['s3'], ['s1', 's2'])).toBe('s1');
  });

  it('has nothing to go to in an empty group', () => {
    expect(lastUsedOf(['s3'], [])).toBeUndefined();
  });
});
