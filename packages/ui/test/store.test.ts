import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  encodeClientMessage,
  encodeServerMessage,
  parseClientMessage,
  parseServerMessage,
  type Session,
  type ServerData,
  type ServerMessage,
  type ServerMessageType,
} from '@augdeck/shared';
import { ptyStreams, type PtyEvent } from '../src/state/pty-stream';
import { selectBadges, selectGroups, selectTabs } from '../src/state/selectors';
import { useAugDeckStore } from '../src/state/store';

interface Fixture {
  dir: 's2c' | 'c2s';
  t: string;
  valid: unknown[];
  invalid: unknown[];
}

/** vite rewrites `import.meta.url`, so the golden fixtures are found from the workspace root. */
function findFixturesDir(): string {
  let dir = process.cwd();
  for (let depth = 0; depth < 5; depth += 1) {
    const candidate = resolve(dir, 'packages/shared/fixtures');
    if (existsSync(candidate)) return candidate;
    dir = dirname(dir);
  }
  throw new Error('shared fixtures not found');
}

const fixturesDir = findFixturesDir();
const fixtures = readdirSync(fixturesDir)
  .filter((file) => file.endsWith('.json'))
  .map((file) => JSON.parse(readFileSync(`${fixturesDir}/${file}`, 'utf8')) as Fixture);

let seq = 0;

function message<T extends ServerMessageType>(t: T, data: ServerData[T]): ServerMessage {
  seq += 1;
  const parsed = parseServerMessage(encodeServerMessage(t, data, seq, 1754150400000));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

function apply<T extends ServerMessageType>(t: T, data: ServerData[T]): void {
  useAugDeckStore.getState().apply(message(t, data));
}

function session(sid: string, patch: Partial<Session> = {}): Session {
  return {
    sid,
    name: sid,
    cwd: `/tmp/${sid}`,
    state: 'idle',
    needsYou: [],
    flags: { unread: false, compacting: false, bgTasks: 0, keepHot: false },
    createdAt: 1,
    lastEventAt: 1,
    ...patch,
  };
}

beforeEach(() => {
  seq = 0;
  useAugDeckStore.getState().reset();
});

describe('store: golden event sequence', () => {
  it('reaches the expected state after a full C1 stream', () => {
    apply('hello', {
      serverVersion: '9.9.9',
      daemonId: 'd1',
      hostName: 'test-host',
      seq: 1,
      sessions: [session('s_a', { createdAt: 20 }), session('s_b', { createdAt: 10 })],
      groups: [],
      panels: [],
      layouts: [{ id: 'workspace', json: { dockview: {}, ui: {} } }],
      keybindings: null,
      feedback: [],
      glossaries: [],
    });
    apply('session.upsert', {
      session: session('s_a', { createdAt: 20, state: 'needs_you', needsYou: ['permission'] }),
    });
    apply('session.upsert', { session: session('s_c', { createdAt: 30 }) });
    apply('panel.upsert', {
      panel: {
        panelId: 'plan',
        sid: 's_a',
        title: 'Plan',
        kind: 'markdown',
        content: '# hi',
        placement: 'context',
        pin: false,
        updatedAt: 7,
      },
    });
    apply('panel.upsert', {
      panel: {
        panelId: 'plan',
        sid: 's_c',
        title: 'Plan C',
        kind: 'markdown',
        content: '# c',
        placement: 'sidebar',
        pin: true,
        updatedAt: 8,
      },
    });
    apply('panel.removed', { panelId: 'plan', sid: 's_c' });
    apply('session.removed', { sid: 's_c' });
    apply('error', { code: 'unknown_session', msg: 'gone', reqId: 'req_9' });
    apply('pong', {});

    const state = useAugDeckStore.getState();
    expect(state.serverVersion).toBe('9.9.9');
    expect(state.lastSeq).toBe(seq);
    expect(state.layouts.map((l) => l.id)).toEqual(['workspace']);
    expect([...state.sessions.keys()].sort()).toEqual(['s_a', 's_b']);
    expect(state.sessions.get('s_a')?.state).toBe('needs_you');
    expect([...state.panels.keys()]).toEqual(['s_a/plan']);
    expect(state.lastError?.code).toBe('unknown_session');

    expect(selectTabs(state).map((s) => s.sid)).toEqual(['s_b', 's_a']);
    expect(selectBadges(state)).toEqual({ needsYou: 1, unread: 0, working: 0 });
  });

  it('keeps selectors referentially stable until their slice changes', () => {
    apply('session.upsert', { session: session('s_a') });
    const first = selectTabs(useAugDeckStore.getState());
    expect(selectTabs(useAugDeckStore.getState())).toBe(first);

    apply('panel.upsert', {
      panel: {
        panelId: 'plan',
        sid: 's_a',
        title: 'Plan',
        kind: 'markdown',
        content: '# hi',
        placement: 'context',
        pin: false,
        updatedAt: 7,
      },
    });
    expect(selectTabs(useAugDeckStore.getState())).toBe(first);

    apply('session.upsert', { session: session('s_a', { state: 'working' }) });
    expect(selectTabs(useAugDeckStore.getState())).not.toBe(first);
  });
});

describe('store: groups are the daemon truth', () => {
  it('hydrates from hello and follows group.upsert and group.removed', () => {
    apply('hello', {
      serverVersion: '9.9.9',
      daemonId: 'd1',
      hostName: 'test-host',
      seq: 1,
      sessions: [session('s_a', { gid: 'g1' }), session('s_b', { gid: 'g_ghost' })],
      groups: [{ gid: 'g1', name: 'release', createdAt: 5 }],
      panels: [],
      layouts: [],
      keybindings: null,
      feedback: [],
      glossaries: [],
    });
    expect(selectGroups(useAugDeckStore.getState()).map((g) => g.gid)).toEqual(['g1']);

    apply('group.upsert', { group: { gid: 'g2', name: 'spike', createdAt: 1 } });
    apply('group.upsert', { group: { gid: 'g1', name: 'release 1.4', createdAt: 5 } });
    expect(selectGroups(useAugDeckStore.getState()).map((g) => g.name)).toEqual([
      'spike',
      'release 1.4',
    ]);

    apply('group.removed', { gid: 'g1' });
    const state = useAugDeckStore.getState();
    expect(selectGroups(state).map((g) => g.gid)).toEqual(['g2']);
    // C4 rule 3: removing the folder never touches the session; it comes back loose on its own.
    expect(state.sessions.get('s_a')?.gid).toBe('g1');
    // C4 rule 2: an unknown gid is not a reason to invent a group.
    expect(state.sessions.get('s_b')?.gid).toBe('g_ghost');
  });
});

describe('store: glossaries', () => {
  const gap = { term: 'gap 1', meaning: 'The login retries without a limit.' };
  const phase = { term: 'phase 2', meaning: 'Moving the cache to disk.' };

  function hello(glossaries: ServerData['hello']['glossaries']): void {
    apply('hello', {
      serverVersion: '9.9.9',
      daemonId: 'd1',
      hostName: 'test-host',
      seq: 1,
      sessions: [session('s_a')],
      groups: [],
      panels: [],
      layouts: [],
      keybindings: null,
      feedback: [],
      glossaries,
    });
  }

  const terms = (sid: string) => useAugDeckStore.getState().glossaries.get(sid);

  it('keeps every list hello brings, a session it does not list included', () => {
    hello([
      { sid: 's_a', terms: [gap] },
      { sid: 's_archived', terms: [phase] },
    ]);
    expect(useAugDeckStore.getState().sessions.has('s_archived')).toBe(false);
    expect(terms('s_a')).toEqual([gap]);
    expect(terms('s_archived')).toEqual([phase]);

    hello([{ sid: 's_a', terms: [phase] }]);
    expect([...useAugDeckStore.getState().glossaries]).toEqual([['s_a', [phase]]]);
  });

  it('replaces the whole list on glossary.set and leaves the other sessions alone', () => {
    hello([{ sid: 's_a', terms: [gap] }]);
    const before = terms('s_a');
    apply('glossary.set', { sid: 's_b', terms: [gap] });
    expect(terms('s_a')).toBe(before);

    apply('glossary.set', { sid: 's_a', terms: [phase] });
    expect(terms('s_a')).toEqual([phase]);
    expect(terms('s_b')).toEqual([gap]);
  });

  it('keeps the list of an archived session and drops it only on session.removed', () => {
    hello([{ sid: 's_a', terms: [gap] }]);
    apply('session.upsert', { session: session('s_a', { archivedAt: 9 }) });
    expect(useAugDeckStore.getState().sessions.has('s_a')).toBe(false);
    expect(terms('s_a')).toEqual([gap]);

    apply('session.upsert', { session: session('s_a') });
    expect(terms('s_a')).toEqual([gap]);

    apply('session.removed', { sid: 's_a' });
    expect(terms('s_a')).toBeUndefined();
  });
});

describe('store: terminal traffic', () => {
  it('routes attach.ok, gap and snapshot to the subscribed terminal', () => {
    const events: PtyEvent[] = [];
    const unsubscribe = ptyStreams.subscribe('s_a', (event) => events.push(event));

    apply('attach.ok', { sid: 's_a', streamId: 4, snapshotB64: 'aGk=', cols: 80, rows: 24 });
    ptyStreams.emitFrame(4, new TextEncoder().encode('out'));
    apply('pty.gap', { sid: 's_a' });
    apply('pty.snapshot', { sid: 's_a', snapshotB64: 'Ym9v' });
    ptyStreams.emitFrame(99, new TextEncoder().encode('other stream'));

    expect(events.map((event) => event.kind)).toEqual(['attached', 'data', 'gap', 'snapshot']);
    unsubscribe();
    apply('pty.gap', { sid: 's_a' });
    expect(events).toHaveLength(4);
  });
});

describe('store: C1 fixtures', () => {
  it('applies every valid server fixture and rejects the invalid ones', () => {
    const server = fixtures
      .filter((f) => f.dir === 's2c')
      .sort((a, b) => Number(b.t === 'hello') - Number(a.t === 'hello'));
    for (const fixture of server) {
      for (const raw of fixture.valid) {
        const parsed = parseServerMessage(JSON.stringify(raw));
        expect(parsed.ok, JSON.stringify(parsed.ok ? {} : parsed.error)).toBe(true);
        if (parsed.ok) useAugDeckStore.getState().apply(parsed.value);
      }
      for (const raw of fixture.invalid) {
        expect(parseServerMessage(JSON.stringify(raw)).ok).toBe(false);
      }
    }
    const state = useAugDeckStore.getState();
    expect(state.sessions.get('s_abc123')?.state).toBe('needs_you');
    expect([...state.panels.keys()].sort()).toEqual([
      's_abc123/arch',
      's_abc123/augdeck-diff',
      's_abc123/checkout',
      's_abc123/pr-42',
      's_abc123/progress',
      's_abc123/tasks',
    ]);
  });

  it('round-trips every client fixture through the encoder', () => {
    for (const fixture of fixtures.filter((f) => f.dir === 'c2s')) {
      for (const raw of fixture.valid) {
        const parsed = parseClientMessage(JSON.stringify(raw));
        expect(parsed.ok, JSON.stringify(parsed.ok ? {} : parsed.error)).toBe(true);
        if (!parsed.ok) continue;
        const again = parseClientMessage(
          encodeClientMessage(parsed.value.t, parsed.value.data as never, parsed.value.ts),
        );
        expect(again.ok && again.value.data).toEqual(parsed.value.data);
      }
    }
  });
});
