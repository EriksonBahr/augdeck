import type { NeedsYouSource, Session, SessionActivity, SessionState } from '@augdeck/shared';
import { isKnownHookEvent, type HookBody, type HookEventName } from '../hooks/events.js';

/** Everything that can move a session through C4: hooks (C2), PTY exits and C1 actions. */
export type StateEvent =
  | { kind: 'hook'; name: string; body: HookBody; at: number; focused: boolean }
  | { kind: 'exit'; at: number }
  | { kind: 'action'; action: 'park' | 'resume' | 'kill'; at: number };

const PREVIEW_MAX = 140;

/**
 * C4 2.3.0: the hooks that mean work on the conversation and move `lastActiveAt`. Left out on
 * purpose: `SessionStart` (every lazy resume fires it), `SessionEnd`, `Notification` (an idle
 * reminder is the absence of work) and `MessageDisplay` (a resume may redraw old messages).
 */
const ACTIVE_HOOKS: ReadonlySet<HookEventName> = new Set<HookEventName>([
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PermissionRequest',
  'PermissionDenied',
  'Elicitation',
  'ElicitationResult',
  'SubagentStart',
  'SubagentStop',
  'TaskCreated',
  'TaskCompleted',
  'Stop',
  'StopFailure',
  'PreCompact',
  'PostCompact',
]);

const ESC = 0x1b;
const CSI_OPEN = 0x5b;
const PARAM_MIN = 0x20;
const PARAM_MAX = 0x3f;
const DEL = 0x7f;

/**
 * C4 state machine as a pure function. `needsYou` is a set of sources and outranks the turn:
 * the session only leaves `needs_you` once the set empties.
 */
export function reduce(session: Session, event: StateEvent): Session {
  switch (event.kind) {
    case 'hook':
      return reduceHook(session, event);
    case 'exit':
      return session.state === 'parked' || session.state === 'dead'
        ? session
        : patch(session, { state: 'dead', needsYou: [], lastEventAt: event.at });
    case 'action':
      return reduceAction(session, event.action, event.at);
  }
}

function reduceHook(
  session: Session,
  event: { name: string; body: HookBody; at: number; focused: boolean },
): Session {
  const { name } = event;
  if (!isKnownHookEvent(name)) return session;
  // A parked or dead session has no process; only a fresh SessionStart brings it back.
  if (!isLive(session.state) && name !== 'SessionStart') return session;
  const next = applyHook(session, name, event);
  return ACTIVE_HOOKS.has(name) ? patch(next, { lastActiveAt: event.at }) : next;
}

function applyHook(
  session: Session,
  name: HookEventName,
  event: { body: HookBody; at: number; focused: boolean },
): Session {
  const { body, at, focused } = event;
  switch (name) {
    case 'SessionStart':
      return patch(session, {
        state: 'idle',
        needsYou: [],
        flags: { ...session.flags, compacting: false },
        lastEventAt: at,
        parkedAt: undefined,
      });

    case 'UserPromptSubmit': {
      const needsYou = without(session.needsYou, 'idle_prompt');
      return patch(session, {
        state: needsYou.length > 0 ? 'needs_you' : 'working',
        needsYou,
        lastEventAt: at,
      });
    }

    case 'PreToolUse':
      return withTool(session, body, at, at);

    case 'PostToolUseFailure':
      return withTool(session, body, at, undefined);

    case 'PostToolUse':
      return clearSource(withTool(session, body, at, undefined), 'permission', at, 'working');

    case 'Notification': {
      const source = notificationSource(body);
      // C4 3.0.1: Claude Code sends it after every turn; outside one it would block parking.
      if (source === 'idle_prompt' && session.state !== 'working') return session;
      return source === null ? patch(session, { lastEventAt: at }) : addSource(session, source, at);
    }

    case 'PermissionRequest':
      return addSource(session, 'permission', at);

    case 'PermissionDenied':
      return clearSource(session, 'permission', at, 'working');

    case 'Elicitation':
      return addSource(session, 'elicitation', at);

    case 'ElicitationResult':
      return clearSource(session, 'elicitation', at, 'working');

    case 'SubagentStart':
    case 'TaskCreated':
      return withBgTasks(session, 1, at);

    case 'SubagentStop':
    case 'TaskCompleted':
      return withBgTasks(session, -1, at);

    case 'Stop':
    case 'StopFailure':
      return stop(session, at, focused);

    case 'PreCompact':
      return withCompacting(session, true, at);

    case 'PostCompact':
      return withCompacting(session, false, at);

    case 'MessageDisplay':
      return withPreview(session, body, at);

    case 'SessionEnd':
      return patch(session, { state: 'dead', needsYou: [], lastEventAt: at });
  }
}

function reduceAction(session: Session, action: 'park' | 'resume' | 'kill', at: number): Session {
  switch (action) {
    case 'park':
      if (!isLive(session.state)) return session;
      return patch(session, { state: 'parked', needsYou: [], lastEventAt: at, parkedAt: at });
    case 'resume':
      if (isLive(session.state)) return session;
      return patch(session, {
        state: 'starting',
        needsYou: [],
        flags: { ...session.flags, compacting: false },
        lastEventAt: at,
        parkedAt: undefined,
      });
    case 'kill':
      if (session.state === 'dead') return session;
      return patch(session, { state: 'dead', needsYou: [], lastEventAt: at });
  }
}

/** The turn ends, but a pending idle prompt stays answerable (C4). */
function stop(session: Session, at: number, focused: boolean): Session {
  const needsYou = session.needsYou.filter((source) => source === 'idle_prompt');
  return patch(session, {
    state: needsYou.length > 0 ? 'needs_you' : 'idle',
    needsYou,
    flags: focused ? session.flags : { ...session.flags, unread: true },
    lastEventAt: at,
  });
}

function addSource(session: Session, source: NeedsYouSource, at: number): Session {
  if (!isLive(session.state)) return session;
  const needsYou = session.needsYou.includes(source)
    ? session.needsYou
    : [...session.needsYou, source];
  return patch(session, { state: 'needs_you', needsYou, lastEventAt: at });
}

/** `landing` only applies when this was the last pending source. */
function clearSource(
  session: Session,
  source: NeedsYouSource,
  at: number,
  landing: SessionState,
): Session {
  if (!session.needsYou.includes(source)) return patch(session, { lastEventAt: at });
  const needsYou = without(session.needsYou, source);
  const state =
    needsYou.length > 0 ? 'needs_you' : session.state === 'needs_you' ? landing : session.state;
  return patch(session, { state, needsYou, lastEventAt: at });
}

function withTool(
  session: Session,
  body: HookBody,
  at: number,
  toolStartedAt: number | undefined,
): Session {
  const lastTool = body.tool_name;
  if (lastTool === undefined) return patch(session, { lastEventAt: at });
  const activity: SessionActivity = { ...session.activity, lastTool, since: at };
  if (toolStartedAt === undefined) delete activity.toolStartedAt;
  else activity.toolStartedAt = toolStartedAt;
  return patch(session, { activity, lastEventAt: at });
}

/** Best-effort: a `MessageDisplay` without text must not break anything (C4 rule 3). */
function withPreview(session: Session, body: HookBody, at: number): Session {
  const raw = body['message'];
  if (typeof raw !== 'string') return patch(session, { lastEventAt: at });
  const lastMsgPreview = stripAnsi(raw).replace(/\s+/g, ' ').trim().slice(0, PREVIEW_MAX);
  if (lastMsgPreview.length === 0) return patch(session, { lastEventAt: at });
  return patch(session, {
    activity: { since: at, ...session.activity, lastMsgPreview },
    lastEventAt: at,
  });
}

function withBgTasks(session: Session, delta: number, at: number): Session {
  const bgTasks = Math.max(0, session.flags.bgTasks + delta);
  return patch(session, { flags: { ...session.flags, bgTasks }, lastEventAt: at });
}

function withCompacting(session: Session, compacting: boolean, at: number): Session {
  return patch(session, { flags: { ...session.flags, compacting }, lastEventAt: at });
}

function notificationSource(body: HookBody): NeedsYouSource | null {
  const text = `${str(body['notification_type'])} ${str(body['message'])}`.toLowerCase();
  if (/permission|approve|allow/.test(text)) return 'permission';
  if (/elicit/.test(text)) return 'elicitation';
  if (/waiting|idle|input/.test(text)) return 'idle_prompt';
  return null;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Escape sequences and control bytes never reach the preview; `since` keeps the tool clock. */
function stripAnsi(text: string): string {
  let out = '';
  let inEscape = false;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (inEscape) {
      if (code !== CSI_OPEN && (code < PARAM_MIN || code > PARAM_MAX)) inEscape = false;
      continue;
    }
    if (code === ESC) {
      inEscape = true;
      continue;
    }
    out += code < PARAM_MIN || code === DEL ? ' ' : char;
  }
  return out;
}

function isLive(state: SessionState): boolean {
  return state !== 'parked' && state !== 'dead';
}

function without(sources: NeedsYouSource[], source: NeedsYouSource): NeedsYouSource[] {
  return sources.filter((candidate) => candidate !== source);
}

function patch(session: Session, changes: Partial<Session>): Session {
  return { ...session, ...changes, sid: session.sid };
}
