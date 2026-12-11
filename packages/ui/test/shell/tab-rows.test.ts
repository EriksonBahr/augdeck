import { describe, expect, it } from 'vitest';
import { makeGroup, makeSession } from '../../src/shell/__fixtures__/fakeServices';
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

describe('F29 acceptance 5: 1..9 counts what is on screen', () => {
  it('collapses members away and never skips the number of the next session', () => {
    const collapsed = buildTabRows(fleet(), [release], new Set(), null);
    expect(labels(collapsed)).toEqual(['[release]', 's3']);

    const open = buildTabRows(fleet(), [release], new Set(['g1']), null);
    expect(labels(open)).toEqual(['[release]', 's1', 's2', 's3']);
  });

  it('keeps a closed group worth one slot when several are closed', () => {
    const rows = buildTabRows(fleet(), [release, spike], new Set(), null);
    expect(labels(rows)).toEqual(['[release]', '[spike]', 's3']);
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
    const rows = buildTabRows([makeSession({ sid: 's3', createdAt: 3 })], [release], new Set(), null);
    expect(labels(rows)).toEqual(['[release]', 's3']);
    expect(rows[0]?.kind === 'group' && rows[0].stats.total).toBe(0);
  });
});

describe('C4 rule 2: the viewer never invents a group', () => {
  it('renders a session whose gid no group carries as loose', () => {
    const rows = buildTabRows(
      [makeSession({ sid: 's1', createdAt: 1, gid: 'g_ghost' })],
      [release],
      new Set(),
      null,
    );
    expect(labels(rows)).toEqual(['[release]', 's1']);
    expect(rows[1]?.kind === 'session' && rows[1].inGroup).toBe(false);
  });
});

describe('C6: closing a group never hides the terminal', () => {
  it('keeps the active member visible inside a collapsed group', () => {
    const rows = buildTabRows(fleet(), [release], new Set(), 's2');
    expect(labels(rows)).toEqual(['[release]', 's2', 's3']);
    expect(rows[1]?.kind === 'session' && rows[1].inGroup).toBe(true);
  });

  it('shows no member when the active session lives outside the group', () => {
    expect(labels(buildTabRows(fleet(), [release], new Set(), 's3'))).toEqual(['[release]', 's3']);
  });
});
