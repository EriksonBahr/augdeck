import type { NeedsYouSource, Session, SessionState } from '@augdeck/shared';

/** One notification per session per window; everything else in it is dropped, not deferred. */
export const NOTIFY_WINDOW_MS = 10_000;
export const BODY_MAX = 120;
export const BASE_TITLE = 'AugDeck';

export type NotifyKind = 'needs_you' | 'unread';

export interface NotifyEvent {
  sid: string;
  name: string;
  kind: NotifyKind;
  title: string;
  body: string;
}

export interface SessionSnapshot {
  name: string;
  state: SessionState;
  /** How many `needsYou` sources are waiting on the operator. */
  pending: number;
  unread: boolean;
  /** What to put in the body of a `needs_you` notification. */
  reason: string;
  preview: string;
}

export type Snapshot = ReadonlyMap<string, SessionSnapshot>;

export interface BadgeState {
  needsYou: number;
  unread: number;
}

const SOURCE_LABEL: Record<NeedsYouSource, string> = {
  permission: 'permission pending',
  elicitation: 'question pending',
  idle_prompt: 'waiting for you',
};

export function buildSnapshot(sessions: ReadonlyMap<string, Session>): Snapshot {
  const snapshot = new Map<string, SessionSnapshot>();
  for (const session of sessions.values()) {
    const source = session.needsYou[0];
    const preview = session.activity?.lastMsgPreview ?? '';
    snapshot.set(session.sid, {
      name: session.name,
      state: session.state,
      pending: session.needsYou.length,
      unread: session.flags.unread,
      reason: source === undefined ? preview : SOURCE_LABEL[source],
      preview,
    });
  }
  return snapshot;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** Carries the count as it stands right now: the alert is never held back to aggregate. */
function needsYouEvent(sid: string, s: SessionSnapshot): NotifyEvent {
  return {
    sid,
    name: s.name,
    kind: 'needs_you',
    title: s.pending > 1 ? `「${s.name}」 ${s.pending} pending` : `「${s.name}」 needs you`,
    body: truncate(s.reason, BODY_MAX),
  };
}

function unreadEvent(sid: string, s: SessionSnapshot): NotifyEvent {
  return {
    sid,
    name: s.name,
    kind: 'unread',
    title: `「${s.name}」 finished`,
    body: truncate(s.preview, BODY_MAX),
  };
}

/** A null `prev` is the baseline taken at mount: pending items already there are not re-announced. */
export function diffEvents(prev: Snapshot | null, next: Snapshot): NotifyEvent[] {
  if (prev === null) return [];
  const events: NotifyEvent[] = [];
  for (const [sid, current] of next) {
    const before = prev.get(sid);
    const entered =
      current.state === 'needs_you' &&
      (before === undefined || before.state !== 'needs_you' || current.pending > before.pending);
    if (entered) {
      events.push(needsYouEvent(sid, current));
      continue;
    }
    if (current.unread && before?.unread !== true) events.push(unreadEvent(sid, current));
  }
  return events;
}

/** C4 visual mapping: a `needs_you` session already counts as alert, never as unread. */
export function badgeState(snapshot: Snapshot): BadgeState {
  let needsYou = 0;
  let unread = 0;
  for (const session of snapshot.values()) {
    if (session.state === 'needs_you') needsYou += 1;
    else if (session.unread) unread += 1;
  }
  return { needsYou, unread };
}

export function pageTitle(badge: BadgeState, base: string = BASE_TITLE): string {
  if (badge.needsYou > 0) return `(${badge.needsYou}●) ${base}`;
  if (badge.unread > 0) return `(●) ${base}`;
  return base;
}
