import { useEffect, useMemo, useState, type JSX } from 'react';
import type { Session, SessionState } from '@augdeck/shared';
import { commitSessionRename, selectSession } from '../shell/focus';
import { useShellServices } from '../shell/services';
import { activeAgo } from '../shell/lastActive';
import { RenameInput } from '../shell/RenameInput';
import { useShellStore } from '../shell/shellStore';
import { TabBadge } from '../shell/tab-badge';
import { fleetRank, fleetScope, groupByCwd } from './groups';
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

export { fleetRank };

export function fleetCounts(sessions: readonly Session[]): FleetCounts {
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
  onSelect: (session: Session) => void;
}): JSX.Element {
  const services = useShellServices();
  const renaming = useShellStore(
    (s) => s.renameSurface === 'fleet' && s.renamingSid === session.sid,
  );
  const { activity } = session;
  const tool = activity?.lastTool;
  const preview =
    session.state === 'needs_you' || session.flags.unread ? activity?.lastMsgPreview : undefined;

  const head = (
    <span className="fleet-head">
      <TabBadge session={session} />
      {renaming ? (
        <RenameInput
          name={session.name}
          onCommit={(name) => commitSessionRename(services.send, session, session.sid, name)}
          onCancel={() => useShellStore.getState().setRenaming(null)}
        />
      ) : (
        <span className="fleet-name">{session.name}</span>
      )}
      <span className="fleet-state">{STATE_LABEL[session.state]}</span>
      <span className="fleet-ago" data-testid={`fleet-ago-${session.sid}`}>
        {activeAgo(session, now)}
      </span>
    </span>
  );

  // An input cannot live inside a button: while renaming, the row is not a control.
  if (renaming) {
    return (
      <li className="fleet-item">
        <div
          className="fleet-row"
          data-testid={`fleet-row-${session.sid}`}
          data-state={session.state}
          data-active={active}
          data-renaming="true"
        >
          {head}
        </div>
      </li>
    );
  }

  return (
    <li className="fleet-item">
      <button
        type="button"
        className="fleet-row"
        data-testid={`fleet-row-${session.sid}`}
        data-state={session.state}
        data-active={active}
        aria-current={active}
        title={`${session.cwd} · ${STATE_LABEL[session.state]} · active ${activeAgo(session, now)}`}
        onClick={() => onSelect(session)}
        // C6 4.0.0: the fleet row is the only surface a grouped session has, so it carries the
        // session menu the tab used to.
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget.focus();
          useShellStore.getState().openMenu({
            target: { kind: 'session', sid: session.sid, surface: 'fleet' },
            x: e.clientX,
            y: e.clientY,
          });
        }}
      >
        {head}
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
 * button because a button inside a button is not a control the keyboard can reach; laid over the
 * row's right end, they take no height (F44).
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

  const { scope, visible } = useMemo(
    () => fleetScope(sessions, sessionGroups, scopeGid),
    [sessions, sessionGroups, scopeGid],
  );

  // C6: the counters count the list under them. Grouping by cwd still answers "which repo?",
  // the scope answers "which work?" -- different questions, both kept.
  const groups = useMemo(() => groupByCwd(visible, fleetRank), [visible]);
  const counts = useMemo(() => fleetCounts(visible), [visible]);

  // The same selection a tab makes (C6): focus and scope move together.
  const select = (session: Session): void => selectSession(services.send, session);

  return (
    <div className="fleet" data-testid="fleet">
      <div className="fleet-header">
        <span className="fleet-title">Fleet</span>
        <p className="fleet-counts" data-testid="fleet-counts">
          <span>{counts.working} working</span>
          <span className="fleet-sep">·</span>
          <span className={counts.needsYou > 0 ? 'fleet-count-attention' : undefined}>
            {counts.needsYou} needs you
          </span>
          <span className="fleet-sep">·</span>
          <span>{counts.unread} unread</span>
          {counts.background === 0 ? null : (
            <>
              <span className="fleet-sep">·</span>
              <span>{counts.background} in background</span>
            </>
          )}
        </p>
      </div>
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
