import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@augdeck/shared';
import { createActionRegistry, type ActionRegistry } from '../../src/keys/actions';
import { NOTIFY_SOUND_ACTION, useNotifications } from '../../src/notify';
import { makeSession } from '../../src/shell/__fixtures__/fakeServices';
import { useShellStore } from '../../src/shell/shellStore';
import { useAugDeckStore } from '../../src/state';
import {
  FAVICON_DATA_URL,
  StubNotification,
  audioLog,
  canvasLog,
  favicon,
  push,
  resetHarness,
  setWindowState,
  settle,
  shown,
} from './harness';
import { applyTokens, token } from '../theme/tokens';

const idle = (sid: string, name = sid): Session => makeSession({ sid, name });

const needsYou = (
  sid: string,
  name = sid,
  sources: Session['needsYou'] = ['permission'],
): Session => makeSession({ sid, name, state: 'needs_you', needsYou: sources });

function mount(): ActionRegistry {
  const registry = createActionRegistry();
  renderHook(() => useNotifications(registry));
  return registry;
}

beforeEach(() => {
  resetHarness();
  useShellStore.setState({ activeSid: null, mru: [] });
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('F14 acceptance', () => {
  it('1 · hidden window + needs_you notifies, and the click focuses window and tab', () => {
    setWindowState({ hidden: true, focused: false });
    const focusSpy = vi.spyOn(globalThis, 'focus').mockImplementation(() => {});
    mount();

    push('session.upsert', { session: idle('s1', 'api') });
    push('session.upsert', { session: needsYou('s1', 'api') });

    expect(shown).toHaveLength(1);
    expect(shown[0]?.title).toBe('「api」 needs you');
    expect(shown[0]?.body).toBe('permission pending');
    expect(shown[0]?.tag).toBe('augdeck:s1');

    shown[0]?.click();

    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(useShellStore.getState().activeSid).toBe('s1');
    expect(useAugDeckStore.getState().focusedSid).toBe('s1');
    expect(shown[0]?.isClosed()).toBe(true);
  });

  it('2 · a focused window gets the badge only, never an OS notification', () => {
    setWindowState({ hidden: false, focused: true });
    mount();

    push('session.upsert', { session: needsYou('s1', 'api') });
    push('session.upsert', {
      session: makeSession({
        sid: 's2',
        name: 'web',
        flags: { unread: true, compacting: false, bgTasks: 0, keepHot: false },
        activity: { since: 1, lastMsgPreview: 'build ok' },
      }),
    });

    expect(shown).toHaveLength(0);
    expect(document.title).toBe('(1●) AugDeck');
    expect(favicon()?.href).toBe(FAVICON_DATA_URL);
  });

  it('3 · favicon and title count pending items and clear when they are resolved', () => {
    setWindowState({ hidden: false, focused: true });
    const removeTokens = applyTokens(document);
    mount();

    push('session.upsert', { session: needsYou('s1', 'api') });
    push('session.upsert', { session: needsYou('s2', 'web') });

    expect(document.title).toBe('(2●) AugDeck');
    expect(canvasLog.texts.at(-1)).toBe('2');
    expect(canvasLog.fills.at(-1)).toBe(token('--attention'));
    removeTokens();
    expect(favicon()?.href).toBe(FAVICON_DATA_URL);

    push('session.upsert', { session: idle('s1', 'api') });
    expect(document.title).toBe('(1●) AugDeck');

    push('session.upsert', { session: idle('s2', 'web') });
    expect(document.title).toBe('AugDeck');
    expect(favicon()).toBeNull();
  });

  it('4 · a burst of needs_you sources in 3s is exactly one notification', () => {
    setWindowState({ hidden: true, focused: false });
    mount();

    const sources: Session['needsYou'] = ['permission'];
    push('session.upsert', { session: idle('s1', 'api') });
    push('session.upsert', { session: needsYou('s1', 'api', [...sources]) });

    for (const source of ['elicitation', 'idle_prompt'] as const) {
      vi.advanceTimersByTime(500);
      sources.push(source);
      push('session.upsert', { session: needsYou('s1', 'api', [...sources]) });
    }

    expect(shown).toHaveLength(1);
    expect(shown[0]?.title).toBe('「api」 needs you');
    expect(document.title).toBe('(1●) AugDeck');

    // Suppressed, never deferred: the window closing produces nothing on its own.
    vi.advanceTimersByTime(60_000);
    expect(shown).toHaveLength(1);
  });

  it('4 · notifies immediately with the count it has, and reopens after the window', () => {
    setWindowState({ hidden: true, focused: false });
    mount();

    push('session.upsert', { session: idle('s1', 'api') });
    push('session.upsert', {
      session: needsYou('s1', 'api', ['permission', 'elicitation']),
    });

    expect(shown).toHaveLength(1);
    expect(shown[0]?.title).toBe('「api」 2 pending');

    vi.advanceTimersByTime(10_001);
    push('session.upsert', {
      session: needsYou('s1', 'api', ['permission', 'elicitation', 'idle_prompt']),
    });

    expect(shown).toHaveLength(2);
    expect(shown[1]?.title).toBe('「api」 3 pending');
  });

  it('5 · a denied permission is asked once and never blocks the badge', async () => {
    setWindowState({ hidden: true, focused: false });
    StubNotification.permission = 'default';
    StubNotification.requestPermission.mockImplementation(() => {
      StubNotification.permission = 'denied';
      return Promise.resolve<NotificationPermission>('denied');
    });
    mount();

    push('session.upsert', { session: needsYou('s1', 'api') });
    push('session.upsert', { session: needsYou('s2', 'web') });
    await settle();
    push('session.upsert', { session: needsYou('s3', 'db') });
    await settle();

    expect(StubNotification.requestPermission).toHaveBeenCalledTimes(1);
    expect(shown).toHaveLength(0);
    expect(document.title).toBe('(3●) AugDeck');
    expect(favicon()?.href).toBe(FAVICON_DATA_URL);
  });

  it('asks for permission on the first needs_you, never on load', async () => {
    setWindowState({ hidden: true, focused: false });
    StubNotification.permission = 'default';
    mount();

    push('session.upsert', { session: idle('s1', 'api') });
    await settle();
    expect(StubNotification.requestPermission).not.toHaveBeenCalled();

    push('session.upsert', { session: needsYou('s1', 'api') });
    await settle();
    expect(StubNotification.requestPermission).toHaveBeenCalledTimes(1);
  });
});

describe('F14 sound', () => {
  it('is off by default and never plays for unread', () => {
    setWindowState({ hidden: true, focused: false });
    mount();

    push('session.upsert', { session: needsYou('s1', 'api') });
    expect(shown).toHaveLength(1);
    expect(audioLog.started).toBe(0);
  });

  it('is a palette action, persists in localStorage and plays only for needs_you', () => {
    setWindowState({ hidden: true, focused: false });
    const registry = mount();

    const action = registry.get(NOTIFY_SOUND_ACTION);
    expect(action?.title).toBe('Toggle notification sound');
    expect(registry.list().some((a) => a.id === NOTIFY_SOUND_ACTION)).toBe(true);

    registry.run(NOTIFY_SOUND_ACTION);
    expect(localStorage.getItem('augdeck.notify.sound')).toBe('on');

    push('session.upsert', { session: needsYou('s1', 'api') });
    expect(audioLog.started).toBe(1);

    push('session.upsert', {
      session: makeSession({
        sid: 's2',
        name: 'web',
        flags: { unread: true, compacting: false, bgTasks: 0, keepHot: false },
        activity: { since: 1, lastMsgPreview: 'tests green' },
      }),
    });
    expect(shown).toHaveLength(2);
    expect(shown[1]?.title).toBe('「web」 finished');
    expect(shown[1]?.body).toBe('tests green');
    expect(audioLog.started).toBe(1);

    registry.run(NOTIFY_SOUND_ACTION);
    expect(localStorage.getItem('augdeck.notify.sound')).toBe('off');
  });
});
