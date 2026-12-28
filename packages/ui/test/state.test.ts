import { beforeEach, describe, expect, it } from 'vitest';
import {
  RECONNECT_BACKOFF_MAX_MS,
  RECONNECT_BACKOFF_MIN_MS,
  encodeServerMessage,
  parseServerMessage,
  type ServerData,
  type ServerMessage,
  type ServerMessageType,
} from '@augdeck/shared';
import { nextBackoffMs } from '../src/state/ws-client';
import { useAugDeckStore } from '../src/state/store';

function server<T extends ServerMessageType>(t: T, data: ServerData[T], seq = 1): ServerMessage {
  const parsed = parseServerMessage(encodeServerMessage(t, data, seq, 1754150400000));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

describe('reconnect backoff', () => {
  it('starts at the minimum and caps at the maximum', () => {
    expect(nextBackoffMs(0)).toBe(RECONNECT_BACKOFF_MIN_MS);
    expect(nextBackoffMs(1)).toBe(2000);
    expect(nextBackoffMs(2)).toBe(4000);
    expect(nextBackoffMs(9)).toBe(RECONNECT_BACKOFF_MAX_MS);
  });
});

describe('store', () => {
  beforeEach(() => {
    useAugDeckStore.setState({
      connection: 'connecting',
      serverVersion: null,
      lastSeq: 0,
      sessions: new Map(),
      panels: new Map(),
    });
  });

  it('hydrates from hello', () => {
    useAugDeckStore.getState().apply(
      server('hello', {
        serverVersion: '0.1.0',
      daemonId: 'd1',
      hostName: 'test-host',
        seq: 5,
        sessions: [
          {
            sid: 's_1',
            name: 'api',
            cwd: '/tmp/api',
            state: 'idle',
            needsYou: [],
            flags: { unread: false, compacting: false, bgTasks: 0, keepHot: false },
            createdAt: 1,
            lastEventAt: 2,
          },
        ],
        groups: [],
        panels: [],
        layouts: [],
        keybindings: null,
        feedback: [],
        glossaries: [],
      }),
    );

    const state = useAugDeckStore.getState();
    expect(state.serverVersion).toBe('0.1.0');
    expect(state.lastSeq).toBe(5);
    expect(state.sessions.size).toBe(1);
    expect(state.sessions.get('s_1')?.name).toBe('api');
  });

  it('applies upsert then removal', () => {
    const session = {
      sid: 's_2',
      name: 'web',
      cwd: '/tmp/web',
      state: 'working' as const,
      needsYou: [],
      flags: { unread: false, compacting: false, bgTasks: 0, keepHot: false },
      createdAt: 1,
      lastEventAt: 2,
    };
    useAugDeckStore.getState().apply(server('session.upsert', { session }, 6));
    expect(useAugDeckStore.getState().sessions.get('s_2')?.state).toBe('working');

    useAugDeckStore.getState().apply(server('session.removed', { sid: 's_2' }, 7));
    expect(useAugDeckStore.getState().sessions.size).toBe(0);
    expect(useAugDeckStore.getState().lastSeq).toBe(7);
  });

  it('ignores messages it has no reducer for without losing seq', () => {
    useAugDeckStore.getState().apply(server('pong', {}, 11));
    expect(useAugDeckStore.getState().lastSeq).toBe(11);
  });
});
