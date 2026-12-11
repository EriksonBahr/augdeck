import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Session } from '@augdeck/shared';
import { FleetSidebar, fleetCounts, fleetRank } from '../src/fleet';
import { groupByCwd } from '../src/fleet/groups';
import { TabBadge } from '../src/shell/tab-badge';
import { ShellServicesProvider } from '../src/shell/services';
import { createFakeServices, makeSession } from '../src/shell/__fixtures__/fakeServices';
import { useShellStore } from '../src/shell/shellStore';
import { useAugDeckStore } from '../src/state/store';

afterEach(cleanup);

function renderFleet(initial: Session[]) {
  useShellStore.setState({ activeSid: null, mru: [] });
  useAugDeckStore.setState({ focusedSid: null });
  const fake = createFakeServices(initial);
  const view = render(
    <ShellServicesProvider value={fake.services}>
      <FleetSidebar />
    </ShellServicesProvider>,
  );
  return { ...view, ...fake };
}

/** Rows only: the strip of park/keepHot controls lives in the same list. */
function order(): string[] {
  return [...screen.getByTestId('fleet-list').querySelectorAll('.fleet-row')].map(
    (row) => row.getAttribute('data-testid') ?? '',
  );
}

const fleet: Session[] = [
  makeSession({ sid: 's1', name: 'idle-read', createdAt: 1 }),
  makeSession({ sid: 's2', name: 'busy', createdAt: 2, state: 'working' }),
  makeSession({ sid: 's3', name: 'dead', createdAt: 3, state: 'dead' }),
  makeSession({
    sid: 's4',
    name: 'unread',
    createdAt: 4,
    flags: { unread: true, compacting: false, bgTasks: 0, keepHot: false },
  }),
  makeSession({ sid: 's5', name: 'blocked', createdAt: 5, state: 'needs_you', needsYou: ['permission'] }),
  makeSession({ sid: 's6', name: 'parked', createdAt: 6, state: 'parked' }),
];

describe('fleet sidebar', () => {
  it('ranks needs_you over working over unread over idle, parked and dead', () => {
    renderFleet(fleet);
    expect(order()).toEqual([
      'fleet-row-s5',
      'fleet-row-s2',
      'fleet-row-s4',
      'fleet-row-s1',
      'fleet-row-s6',
      'fleet-row-s3',
    ]);
  });

  it('counts working, needs you and unread', () => {
    const { setSessions } = renderFleet(fleet);
    expect(screen.getByTestId('fleet-counts').textContent).toBe('1 working·1 needs you·1 unread');

    act(() =>
      setSessions([
        makeSession({ sid: 's1', name: 'a', createdAt: 1, state: 'working' }),
        makeSession({ sid: 's2', name: 'b', createdAt: 2, state: 'working' }),
        makeSession({ sid: 's3', name: 'c', createdAt: 3, state: 'needs_you', needsYou: ['permission'] }),
      ]),
    );
    expect(screen.getByTestId('fleet-counts').textContent).toBe('2 working·1 needs you·0 unread');
  });

  it('reorders live as states change', () => {
    const { setSessions } = renderFleet([
      makeSession({ sid: 's1', name: 'a', createdAt: 1 }),
      makeSession({ sid: 's2', name: 'b', createdAt: 2 }),
    ]);
    expect(order()).toEqual(['fleet-row-s1', 'fleet-row-s2']);

    act(() =>
      setSessions([
        makeSession({ sid: 's1', name: 'a', createdAt: 1 }),
        makeSession({ sid: 's2', name: 'b', createdAt: 2, state: 'needs_you', needsYou: ['permission'] }),
      ]),
    );
    expect(order()).toEqual(['fleet-row-s2', 'fleet-row-s1']);
  });

  it('focuses the tab on click and reports it to the daemon once', () => {
    const { sentOf } = renderFleet(fleet);
    fireEvent.click(screen.getByTestId('fleet-row-s2'));
    expect(useShellStore.getState().activeSid).toBe('s2');
    expect(sentOf('session.focus')).toEqual([{ sid: 's2' }]);

    fireEvent.click(screen.getByTestId('fleet-row-s2'));
    expect(sentOf('session.focus')).toHaveLength(1);
    expect(screen.getByTestId('fleet-row-s2').dataset['active']).toBe('true');
  });

  it('shows the goal, the running tool with a live clock and the preview', () => {
    renderFleet([
      makeSession({
        sid: 's1',
        name: 'a',
        createdAt: 1,
        state: 'needs_you',
        needsYou: ['permission'],
        goal: 'ship the parser',
        activity: { lastTool: 'Bash', lastMsgPreview: 'may I run pnpm test?', since: Date.now() - 134_000 },
      }),
    ]);
    const row = screen.getByTestId('fleet-row-s1');
    expect(row.textContent).toContain('ship the parser');
    expect(row.textContent).toContain('⚙ Bash · 2m14s');
    expect(row.textContent).toContain('may I run pnpm test?');
  });

  it('hides the preview while the session is read and idle', () => {
    renderFleet([
      makeSession({
        sid: 's1',
        name: 'a',
        createdAt: 1,
        activity: { lastMsgPreview: 'all done', since: 1 },
      }),
    ]);
    expect(screen.getByTestId('fleet-row-s1').textContent).not.toContain('all done');
  });

  it('says so when there is no session', () => {
    renderFleet([]);
    expect(screen.queryByTestId('fleet-list')).toBeNull();
    expect(screen.getByTestId('fleet').textContent).toContain('no sessions');
  });
});

describe('tab badge', () => {
  function badge(session: Session): HTMLElement {
    const { container } = render(<TabBadge session={session} />);
    return container;
  }

  it('follows the C4 visual map', () => {
    expect(badge(makeSession({ sid: 's1', state: 'working' })).textContent).toBe('⋯');
    expect(badge(makeSession({ sid: 's1', state: 'starting' })).textContent).toBe('⋯');
    expect(badge(makeSession({ sid: 's1', state: 'needs_you' })).textContent).toBe('●');
    expect(badge(makeSession({ sid: 's1', state: 'parked' })).textContent).toBe('⏸');
    expect(badge(makeSession({ sid: 's1', state: 'dead' })).textContent).toBe('✕');
    expect(badge(makeSession({ sid: 's1', state: 'idle' })).textContent).toBe('');
  });

  it('shows the unread dot only when unread', () => {
    const read = badge(makeSession({ sid: 's1' }));
    expect(read.querySelector('.tab-unread')).toBeNull();

    const unread = badge(
      makeSession({
        sid: 's1',
        flags: { unread: true, compacting: false, bgTasks: 0, keepHot: false },
      }),
    );
    expect(unread.querySelector('.tab-unread')).not.toBeNull();
  });

  it('adds the compacting sublabel without changing the state glyph', () => {
    const container = badge(
      makeSession({
        sid: 's1',
        state: 'working',
        flags: { unread: false, compacting: true, bgTasks: 0, keepHot: false },
      }),
    );
    expect(container.querySelector('.tab-state')?.textContent).toBe('⋯');
    expect(container.querySelector('.tab-sublabel')?.textContent).toBe('compacting…');
  });
});

describe('background work is visible (C4 1.2.0)', () => {
  it('counts it, labels the row and outranks a plain idle session', () => {
    const busy = makeSession({
      sid: 's_bg',
      state: 'idle',
      flags: { unread: false, compacting: false, bgTasks: 2, keepHot: false },
    });
    const quiet = makeSession({ sid: 's_quiet', state: 'idle' });

    // A session orchestrating subagents is not idle to the operator.
    expect(fleetRank(busy)).toBeLessThan(fleetRank(quiet));
    expect(fleetCounts([busy, quiet])).toMatchObject({ background: 2 });
    expect(fleetCounts([quiet])).toMatchObject({ background: 0 });
  });
});

describe('grouping by cwd', () => {
  const rank = (s: Session): number => fleetRank(s);

  it('puts sessions that share a directory under one group', () => {
    const groups = groupByCwd(
      [
        makeSession({ sid: 'a', cwd: '/repos/api', createdAt: 2 }),
        makeSession({ sid: 'b', cwd: '/repos/web', createdAt: 1 }),
        makeSession({ sid: 'c', cwd: '/repos/api', createdAt: 1 }),
      ],
      rank,
    );

    expect(groups.map((g) => [g.label, g.sessions.map((s) => s.sid)])).toEqual([
      ['api', ['c', 'a']],
      ['web', ['b']],
    ]);
  });

  it('floats the group holding the most urgent session', () => {
    const groups = groupByCwd(
      [
        makeSession({ sid: 'calm', cwd: '/repos/calm', state: 'idle' }),
        makeSession({ sid: 'busy', cwd: '/repos/busy', state: 'needs_you' }),
      ],
      rank,
    );
    expect(groups[0]?.label).toBe('busy');
  });

  it('grows the label only as far as it takes to tell two groups apart', () => {
    const groups = groupByCwd(
      [
        makeSession({ sid: 'x', cwd: '/work/acme/api' }),
        makeSession({ sid: 'y', cwd: '/work/globex/api' }),
        makeSession({ sid: 'z', cwd: '/work/acme/web' }),
      ],
      rank,
    );
    const byId = Object.fromEntries(groups.map((g) => [g.sessions[0]?.sid, g.label]));
    expect(byId['x']).toBe('acme/api');
    expect(byId['y']).toBe('globex/api');
    // `web` is already unique, so it stays short.
    expect(byId['z']).toBe('web');
  });

  it('renders a group header with a count only when it holds more than one', () => {
    renderFleet([
      makeSession({ sid: 's1', cwd: '/repos/api' }),
      makeSession({ sid: 's2', cwd: '/repos/api' }),
      makeSession({ sid: 's3', cwd: '/repos/solo' }),
    ]);
    expect(within(screen.getByTestId('fleet-group-api')).getByText('2')).toBeTruthy();
    expect(within(screen.getByTestId('fleet-group-solo')).queryByText('1')).toBeNull();
  });
});

describe('selecting from the fleet', () => {
  it('focuses the session, not just the tab', () => {
    const view = renderFleet(fleet);
    // `PanelHost` reads `focusedSid` before `activeSid`, so a fleet click that moved only the tab
    // left the context dock showing the previous session -- and re-clicking the now-active tab
    // could not fix it.
    act(() => {
      fireEvent.click(screen.getByTestId(`fleet-row-${fleet[1]!.sid}`));
    });

    expect(useShellStore.getState().activeSid).toBe(fleet[1]!.sid);
    expect(useAugDeckStore.getState().focusedSid).toBe(fleet[1]!.sid);
    expect(view.sent).toContainEqual({ t: 'session.focus', data: { sid: fleet[1]!.sid } });
  });
});
