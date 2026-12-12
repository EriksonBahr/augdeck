// First: the shell mounts the real xterm, which probes canvas/WebGL on import.
import { leader, renderShell } from './harness';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  encodeServerMessage,
  parseServerMessage,
  type ServerData,
  type ServerMessageType,
  type Session,
} from '@augdeck/shared';
import { FleetSidebar } from '../../src/fleet';
import {
  createFakeServices,
  makeGroup,
  makeSession,
} from '../../src/shell/__fixtures__/fakeServices';
import { formatAgo } from '../../src/shell/lastActive';
import { ShellServicesProvider } from '../../src/shell/services';
import { useShellStore } from '../../src/shell/shellStore';
import { useAugDeckStore } from '../../src/state/store';
import { buildChips } from '../../src/taskbar/model';

/** Only `Date` is faked: cmdk and React keep their real timers, the labels read this clock. */
const NOW = 1_760_000_000_000;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const RELEASE = makeGroup({ gid: 'g1', name: 'release', createdAt: 1 });

function live(): Session[] {
  return [
    makeSession({ sid: 's1', name: 'api', createdAt: 1, lastActiveAt: NOW - 3 * HOUR - MIN }),
    makeSession({ sid: 's2', name: 'web', createdAt: 2, lastActiveAt: NOW - 5 * MIN }),
    makeSession({ sid: 's3', name: 'docs', createdAt: 3, lastActiveAt: NOW - 12 * DAY }),
  ];
}

function archived(): Session[] {
  return [
    makeSession({
      sid: 'a1',
      name: 'spike-parser',
      cwd: '/work/spike',
      state: 'parked',
      gid: 'g1',
      createdAt: 0,
      lastActiveAt: NOW - 12 * DAY,
      archivedAt: NOW - 3 * DAY,
    }),
    makeSession({
      sid: 'a2',
      name: 'old-migration',
      cwd: '/work/db',
      state: 'dead',
      createdAt: 0,
      lastActiveAt: NOW - 40 * DAY,
      archivedAt: NOW - 30 * DAY,
    }),
  ];
}

function paletteRows(): string[] {
  return within(screen.getByTestId('palette'))
    .getAllByRole('option')
    .map((row) => row.querySelector('.palette-name')?.textContent ?? '')
    .filter((name) => name.length > 0);
}

function typeInPalette(text: string): void {
  fireEvent.change(screen.getByPlaceholderText('sessions and actions…'), { target: { value: text } });
}

/* ------------------------------ the one formatter ------------------------------ */

describe('F33 last-activity format', () => {
  const table: Array<[number, string]> = [
    [0, 'now'],
    [59 * 1000, 'now'],
    [MIN, '1m'],
    [59 * MIN, '59m'],
    [HOUR, '1h'],
    [3 * HOUR + 59 * MIN, '3h'],
    [DAY, '1d'],
    [12 * DAY, '12d'],
    [59 * DAY, '59d'],
    [60 * DAY, '2mo'],
    [729 * DAY, '24mo'],
    [730 * DAY, '2y'],
    [-5 * MIN, 'now'],
  ];
  for (const [age, label] of table) {
    it(`${age}ms ago reads ${label}`, () => {
      expect(formatAgo(NOW - age, NOW)).toBe(label);
    });
  }
});

/* ------------------------------ palette ------------------------------ */

describe('F33 palette: last activity and archived sessions', () => {
  it('shows how long ago each session was worked in, most recent first', async () => {
    renderShell(live());
    leader('k');
    await waitFor(() => expect(screen.getByTestId('palette-age-s1')).toBeTruthy());

    expect(screen.getByTestId('palette-age-s1').textContent).toBe('3h');
    expect(screen.getByTestId('palette-age-s2').textContent).toBe('5m');
    expect(screen.getByTestId('palette-age-s3').textContent).toBe('12d');
    expect(paletteRows()).toEqual(['web', 'api', 'docs']);
  });

  it('falls back to lastEventAt for a daemon that sends no lastActiveAt', async () => {
    renderShell([makeSession({ sid: 's9', name: 'legacy', lastEventAt: NOW - 2 * DAY })]);
    leader('k');
    await waitFor(() => expect(screen.getByTestId('palette-age-s9').textContent).toBe('2d'));
  });

  it('asks for the history once, and keeps it out of the empty palette', async () => {
    const { sentOf, setHistory } = renderShell(live());
    leader('k');
    await waitFor(() => expect(sentOf('session.history')).toHaveLength(1));
    act(() => setHistory(archived()));

    expect(screen.queryByTestId('palette-archived-a1')).toBeNull();
    fireEvent.keyDown(screen.getByTestId('palette').firstElementChild as Element, { key: 'Escape' });

    // Loaded once per connection: upserts keep it current after that.
    leader('k');
    await waitFor(() => expect(screen.getByTestId('palette')).toBeTruthy());
    expect(sentOf('session.history')).toHaveLength(1);
  });

  it('finds an archived session by search, marked, and restores and focuses it', async () => {
    const fake = renderShell(live());
    fake.setHistory(archived());
    leader('k');
    typeInPalette('spike');

    const row = await screen.findByTestId('palette-archived-a1');
    expect(row.textContent).toContain('archived · 12d');
    expect(screen.queryByTestId('palette-archived-a2')).toBeNull();

    fireEvent.click(row);
    expect(fake.sentOf('session.restore')).toEqual([{ sid: 'a1' }]);
    expect(screen.queryByTestId('palette')).toBeNull();
    // A tab exists when the daemon says so: nothing is focused until the upsert lands.
    expect(useShellStore.getState().activeSid).not.toBe('a1');

    const [spike] = archived();
    act(() => {
      fake.setHistory(archived().slice(1));
      fake.setSessions([...live(), { ...(spike as Session), archivedAt: undefined, restoredAt: NOW }]);
    });
    await waitFor(() => expect(useShellStore.getState().activeSid).toBe('a1'));
    expect(screen.getByTestId('tab-a1')).toBeTruthy();
  });

  it('runs History… and Archive session from the palette', async () => {
    const { sentOf } = renderShell(live());
    act(() => useShellStore.getState().activate('s2'));

    leader('k');
    typeInPalette('archive sess');
    fireEvent.click(await within(screen.getByTestId('palette')).findByText('Archive session'));
    expect(sentOf('session.archive')).toEqual([{ sid: 's2' }]);

    leader('k');
    typeInPalette('history');
    fireEvent.click(await within(screen.getByTestId('palette')).findByText('History…'));
    expect(screen.getByTestId('history')).toBeTruthy();
  });
});

/* ------------------------------ history dialog ------------------------------ */

describe('F33 history dialog', () => {
  function openHistory(): void {
    act(() => useShellStore.getState().openDialog('history'));
  }

  it('waits for the daemon, then lists archived sessions with group, activity and archive date', async () => {
    const fake = renderShell(live(), [RELEASE]);
    openHistory();
    expect(within(screen.getByTestId('history')).getByText('loading…')).toBeTruthy();
    expect(fake.sentOf('session.history')).toHaveLength(1);

    act(() => fake.setHistory(archived()));
    const rows = within(screen.getByTestId('history')).getAllByRole('option');
    expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
      'history-row-a1',
      'history-row-a2',
    ]);
    const spike = screen.getByTestId('history-row-a1');
    expect(spike.textContent).toContain('spike-parser');
    expect(spike.textContent).toContain('release · /work/spike');
    expect(screen.getByTestId('history-active-a1').textContent).toBe('active 12d');
    expect(screen.getByTestId('history-archived-a1').textContent).toBe('archived 3d');
    // A group that is gone leaves the row with its directory only.
    expect(screen.getByTestId('history-row-a2').textContent).toContain('/work/db');
    expect(screen.getByTestId('history-active-a2').textContent).toBe('active 40d');
    expect(screen.getByTestId('history-archived-a2').textContent).toBe('archived 30d');
  });

  it('searches by name or directory and restores with enter', async () => {
    const fake = renderShell(live(), [RELEASE]);
    fake.setHistory(archived());
    openHistory();

    const input = screen.getByPlaceholderText('search archived sessions…');
    fireEvent.change(input, { target: { value: 'work/db' } });
    await waitFor(() => expect(screen.queryByTestId('history-row-a1')).toBeNull());
    expect(screen.getByTestId('history-row-a2')).toBeTruthy();

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(fake.sentOf('session.restore')).toEqual([{ sid: 'a2' }]);
    expect(screen.queryByTestId('history')).toBeNull();
  });

  it('says so when nothing is archived', async () => {
    const fake = renderShell(live());
    fake.setHistory([]);
    openHistory();
    expect(await within(screen.getByTestId('history')).findByText('nothing archived')).toBeTruthy();
  });
});

/* ------------------------------ tab strip ------------------------------ */

describe('F33 tab strip', () => {
  it('archives a tab from its context menu', () => {
    const { sentOf } = renderShell(live());
    fireEvent.contextMenu(screen.getByTestId('tab-s3'), { clientX: 40, clientY: 20 });
    const menu = within(screen.getByTestId('context-menu'));
    // C6 4.0.0: the session menu, loose and with no group to move to.
    expect(menu.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Rename docs',
      'Archive docs',
      'Close docs',
    ]);

    fireEvent.click(menu.getByRole('menuitem', { name: 'Archive docs' }));
    expect(sentOf('session.archive')).toEqual([{ sid: 's3' }]);
    expect(screen.queryByTestId('context-menu')).toBeNull();
  });

  it('a session that leaves for the history gives up focus and its tab', async () => {
    const fake = renderShell(live());
    act(() => useShellStore.getState().activate('s3'));
    act(() => useShellStore.getState().activate('s1'));
    act(() => fake.setSessions(live().filter((s) => s.sid !== 's1')));
    await waitFor(() => expect(useShellStore.getState().activeSid).toBe('s3'));
    expect(screen.queryByTestId('tab-s1')).toBeNull();
  });

  it('says when the session was last worked in, on hover', () => {
    renderShell(live());
    const tab = within(screen.getByTestId('tab-s1')).getByRole('tab');
    fireEvent.mouseEnter(tab);
    expect(tab.getAttribute('title')).toBe('/tmp/s1 · idle · active 3h');

    // Written at hover time, not at render: a later hover reads a later clock.
    vi.setSystemTime(NOW + DAY);
    fireEvent.mouseEnter(tab);
    expect(tab.getAttribute('title')).toBe('/tmp/s1 · idle · active 1d');
  });

  it('a group tab says when any member was last worked in', () => {
    renderShell(
      live().map((s) => (s.sid === 's1' || s.sid === 's3' ? { ...s, gid: 'g1' } : s)),
      [RELEASE],
    );
    const tab = within(screen.getByTestId('group-tab-g1')).getByRole('tab', { name: 'group release' });
    fireEvent.mouseEnter(tab);
    expect(tab.getAttribute('title')).toBe('release · 2 sessions · active 3h');
  });
});

/* ------------------------------ fleet and taskbar ------------------------------ */

describe('F33 fleet and taskbar use the same label', () => {
  it('shows last activity on every fleet row', () => {
    useShellStore.setState({ activeSid: null, mru: [], scopeGid: null });
    const fake = createFakeServices(live());
    render(
      <ShellServicesProvider value={fake.services}>
        <FleetSidebar />
      </ShellServicesProvider>,
    );
    expect(screen.getByTestId('fleet-ago-s1').textContent).toBe('3h');
    expect(screen.getByTestId('fleet-ago-s3').textContent).toBe('12d');
  });

  it('carries it on each taskbar chip', () => {
    const blocked = makeSession({
      sid: 's5',
      state: 'needs_you',
      needsYou: ['permission'],
      lastActiveAt: NOW - 2 * MIN,
    });
    const [chip] = buildChips(new Map([[blocked.sid, blocked]]), NOW);
    expect(chip?.active).toBe('2m');
  });
});

/* ------------------------------ store ------------------------------ */

let seq = 0;
function apply<T extends ServerMessageType>(t: T, data: ServerData[T]): void {
  seq += 1;
  const parsed = parseServerMessage(encodeServerMessage(t, data, seq, NOW));
  if (!parsed.ok) throw new Error(parsed.error);
  useAugDeckStore.getState().apply(parsed.value);
}

function helloWith(sessions: Session[]): ServerData['hello'] {
  return {
    serverVersion: 't',
    daemonId: 'd1',
    hostName: 'h',
    seq: 0,
    sessions,
    groups: [],
    panels: [],
    layouts: [],
    keybindings: null,
    feedback: [],
  };
}

describe('F33 store: archived sessions never reach the visible map', () => {
  beforeEach(() => {
    seq = 0;
    useAugDeckStore.getState().reset();
  });

  it('moves a session between the visible map and the history on its upserts', () => {
    const [spike] = archived() as [Session];
    const visible = { ...spike, archivedAt: undefined };
    apply('hello', helloWith([visible]));
    useAugDeckStore.getState().setFocused(visible.sid);
    expect(useAugDeckStore.getState().history).toBeNull();

    apply('session.history.ok', { sessions: [] });
    apply('session.upsert', { session: spike });
    let state = useAugDeckStore.getState();
    expect(state.sessions.has('a1')).toBe(false);
    expect(state.history?.get('a1')?.archivedAt).toBe(spike.archivedAt);
    expect(state.focusedSid).toBeNull();

    apply('session.upsert', { session: { ...spike, archivedAt: undefined, restoredAt: NOW } });
    state = useAugDeckStore.getState();
    expect(state.sessions.get('a1')?.restoredAt).toBe(NOW);
    expect(state.history?.has('a1')).toBe(false);
  });

  it('an archive before the history was asked for only leaves the visible map', () => {
    const [spike] = archived() as [Session];
    apply('hello', helloWith([{ ...spike, archivedAt: undefined }]));
    apply('session.upsert', { session: spike });
    expect(useAugDeckStore.getState().sessions.size).toBe(0);
    expect(useAugDeckStore.getState().history).toBeNull();
  });

  it('a new hello forgets the history, and session.removed drops it from both', () => {
    apply('session.history.ok', { sessions: archived() });
    expect(useAugDeckStore.getState().history?.size).toBe(2);
    apply('session.removed', { sid: 'a2' });
    expect([...(useAugDeckStore.getState().history?.keys() ?? [])]).toEqual(['a1']);

    apply('hello', helloWith([]));
    expect(useAugDeckStore.getState().history).toBeNull();
  });

  it('keeps an archived session out of the visible map even if a hello carries one', () => {
    const [spike] = archived() as [Session];
    apply('hello', helloWith([spike]));
    expect(useAugDeckStore.getState().sessions.size).toBe(0);
  });
});
