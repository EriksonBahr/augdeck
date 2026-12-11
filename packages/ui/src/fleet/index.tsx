import { useEffect, useMemo, useState, type JSX } from 'react';
import type { Session, SessionState } from '@augdeck/shared';
import { useShellServices } from '../shell/services';
import { useAugDeckStore } from '../state/store';
import { activeAgo } from '../shell/lastActive';
import { useShellStore } from '../shell/shellStore';
import { TabBadge } from '../shell/tab-badge';
import { groupByCwd } from './groups';
import './fleet.css';

const CLOCK_MS = 1000;

const STATE_LABEL: Record<SessionState, string> = {
  starting: 'starting',
  working: 'working',
  needs_you: 'needs you',
  idle: 'idle',
  parked: 'parked',
  dead: 'dead',
};

export interface FleetCounts {
  working: number;
  needsYou: number;
  unread: number;
  background: number;
}

/**
 * needs_you > working > background > unread > idle > parked > dead (C4 1.2.0). A session
 * orchestrating subagents is still doing work, so it must not sink to the bottom as idle.
 */
export function fleetRank(session: Session): number {
  if (session.state === 'needs_you') return 0;
  if (session.state === 'working' || session.state === 'starting') return 1;
  if (session.flags.bgTasks > 0) return 2;
  if (session.flags.unread) return 3;
  if (session.state === 'idle') return 4;
  return session.state === 'parked' ? 5 : 6;
}

export function fleetCounts(sessions: Session[]): FleetCounts {
  let working = 0;
  let needsYou = 0;
  let unread = 0;
  let background = 0;
  for (const session of sessions) {
    if (session.state === 'working' || session.state === 'starting') working += 1;
    if (session.state === 'needs_you') needsYou += 1;
    if (session.flags.unread) unread += 1;
    background += session.flags.bgTasks;
  }
  return { working, needsYou, unread, background };
}

export function elapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  if (hours > 0) return `${hours}h${pad(minutes)}m`;
  if (minutes > 0) return `${minutes}m${pad(seconds)}s`;
  return `${seconds}s`;
}

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** Ticks the activity clocks; the sessions themselves only change on `session.upsert`. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function FleetRow({
  session,
  active,
  now,
  onSelect,
}: {
  session: Session;
  active: boolean;
  now: number;
  onSelect: (sid: string) => void;
}): JSX.Element {
  const { activity } = session;
  const tool = activity?.lastTool;
  const preview =
    session.state === 'needs_you' || session.flags.unread ? activity?.lastMsgPreview : undefined;

  return (
    <li>
      <button
        type="button"
        className="fleet-row"
        data-testid={`fleet-row-${session.sid}`}
        data-state={session.state}
        data-active={active}
        aria-current={active}
        title={`${session.cwd} · ${STATE_LABEL[session.state]} · active ${activeAgo(session, now)}`}
        onClick={() => onSelect(session.sid)}
      >
        <span className="fleet-head">
          <TabBadge session={session} />
          <span className="fleet-name">{session.name}</span>
          <span className="fleet-state">{STATE_LABEL[session.state]}</span>
          <span className="fleet-ago" data-testid={`fleet-ago-${session.sid}`}>
            {activeAgo(session, now)}
          </span>
        </span>
        {session.goal === undefined ? null : <span className="fleet-goal">{session.goal}</span>}
        {tool === undefined ? null : (
          <span className="fleet-activity">{`⚙ ${tool} · ${elapsed(now - (activity?.since ?? session.lastEventAt))}`}</span>
        )}
        {session.flags.bgTasks > 0 ? (
          <span className="fleet-background" data-testid={`fleet-bg-${session.sid}`}>
            {`⚑ ${session.flags.bgTasks} in background`}
          </span>
        ) : null}
        {preview === undefined ? null : <span className="fleet-preview">{preview}</span>}
      </button>
      <FleetRowActions session={session} />
    </li>
  );
}

const SLEEPING: ReadonlySet<SessionState> = new Set(['parked', 'dead']);

/**
 * The controls for what the parking policy does automatically (F13). They sit outside the row
 * button because a button inside a button is not a control the keyboard can reach.
 */
function FleetRowActions({ session }: { session: Session }): JSX.Element {
  const services = useShellServices();
  const { keepHot } = session.flags;
  const asleep = SLEEPING.has(session.state);

  return (
    <span className="fleet-actions" data-testid={`fleet-actions-${session.sid}`}>
      {asleep ? (
        <button
          type="button"
          className="fleet-action"
          data-testid={`fleet-resume-${session.sid}`}
          title="Resume this session"
          onClick={() => services.send('session.resume', { sid: session.sid })}
        >
          resume
        </button>
      ) : (
        <button
          type="button"
          className="fleet-action"
          data-testid={`fleet-park-${session.sid}`}
          title="Park this session and free its memory"
          onClick={() => services.send('session.park', { sid: session.sid })}
        >
          park
        </button>
      )}
      <button
        type="button"
        className="fleet-action fleet-keephot"
        data-testid={`fleet-keephot-${session.sid}`}
        aria-pressed={keepHot}
        title={keepHot ? 'Let the policy park this session' : 'Never park this session'}
        onClick={() => services.send('session.keepHot', { sid: session.sid, keepHot: !keepHot })}
      >
        {keepHot ? '📌' : '📍'}
      </button>
    </span>
  );
}

/** Fleet sidebar (Dockview `sidebar` group): one live row per session, C4 states and counters. */
export function FleetSidebar(): JSX.Element {
  const services = useShellServices();
  const sessions = services.useSessions();
  const sessionGroups = services.useGroups();
  const activeSid = useShellStore((s) => s.activeSid);
  const scopeGid = useShellStore((s) => s.scopeGid);
  const now = useNow();

  // A scope pointing at a group the daemon no longer sends is no scope at all.
  const scope = scopeGid === null ? undefined : sessionGroups.find((g) => g.gid === scopeGid);
  const scopedGid = scope?.gid;
  const visible = useMemo(
    () => (scopedGid === undefined ? sessions : sessions.filter((s) => s.gid === scopedGid)),
    [sessions, scopedGid],
  );

  // C6 2.2.0: the counters count the list under them. Grouping by cwd still answers "which repo?",
  // the scope answers "which work?" -- different questions, both kept.
  const groups = useMemo(() => groupByCwd(visible, fleetRank), [visible]);
  const counts = useMemo(() => fleetCounts(visible), [visible]);

  // The three steps the tab strip also takes (`useShellController.activate`). Missing the middle
  // one left `focusedSid` pointing at the previous session, and `PanelHost` prefers it over the
  // active tab -- so navigating by the fleet emptied the context dock and clicking the already
  // active tab could not undo it.
  const select = (sid: string): void => {
    if (useShellStore.getState().activeSid === sid) return;
    useShellStore.getState().activate(sid);
    useAugDeckStore.getState().setFocused(sid);
    services.send('session.focus', { sid });
  };

  return (
    <div className="fleet" data-testid="fleet">
      {scope === undefined ? null : (
        <p className="fleet-scope" data-testid="fleet-scope">
          <span className="fleet-scope-name">{scope.name}</span>
          <button
            type="button"
            className="fleet-scope-clear"
            aria-label="show the whole fleet"
            onClick={() => useShellStore.getState().setScope(null)}
          >
            show all
          </button>
        </p>
      )}
      <p className="fleet-counts" data-testid="fleet-counts">
        <span>{counts.working} working</span>
        <span>·</span>
        <span>{counts.needsYou} needs you</span>
        <span>·</span>
        <span>{counts.unread} unread</span>
        {counts.background === 0 ? null : (
          <>
            <span>·</span>
            <span>{counts.background} in background</span>
          </>
        )}
      </p>
      {groups.length === 0 ? (
        <p className="pane-empty">no sessions</p>
      ) : (
        <ul className="fleet-list" data-testid="fleet-list">
          {groups.map((group) => (
            <li key={group.cwd} className="fleet-group" data-testid={`fleet-group-${group.label}`}>
              <p className="fleet-group-head" title={group.cwd}>
                <span className="fleet-group-label">{group.label}</span>
                {group.sessions.length > 1 ? (
                  <span className="fleet-group-count">{group.sessions.length}</span>
                ) : null}
              </p>
              <ul className="fleet-group-list">
                {group.sessions.map((session) => (
                  <FleetRow
                    key={session.sid}
                    session={session}
                    active={session.sid === activeSid}
                    now={now}
                    onSelect={select}
                  />
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
