import { describe, expect, it } from 'vitest';
import type { NeedsYouSource, Session, SessionState } from '@augdeck/shared';
import { reduce, type StateEvent } from '../src/state/reducer.js';

const AT = 1_754_150_400_000;

function session(overrides: Partial<Session> = {}): Session {
  return {
    sid: 's_1',
    name: 'demo',
    cwd: '/tmp/demo',
    state: 'idle',
    needsYou: [],
    flags: { unread: false, compacting: false, bgTasks: 0, keepHot: false },
    createdAt: 1,
    lastEventAt: 1,
    ...overrides,
  };
}

function hook(name: string, body: Record<string, unknown> = {}, focused = false): StateEvent {
  return { kind: 'hook', name, body, at: AT, focused };
}

interface Row {
  it: string;
  from: Partial<Session>;
  event: StateEvent;
  state: SessionState;
  needsYou?: NeedsYouSource[];
}

/** C4 transition table, one row per documented trigger. */
const TABLE: Row[] = [
  { it: 'starting -> idle on SessionStart', from: { state: 'starting' }, event: hook('SessionStart', { session_id: 'c1', source: 'startup' }), state: 'idle' },
  { it: 'dead -> idle on SessionStart', from: { state: 'dead' }, event: hook('SessionStart', { source: 'resume' }), state: 'idle' },
  { it: 'idle -> working on UserPromptSubmit', from: { state: 'idle' }, event: hook('UserPromptSubmit'), state: 'working' },
  { it: 'needs_you -> working on UserPromptSubmit once the prompt is answered', from: { state: 'needs_you', needsYou: ['idle_prompt'] }, event: hook('UserPromptSubmit'), state: 'working', needsYou: [] },
  { it: 'working -> needs_you on PermissionRequest', from: { state: 'working' }, event: hook('PermissionRequest', { tool_name: 'Bash' }), state: 'needs_you', needsYou: ['permission'] },
  { it: 'working -> needs_you on Elicitation', from: { state: 'working' }, event: hook('Elicitation', { message: 'Which branch?' }), state: 'needs_you', needsYou: ['elicitation'] },
  { it: 'working -> needs_you on a permission Notification', from: { state: 'working' }, event: hook('Notification', { message: 'Claude needs your permission to use Bash' }), state: 'needs_you', needsYou: ['permission'] },
  { it: 'working -> needs_you on an idle Notification', from: { state: 'working' }, event: hook('Notification', { message: 'Claude is waiting for your input' }), state: 'needs_you', needsYou: ['idle_prompt'] },
  { it: 'working stays working on an unmatched Notification', from: { state: 'working' }, event: hook('Notification', { message: 'compacted the transcript' }), state: 'working', needsYou: [] },
  { it: 'needs_you -> working on PostToolUse after a permission', from: { state: 'needs_you', needsYou: ['permission'] }, event: hook('PostToolUse', { tool_name: 'Bash' }), state: 'working', needsYou: [] },
  { it: 'needs_you -> working on PermissionDenied', from: { state: 'needs_you', needsYou: ['permission'] }, event: hook('PermissionDenied', { tool_name: 'Bash' }), state: 'working', needsYou: [] },
  { it: 'needs_you -> working on ElicitationResult', from: { state: 'needs_you', needsYou: ['elicitation'] }, event: hook('ElicitationResult', { action: 'accept' }), state: 'working', needsYou: [] },
  { it: 'working -> idle on Stop', from: { state: 'working' }, event: hook('Stop'), state: 'idle' },
  { it: 'working -> idle on StopFailure', from: { state: 'working' }, event: hook('StopFailure', { error: 'api error' }), state: 'idle' },
  { it: 'idle -> parked on session.park', from: { state: 'idle' }, event: { kind: 'action', action: 'park', at: AT }, state: 'parked' },
  { it: 'parked -> starting on session.resume', from: { state: 'parked', parkedAt: 1 }, event: { kind: 'action', action: 'resume', at: AT }, state: 'starting' },
  { it: 'dead -> starting on session.resume', from: { state: 'dead' }, event: { kind: 'action', action: 'resume', at: AT }, state: 'starting' },
  { it: 'working -> dead on a pty exit', from: { state: 'working' }, event: { kind: 'exit', at: AT }, state: 'dead' },
  { it: 'working -> dead on SessionEnd', from: { state: 'working' }, event: hook('SessionEnd', { reason: 'exit' }), state: 'dead' },
  { it: 'needs_you -> dead on session.kill', from: { state: 'needs_you', needsYou: ['permission'] }, event: { kind: 'action', action: 'kill', at: AT }, state: 'dead', needsYou: [] },
  { it: 'parked stays parked on the exit its own park caused', from: { state: 'parked', parkedAt: 1 }, event: { kind: 'exit', at: AT }, state: 'parked' },
];

describe('C4 transition table', () => {
  for (const row of TABLE) {
    it(row.it, () => {
      const next = reduce(session(row.from), row.event);
      expect(next.state).toBe(row.state);
      if (row.needsYou) expect(next.needsYou).toEqual(row.needsYou);
    });
  }
});

describe('needsYou precedence', () => {
  it('keeps needs_you until the set empties', () => {
    const start = session({ state: 'working' });
    const withPermission = reduce(start, hook('PermissionRequest', { tool_name: 'Bash' }));
    const withBoth = reduce(withPermission, hook('Elicitation', { message: 'which?' }));
    expect(withBoth.needsYou).toEqual(['permission', 'elicitation']);

    const afterTool = reduce(withBoth, hook('PostToolUse', { tool_name: 'Bash' }));
    expect(afterTool.state).toBe('needs_you');
    expect(afterTool.needsYou).toEqual(['elicitation']);

    const afterElicitation = reduce(afterTool, hook('ElicitationResult'));
    expect(afterElicitation.state).toBe('working');
    expect(afterElicitation.needsYou).toEqual([]);
  });

  it('never duplicates a source', () => {
    const once = reduce(session({ state: 'working' }), hook('PermissionRequest'));
    const twice = reduce(once, hook('PermissionRequest'));
    expect(twice.needsYou).toEqual(['permission']);
  });

  it('keeps needs_you after Stop when an idle prompt is pending', () => {
    const pending = session({ state: 'needs_you', needsYou: ['idle_prompt'] });
    const stopped = reduce(pending, hook('Stop'));
    expect(stopped.state).toBe('needs_you');
    expect(stopped.needsYou).toEqual(['idle_prompt']);

    const answered = reduce(stopped, hook('UserPromptSubmit'));
    expect(answered.state).toBe('working');
  });

  it('ignores the idle notification outside a turn: state, sources and clock stay', () => {
    const idleNotification = hook('Notification', {
      notification_type: 'idle_prompt',
      message: 'Claude is waiting for your input',
    });
    const outsideATurn: Partial<Session>[] = [
      { state: 'idle' },
      { state: 'idle', flags: { unread: true, compacting: false, bgTasks: 0, keepHot: false } },
      { state: 'starting' },
      { state: 'needs_you', needsYou: ['permission'] },
    ];
    for (const from of outsideATurn) {
      const before = session(from);
      expect(reduce(before, idleNotification)).toBe(before);
    }
    expect(reduce(session({ state: 'working' }), idleNotification)).toMatchObject({
      state: 'needs_you',
      needsYou: ['idle_prompt'],
      lastEventAt: AT,
    });
  });

  it('drops sources that cannot outlive the turn on Stop', () => {
    const pending = session({ state: 'needs_you', needsYou: ['permission', 'elicitation'] });
    const stopped = reduce(pending, hook('Stop'));
    expect(stopped.needsYou).toEqual([]);
    expect(stopped.state).toBe('idle');
  });

  it('ignores a PostToolUse that resolves nothing', () => {
    const working = session({ state: 'working' });
    expect(reduce(working, hook('PostToolUse', { tool_name: 'Bash' })).state).toBe('working');
    const idle = session({ state: 'idle' });
    expect(reduce(idle, hook('PostToolUse', { tool_name: 'Bash' })).state).toBe('idle');
  });

  it('clears the pending set when the session dies or is parked', () => {
    const pending = session({ state: 'needs_you', needsYou: ['permission'] });
    expect(reduce(pending, { kind: 'exit', at: AT }).needsYou).toEqual([]);
    expect(reduce(pending, { kind: 'action', action: 'park', at: AT }).needsYou).toEqual([]);
    expect(reduce(pending, hook('SessionStart')).needsYou).toEqual([]);
  });
});

describe('unread', () => {
  it('marks unread when the turn ends on an unfocused tab', () => {
    const next = reduce(session({ state: 'working' }), hook('Stop', {}, false));
    expect(next.flags.unread).toBe(true);
  });

  it('leaves unread alone when the tab is focused', () => {
    const next = reduce(session({ state: 'working' }), hook('Stop', {}, true));
    expect(next.flags.unread).toBe(false);
  });
});

describe('flags and activity', () => {
  it('toggles compacting without touching the state', () => {
    const working = session({ state: 'working' });
    const compacting = reduce(working, hook('PreCompact', { trigger: 'auto' }));
    expect(compacting.flags.compacting).toBe(true);
    expect(compacting.state).toBe('working');
    expect(reduce(compacting, hook('PostCompact')).flags.compacting).toBe(false);
  });

  it('counts background work and never goes below zero', () => {
    const one = reduce(session(), hook('SubagentStart', { agent_type: 'Explore' }));
    const two = reduce(one, hook('TaskCreated', { description: 'suite' }));
    expect(two.flags.bgTasks).toBe(2);
    const back = reduce(reduce(two, hook('SubagentStop')), hook('TaskCompleted'));
    expect(back.flags.bgTasks).toBe(0);
    expect(reduce(back, hook('TaskCompleted')).flags.bgTasks).toBe(0);
  });

  it('tracks the running tool and its clock', () => {
    const next = reduce(session({ state: 'working' }), hook('PreToolUse', { tool_name: 'Bash' }));
    expect(next.activity).toEqual({ lastTool: 'Bash', since: AT, toolStartedAt: AT });
  });

  it('clears the in-flight stamp when the tool returns, and only then', () => {
    const running = reduce(session({ state: 'working' }), hook('PreToolUse', { tool_name: 'Bash' }));
    const other = reduce(running, { ...hook('MessageDisplay', { message: 'x' }), at: AT + 1 });
    expect(other.activity?.toolStartedAt).toBe(AT);

    for (const event of ['PostToolUse', 'PostToolUseFailure']) {
      const done = reduce(running, { ...hook(event, { tool_name: 'Bash' }), at: AT + 2 });
      expect(done.activity?.toolStartedAt).toBeUndefined();
      expect(done.activity?.lastTool).toBe('Bash');
    }
  });

  it('keeps the tool clock when a message preview arrives', () => {
    const tool = reduce(session({ state: 'working' }), hook('PreToolUse', { tool_name: 'Bash' }));
    const preview = reduce(tool, { ...hook('MessageDisplay', { message: 'Done.' }), at: AT + 5_000 });
    expect(preview.activity).toEqual({
      lastTool: 'Bash',
      since: AT,
      toolStartedAt: AT,
      lastMsgPreview: 'Done.',
    });
  });

  it('strips escape sequences and truncates the preview to 140 chars', () => {
    const esc = String.fromCharCode(27);
    const message = `${esc}[31mred${esc}[0m ${'x'.repeat(200)}`;
    const next = reduce(session(), hook('MessageDisplay', { message }));
    expect(next.activity?.lastMsgPreview).toHaveLength(140);
    expect(next.activity?.lastMsgPreview?.startsWith('red xxx')).toBe(true);
  });

  it('survives a MessageDisplay with no message', () => {
    const next = reduce(session(), hook('MessageDisplay', {}));
    expect(next.activity).toBeUndefined();
    expect(next.lastEventAt).toBe(AT);
  });
});

describe('inert events', () => {
  it('returns the same session for an event outside the C2 table', () => {
    const current = session();
    expect(reduce(current, hook('FutureEventFromANewerClaude'))).toBe(current);
  });

  it('ignores hooks for a parked or dead session', () => {
    const parked = session({ state: 'parked', parkedAt: 1 });
    expect(reduce(parked, hook('UserPromptSubmit'))).toBe(parked);
    const dead = session({ state: 'dead' });
    expect(reduce(dead, hook('Stop'))).toBe(dead);
  });

  it('ignores a resume for a live session and a park for a dead one', () => {
    const working = session({ state: 'working' });
    expect(reduce(working, { kind: 'action', action: 'resume', at: AT })).toBe(working);
    const dead = session({ state: 'dead' });
    expect(reduce(dead, { kind: 'action', action: 'park', at: AT })).toBe(dead);
    expect(reduce(dead, { kind: 'exit', at: AT })).toBe(dead);
  });

  it('never mutates its input', () => {
    const current = session({ state: 'working' });
    const snapshot = JSON.stringify(current);
    reduce(current, hook('PermissionRequest', { tool_name: 'Bash' }));
    expect(JSON.stringify(current)).toBe(snapshot);
  });
});
