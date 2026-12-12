import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { Group, Session } from '@augdeck/shared';
import { fleetOrder, fleetScope } from '../fleet/groups';
import { commitSessionRename, focusSession, selectSession } from './focus';
import type { DockGroup } from './layout';
import { alternateSid, cycleMru, lastUsedOf, stepOrder } from './mru';
import { validateCwd } from './newSession';
import { useShellServices } from './services';
import { useShellStore, type RenameSurface } from './shellStore';
import { buildTabRows, type TabRow } from './tabRows';

/** What the modal's group combobox resolved to; empty means the session stays loose. */
export interface GroupChoice {
  gid?: string;
  groupName?: string;
}

export interface ShellController {
  sessions: Session[];
  groups: Group[];
  /** Archived sessions (F33), most recent activity first; `null` until the daemon answers. */
  history: Session[] | null;
  /** Asks the daemon for the history once per connection; upserts keep it current after that. */
  requestHistory: () => void;
  /** Into the history (F33); the active tab when no sid is given. */
  archive: (sid?: string) => void;
  /** Out of the history; the tab is focused when the daemon's upsert brings it back. */
  restore: (sid: string) => void;
  /** The strip as rendered (C6): `1..9` indexes this, not the session array. */
  rows: TabRow[];
  activeSid: string | null;
  activeSession: Session | undefined;
  activate: (sid: string) => void;
  /**
   * Selecting a session: activates it and moves the fleet scope onto its group (C6). Every
   * operator-initiated selection goes through here whatever the gesture, so the fleet never shows
   * one group while the terminal shows another. Automatic focus (a session vanished, boot
   * fallback) uses `activate` and leaves the scope alone.
   */
  selectTab: (sid: string) => void;
  /**
   * C6 4.0.0: activates the group's last used session (its first when none was used), scopes the
   * fleet to the group and expands a collapsed fleet outside zen. An empty group only scopes.
   */
  selectGroup: (gid: string) => void;
  gotoIndex: (n: number) => void;
  /** Moving the active session takes the fleet scope along once the daemon confirms the move. */
  setSessionGroup: (sid: string, gid: string | null) => void;
  requestGroupRename: (gid: string) => void;
  commitGroupRename: (gid: string, name: string) => void;
  createGroup: (name: string) => void;
  requestRemoveGroup: (gid: string) => void;
  removeGroupConfirmed: (gid: string) => void;
  groupMembers: (gid: string) => Session[];
  step: (delta: number) => void;
  alternate: () => void;
  cycle: (delta: number) => void;
  requestClose: (sid?: string) => void;
  closeConfirmed: (sid: string) => void;
  /** In place on `surface`; by default the strip while the session is named there, else its fleet row. */
  requestRename: (sid?: string, surface?: RenameSurface) => void;
  commitRename: (sid: string, name: string) => void;
  /** `resume` is an existing Claude Code session id; the tab continues that conversation. */
  createSession: (cwd: string, name: string, resume?: string, group?: GroupChoice) => void;
  /** Close and respawn: fresh claude process (fresh plugin/tools), same conversation via resume. */
  recreate: (sid?: string) => void;
  toggleGroup: (group: DockGroup) => void;
  toggleZen: () => void;
  focusTaskbar: () => void;
}

export function useShellController(): ShellController {
  const services = useShellServices();
  const sessions = services.useSessions();
  const groups = services.useGroups();
  const history = services.useHistory();
  const lastError = services.useLastError();
  const activeSid = useShellStore((s) => s.activeSid);
  const order = useMemo(() => sessions.map((s) => s.sid), [sessions]);
  const rows = useMemo(() => buildTabRows(sessions, groups, activeSid), [sessions, groups, activeSid]);

  const cycling = useRef(false);
  const cycleBase = useRef<string[] | null>(null);

  const activate = useCallback(
    (sid: string) => {
      if (!cycling.current) cycleBase.current = null;
      focusSession(services.send, sid);
    },
    [services],
  );

  const selectTab = useCallback(
    (sid: string) => {
      const session = sessions.find((s) => s.sid === sid);
      if (session === undefined) return;
      if (!cycling.current) cycleBase.current = null;
      selectSession(services.send, session);
    },
    [sessions, services],
  );

  const knownOrder = useRef<string[]>([]);
  const awaitingCreate = useRef(false);
  const awaitingRestore = useRef<string | null>(null);

  // `session.create` has no reqId (C1), so an `error` while a create waits is its answer.
  useEffect(() => {
    if (lastError === null || !awaitingCreate.current) return;
    awaitingCreate.current = false;
    useShellStore.getState().setCreateError(lastError.msg);
  }, [lastError]);

  const movingActive = useRef<{ sid: string; gid: string | null } | null>(null);
  const scopeHeld = useRef<{ gid: string; held: boolean } | null>(null);

  // C6: a group that was removed or lost its last session gives the fleet back to the world,
  // instead of leaving a filtered list with nothing in it and no reason on screen. A group
  // selected while empty keeps the scope until it has held a session and lost it.
  const scopeGid = useShellStore((s) => s.scopeGid);
  useEffect(() => {
    const store = useShellStore.getState();
    const moved = movingActive.current;
    if (moved !== null) {
      const session = sessions.find((s) => s.sid === moved.sid);
      if (session === undefined) movingActive.current = null;
      else if ((session.gid ?? null) === moved.gid) {
        movingActive.current = null;
        if (store.activeSid === moved.sid && store.scopeGid !== moved.gid) {
          store.setScope(moved.gid);
          return;
        }
      }
    }

    if (scopeGid === null) {
      scopeHeld.current = null;
      return;
    }
    const held = sessions.some((session) => session.gid === scopeGid);
    const previous = scopeHeld.current;
    const emptied = previous !== null && previous.gid === scopeGid && previous.held && !held;
    if (emptied || !groups.some((group) => group.gid === scopeGid)) {
      scopeHeld.current = null;
      store.setScope(null);
      return;
    }
    scopeHeld.current = { gid: scopeGid, held };
  }, [scopeGid, groups, sessions]);

  // Sessions that vanish must not keep the focus or the MRU slot.
  useEffect(() => {
    const store = useShellStore.getState();
    for (const sid of store.mru) {
      if (!order.includes(sid)) store.forget(sid);
    }

    const fresh = order.find((sid) => !knownOrder.current.includes(sid));
    knownOrder.current = [...order];
    const restored = awaitingRestore.current;
    if (restored !== null && order.includes(restored)) {
      awaitingRestore.current = null;
      selectTab(restored);
      return;
    }
    if (awaitingCreate.current && fresh !== undefined) {
      awaitingCreate.current = false;
      if (store.dialog === 'newSession') store.closeDialog();
      selectTab(fresh);
      return;
    }

    const current = useShellStore.getState().activeSid;
    if (current !== null && order.includes(current)) return;
    const fallback = useShellStore.getState().mru.find((sid) => order.includes(sid)) ?? order[0];
    if (fallback !== undefined) activate(fallback);
  }, [order, activate, selectTab]);

  const goto = useCallback(
    (sid: string | undefined) => {
      if (sid !== undefined) selectTab(sid);
    },
    [selectTab],
  );

  const requestClose = useCallback(
    (sid?: string) => {
      const target = sid ?? useShellStore.getState().activeSid;
      if (target === null || target === undefined) return;
      const session = sessions.find((s) => s.sid === target);
      if (session === undefined) return;
      if (session.state === 'dead') {
        services.send('session.close', { sid: target });
        return;
      }
      useShellStore.getState().setConfirmClose(target);
    },
    [sessions, services],
  );

  const createSession = useCallback(
    (cwd: string, name: string, resume = '', group: GroupChoice = {}) => {
      const store = useShellStore.getState();
      const trimmedName = name.trim();
      const trimmedResume = resume.trim();
      // A conversation carries its own directory, so cwd is only required without one.
      const wantsCwd = cwd.trim().length > 0 || trimmedResume.length === 0;
      const check = wantsCwd ? validateCwd(cwd) : null;
      if (check !== null && !check.ok) {
        store.setCreateError(check.error);
        return;
      }
      store.setCreateError(null);
      store.setCreating(true);
      awaitingCreate.current = true;
      services.send('session.create', {
        ...(check?.ok === true ? { cwd: check.cwd } : {}),
        ...(trimmedName.length > 0 ? { name: trimmedName } : {}),
        ...(trimmedResume.length > 0 ? { resume: trimmedResume } : {}),
        // `gid` wins over `groupName` on the daemon too (C1); sending both would be noise.
        ...(group.gid !== undefined
          ? { gid: group.gid }
          : group.groupName !== undefined && group.groupName.trim().length > 0
            ? { groupName: group.groupName.trim() }
            : {}),
      });
    },
    [services],
  );

  const groupMembers = (gid: string): Session[] => sessions.filter((s) => s.gid === gid);

  const selectGroup = (gid: string): void => {
    if (!groups.some((group) => group.gid === gid)) return;
    const store = useShellStore.getState();
    const target = lastUsedOf(
      store.mru,
      groupMembers(gid).map((s) => s.sid),
    );
    store.setScope(gid);
    store.revealFleet();
    if (target !== undefined) activate(target);
  };

  /**
   * C6 4.0.0: a loose active session steps across the loose tabs; a grouped one across its group,
   * in the order the fleet lists it, wrapping inside the group.
   */
  const stepOrderFor = (sid: string | null): string[] => {
    const gid = sessions.find((s) => s.sid === sid)?.gid;
    if (gid === undefined || !groups.some((group) => group.gid === gid)) {
      return rows.flatMap((row) => (row.kind === 'session' ? [row.session.sid] : []));
    }
    const { scope, visible } = fleetScope(sessions, groups, useShellStore.getState().scopeGid);
    const listed = scope === undefined || scope.gid === gid ? visible : groupMembers(gid);
    return fleetOrder(listed)
      .filter((s) => s.gid === gid)
      .map((s) => s.sid);
  };

  const controller: ShellController = {
    sessions,
    groups,
    history,
    requestHistory: () => {
      if (history === null) services.send('session.history', {});
    },
    archive: (sid) => {
      const target = sid ?? useShellStore.getState().activeSid;
      if (target === null || !sessions.some((s) => s.sid === target)) return;
      services.send('session.archive', { sid: target });
    },
    restore: (sid) => {
      if (sessions.some((s) => s.sid === sid)) {
        selectTab(sid);
        return;
      }
      awaitingRestore.current = sid;
      services.send('session.restore', { sid });
    },
    rows,
    activeSid,
    activeSession: sessions.find((s) => s.sid === activeSid),
    activate,
    selectTab,
    selectGroup,
    gotoIndex: (n) => {
      const row = rows[n - 1];
      if (row === undefined) return;
      if (row.kind === 'group') selectGroup(row.group.gid);
      else selectTab(row.session.sid);
    },
    setSessionGroup: (sid, gid) => {
      movingActive.current = useShellStore.getState().activeSid === sid ? { sid, gid } : null;
      services.send('session.group', { sid, gid });
    },
    groupMembers,
    requestGroupRename: (gid) => useShellStore.getState().setRenamingGroup(gid),
    commitGroupRename: (gid, name) => {
      const trimmed = name.trim();
      useShellStore.getState().setRenamingGroup(null);
      const current = groups.find((group) => group.gid === gid);
      if (trimmed.length === 0 || trimmed === current?.name) return;
      services.send('group.rename', { gid, name: trimmed });
    },
    createGroup: (name) => {
      const trimmed = name.trim();
      if (trimmed.length === 0) return;
      useShellStore.getState().closeDialog();
      services.send('group.create', { name: trimmed });
    },
    // An empty folder is thrown away without ceremony; one with members costs the operator the
    // manual work of regrouping, so it asks first (C6 2.2.0).
    requestRemoveGroup: (gid) => {
      if (groupMembers(gid).length === 0) services.send('group.remove', { gid });
      else useShellStore.getState().setConfirmRemoveGroup(gid);
    },
    removeGroupConfirmed: (gid) => {
      useShellStore.getState().setConfirmRemoveGroup(null);
      services.send('group.remove', { gid });
    },
    step: (delta) => {
      const current = useShellStore.getState().activeSid;
      goto(stepOrder(stepOrderFor(current), current, delta));
    },
    alternate: () => goto(alternateSid(useShellStore.getState().mru, order)),
    // A burst of ctrl+tab walks the stack as it was when the burst started.
    cycle: (delta) => {
      const store = useShellStore.getState();
      const base = cycleBase.current ?? store.mru.filter((sid) => order.includes(sid));
      cycling.current = true;
      goto(cycleMru(base, store.activeSid, delta));
      cycling.current = false;
      cycleBase.current = base;
    },
    requestClose,
    closeConfirmed: (sid) => {
      useShellStore.getState().setConfirmClose(null);
      services.send('session.close', { sid });
    },
    requestRename: (sid, surface) => {
      const store = useShellStore.getState();
      const session = sessions.find((s) => s.sid === (sid ?? store.activeSid));
      if (session === undefined) return;
      // A grouped session is named on the strip only while its group tab shows it.
      const onStrip =
        session.gid === undefined ||
        !groups.some((group) => group.gid === session.gid) ||
        session.sid === store.activeSid;
      store.setRenaming(session.sid, surface ?? (onStrip ? 'strip' : 'fleet'));
    },
    commitRename: (sid, name) =>
      commitSessionRename(
        services.send,
        sessions.find((s) => s.sid === sid),
        sid,
        name,
      ),
    createSession,
    recreate: (sid) => {
      const target = sid ?? useShellStore.getState().activeSid;
      const session = sessions.find((s) => s.sid === target);
      if (session === undefined) return;
      services.send('session.close', { sid: session.sid });
      // Same folder too: recreating a tab must not quietly pull it out of its group.
      createSession(
        session.cwd,
        session.name,
        session.claudeSessionId ?? '',
        session.gid === undefined ? {} : { gid: session.gid },
      );
    },
    toggleGroup: (group) => useShellStore.getState().toggleGroup(group),
    toggleZen: () => useShellStore.getState().toggleZen(),
    focusTaskbar: () => {
      const taskbar = document.querySelector<HTMLElement>('[data-augdeck-taskbar]');
      taskbar?.focus();
    },
  };

  return controller;
}
