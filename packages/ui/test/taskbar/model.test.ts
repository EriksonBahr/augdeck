import { describe, expect, it } from 'vitest';
import type { Session } from '@augdeck/shared';
import { makeSession } from '../../src/shell/__fixtures__/fakeServices';
import {
  buildChips,
  chipIntent,
  sessionHue,
  truncate,
  wrapIndex,
  STALL_MS,
} from '../../src/taskbar/model';

const map = (sessions: Session[]): Map<string, Session> =>
  new Map(sessions.map((session) => [session.sid, session]));

const NOW = 1_000_000;

describe('chip model', () => {
  it('orders chips oldest first and labels them by session', () => {
    const sessions = map([
      makeSession({ sid: 's1', name: 'alpha', needsYou: ['elicitation'], lastEventAt: 30 }),
      makeSession({ sid: 's2', name: 'beta', needsYou: ['permission'], lastEventAt: 20 }),
    ]);
    const chips = buildChips(sessions, NOW);

    expect(chips.map((chip) => chip.key)).toEqual(['mirror:s2', 'mirror:s1']);
    expect(chips.map((chip) => chip.label)).toEqual(['beta', 'alpha']);
  });

  it('mirrors only the sources the TUI answers, and degrades to no chip without sessions', () => {
    const sessions = map([
      makeSession({ sid: 's1', needsYou: ['idle_prompt'] }),
      makeSession({ sid: 's2', needsYou: ['elicitation'] }),
    ]);
    expect(buildChips(sessions, NOW).map((chip) => chip.key)).toEqual(['mirror:s2']);
    expect(buildChips(new Map(), NOW)).toEqual([]);
  });

  it('keeps hues apart per session', () => {
    expect(sessionHue('s1')).not.toBe(sessionHue('s2'));
    expect(sessionHue('s1')).toBe(sessionHue('s1'));
  });

  it('truncates at 80 chars', () => {
    expect(truncate('x'.repeat(80))).toHaveLength(80);
    expect(truncate('x'.repeat(200))).toBe(`${'x'.repeat(79)}…`);
  });
});

describe('long-running tool watchdog', () => {
  const working = (toolStartedAt: number | undefined, lastTool = 'Bash'): Session =>
    makeSession({
      sid: 's1',
      state: 'working',
      activity: { lastTool, since: toolStartedAt ?? NOW, ...(toolStartedAt === undefined ? {} : { toolStartedAt }) },
    });

  it('says nothing until the tool crosses the threshold', () => {
    expect(buildChips(map([working(NOW - STALL_MS + 1)]), NOW)).toEqual([]);
  });

  it('names the tool and its age once it stalls', () => {
    const chips = buildChips(map([working(NOW - 12 * 60_000)]), NOW);
    expect(chips).toHaveLength(1);
    expect(chips[0]).toMatchObject({ kind: 'stall', tool: 'Bash', minutes: 12, sid: 's1' });
  });

  it('ignores a session whose tool already returned', () => {
    expect(buildChips(map([working(undefined)]), NOW)).toEqual([]);
  });

  it('ignores a stale timestamp on a session that is no longer working', () => {
    const idle = makeSession({
      sid: 's1',
      state: 'idle',
      activity: { lastTool: 'Bash', since: NOW, toolStartedAt: NOW - STALL_MS * 2 },
    });
    expect(buildChips(map([idle]), NOW)).toEqual([]);
  });

  it('offers only the jump to the session', () => {
    const [chip] = buildChips(map([working(NOW - STALL_MS)]), NOW);
    expect(chipIntent(chip, 'enter')).toEqual({ type: 'goto', sid: 's1' });
    expect(chipIntent(chip, 'x')).toBeNull();
  });
});

describe('chip keymap (C6 leader+d)', () => {
  const [mirrorChip] = buildChips(map([makeSession({ sid: 's2', needsYou: ['permission'] })]), NOW);

  it('maps arrows, enter and esc', () => {
    expect(chipIntent(mirrorChip, 'left')).toEqual({ type: 'move', delta: -1 });
    expect(chipIntent(mirrorChip, 'right')).toEqual({ type: 'move', delta: 1 });
    expect(chipIntent(mirrorChip, 'enter')).toEqual({ type: 'goto', sid: 's2' });
    expect(chipIntent(mirrorChip, 'esc')).toEqual({ type: 'exit' });
  });

  it('ignores keys the chip does not own', () => {
    expect(chipIntent(mirrorChip, '1')).toBeNull();
    expect(chipIntent(mirrorChip, 'x')).toBeNull();
    expect(chipIntent(undefined, 'enter')).toBeNull();
  });

  it('wraps the cursor around both ends', () => {
    expect(wrapIndex(-1, 3)).toBe(2);
    expect(wrapIndex(3, 3)).toBe(0);
    expect(wrapIndex(0, 0)).toBe(-1);
  });
});
