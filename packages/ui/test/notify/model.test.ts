import { describe, expect, it, vi } from 'vitest';
import type { Session } from '@augdeck/shared';
import { badgeState, buildSnapshot, createBadge, diffEvents, pageTitle } from '../../src/notify';
import { makeSession } from '../../src/shell/__fixtures__/fakeServices';

const snapshotOf = (sessions: Session[]) => buildSnapshot(new Map(sessions.map((s) => [s.sid, s])));

const unread = (sid: string, preview: string): Session =>
  makeSession({
    sid,
    flags: { unread: true, compacting: false, bgTasks: 0, keepHot: false },
    activity: { since: 1, lastMsgPreview: preview },
  });

describe('snapshot', () => {
  it('counts every pending needsYou source', () => {
    const session = makeSession({
      sid: 's1',
      state: 'needs_you',
      needsYou: ['permission', 'elicitation'],
    });
    const entry = snapshotOf([session]).get('s1');
    expect(entry?.pending).toBe(2);
    expect(entry?.reason).toBe('permission pending');
  });

  it('falls back to the message preview when nothing is pending', () => {
    expect(snapshotOf([unread('s1', 'testes verdes')]).get('s1')?.reason).toBe('testes verdes');
  });
});

describe('diffEvents', () => {
  it('emits nothing for the baseline snapshot', () => {
    expect(diffEvents(null, snapshotOf([makeSession({ sid: 's1', state: 'needs_you' })]))).toEqual(
      [],
    );
  });

  it('re-fires while already in needs_you only when a new pending item lands', () => {
    const one = snapshotOf([
      makeSession({ sid: 's1', state: 'needs_you', needsYou: ['permission'] }),
    ]);
    const same = snapshotOf([
      makeSession({ sid: 's1', state: 'needs_you', needsYou: ['permission'] }),
    ]);
    const two = snapshotOf([
      makeSession({ sid: 's1', state: 'needs_you', needsYou: ['permission', 'elicitation'] }),
    ]);

    expect(diffEvents(one, same)).toEqual([]);
    expect(diffEvents(one, two).map((e) => e.kind)).toEqual(['needs_you']);
  });

  it('gives needs_you priority over unread on the same session', () => {
    const before = snapshotOf([makeSession({ sid: 's1' })]);
    const after = snapshotOf([
      makeSession({
        sid: 's1',
        state: 'needs_you',
        needsYou: ['permission'],
        flags: { unread: true, compacting: false, bgTasks: 0, keepHot: false },
      }),
    ]);
    expect(diffEvents(before, after).map((e) => e.kind)).toEqual(['needs_you']);
  });

  it('fires unread once, on the rising edge, with the message preview', () => {
    const before = snapshotOf([makeSession({ sid: 's1' })]);
    const after = snapshotOf([unread('s1', 'testes verdes')]);
    const events = diffEvents(before, after);
    expect(events[0]?.title).toBe('「s1」 terminou');
    expect(events[0]?.body).toBe('testes verdes');
    expect(diffEvents(after, after)).toEqual([]);
  });
});

describe('needs_you title', () => {
  const titleFor = (needsYou: Session['needsYou']): string | undefined => {
    const session = makeSession({ sid: 's1', name: 'api', state: 'needs_you', needsYou });
    return diffEvents(snapshotOf([makeSession({ sid: 's1', name: 'api' })]), snapshotOf([session]))[0]
      ?.title;
  };

  it('names the session alone for a single pending item', () => {
    expect(titleFor(['permission'])).toBe('「api」 needs you');
  });

  it('carries the current count when several are already waiting', () => {
    expect(titleFor(['permission', 'elicitation'])).toBe('「api」 2 pending');
  });
});

describe('badge counters', () => {
  it('counts a needs_you session once, never also as unread', () => {
    const alerting = makeSession({
      sid: 's1',
      state: 'needs_you',
      needsYou: ['permission'],
      flags: { unread: true, compacting: false, bgTasks: 0, keepHot: false },
    });
    expect(badgeState(snapshotOf([alerting, unread('s2', 'ok')]))).toEqual({
      needsYou: 1,
      unread: 1,
    });
  });

  it('titles the page after the alert counter', () => {
    expect(pageTitle({ needsYou: 2, unread: 3 })).toBe('(2●) AugDeck');
    expect(pageTitle({ needsYou: 0, unread: 1 })).toBe('(●) AugDeck');
    expect(pageTitle({ needsYou: 0, unread: 0 })).toBe('AugDeck');
  });
});

describe('badge without canvas', () => {
  it('still counts in the title when no 2D context exists', () => {
    const spy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(undefined as never);
    const doc = document.implementation.createHTMLDocument('AugDeck');

    const badge = createBadge(doc);
    expect(() => badge.apply({ needsYou: 2, unread: 0 })).not.toThrow();
    expect(doc.title).toBe('(2●) AugDeck');
    expect(doc.getElementById('augdeck-favicon')).toBeNull();

    spy.mockRestore();
  });
});

describe('buildSnapshot', () => {
  it('is empty without sessions', () => {
    expect(buildSnapshot(new Map()).size).toBe(0);
    expect(snapshotOf([makeSession({ sid: 's1' })]).get('s1')?.pending).toBe(0);
  });
});
