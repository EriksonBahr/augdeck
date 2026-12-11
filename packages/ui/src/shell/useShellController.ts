import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { Group, Session } from '@augdeck/shared';
import { useAugDeckStore } from '../state/store';
import { useGroupCollapse } from './groupCollapse';
import type { DockGroup } from './layout';
import { alternateSid, cycleMru, stepOrder } from './mru';
import { validateCwd } from './newSession';
import { useShellServices } from './services';
import { useShellStore } from './shellStore';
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
   * Selecting a tab: activates it and moves the fleet scope onto its group (C6 2.2.0). Every
   * operator-initiated selection goes through here whatever the gesture, so the fleet never shows
   * one group while the terminal shows another. Automatic focus (a session vanished, boot
   * fallback) uses `activate` and leaves the scope alone.
   */
  selectTab: (sid: string) => void;
  gotoIndex: (n: number) => void;
  toggleTabGroup: (gid: string) => void;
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
  requestRename: (sid?: string) => void;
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
  const expanded = useGroupCollapse((s) => s.expanded);
  const order = useMemo(() => sessions.map((s) => s.sid), [sessions]);
  const rows = useMemo(
    () => buildTabRows(sessions, groups, expanded, activeSid),
    [sessions, groups, expanded, activeSid],
  );

  const cycling = useRef(false);
  const cycleBase = useRef<string[] | null>(null);

  const activate = useCallback(
    (sid: string) => {
      if (!cycling.current) cycleBase.current = null;
      const store = useShellStore.getState();
      if (store.activeSid === sid) return;
      store.activate(sid);
      // Server state mirrors what we told the daemon; panels and fleet filter on it.
      useAugDeckStore.getState().setFocused(sid);
      services.send('session.focus', { sid });
    },
    [services],
  );

  const selectTab = useCallback(
    (sid: string) => {
      useShellStore.getState().setScope(sessions.find((s) => s.sid === sid)?.gid ?? null);
      activate(sid);
    },
    [sessions, activate],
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

  // C6 2.2.0: a group that was removed or ran out of sessions gives the fleet back to the world,
  // instead of leaving a filtered list with nothing in it and no reason on screen.
  const scopeGid = useShellStore((s) => s.scopeGid);
  useEffect(() => {
    if (scopeGid === null) return;
    const alive =
      groups.some((group) => group.gid === scopeGid) &&
      sessions.some((session) => session.gid === scopeGid);
    if (!alive) useShellStore.getState().setScope(null);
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

  const toggleTabGroup = (gid: string): void => {
    useGroupCollapse.getState().toggle(gid);
    useShellStore.getState().setScope(gid);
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
    // A group tab owns a number too, and opening it is the only thing a group tab does (C6).
    gotoIndex: (n) => {
      const row = rows[n - 1];
      if (row === undefined) return;
      if (row.kind === 'group') toggleTabGroup(row.group.gid);
      else selectTab(row.session.sid);
    },
    toggleTabGroup,
    setSessionGroup: (sid, gid) => services.send('session.group', { sid, gid }),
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
    step: (delta) => goto(stepOrder(order, useShellStore.getState().activeSid, delta)),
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
    requestRename: (sid) => {
      const target = sid ?? useShellStore.getState().activeSid;
      if (target !== null) useShellStore.getState().setRenaming(target);
    },
    commitRename: (sid, name) => {
      const trimmed = name.trim();
      useShellStore.getState().setRenaming(null);
      const current = sessions.find((s) => s.sid === sid);
      if (trimmed.length === 0 || trimmed === current?.name) return;
      services.send('session.rename', { sid, name: trimmed });
    },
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
