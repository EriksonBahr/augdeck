import { useState, type JSX } from 'react';
import { lastActiveAt, type Group, type Session } from '@augdeck/shared';
import { ACTION_IDS } from '../keys/actions';
import { chordFor } from '../keys/bindings';
import { Icon } from './icons';
import { useShellKeys } from './keys-context';
import type { ShellController } from './useShellController';
import { activeAgo, formatAgo } from './lastActive';
import { RenameInput } from './RenameInput';
import { TabBadge } from './tab-badge';
import type { GroupStats } from './tabRows';
import { useShellStore } from './shellStore';

/** Own mime type: a tab dragged onto anything else must not paste its sid as text. */
const DRAG_MIME = 'text/x-augdeck-sid';

function draggedSid(transfer: DataTransfer): string | null {
  const sid = transfer.getData(DRAG_MIME);
  return sid.length > 0 ? sid : null;
}

/**
 * Tooltips are written when the pointer arrives, not at render: the strip only re-renders on a
 * daemon change, and a "3h" baked in at render time would keep saying 3h all afternoon.
 */
function stampTitle(text: () => string) {
  return (e: { currentTarget: HTMLElement }): void => {
    e.currentTarget.title = text();
  };
}

function sessionTitle(session: Session, now: number): string {
  return `${session.cwd} · ${session.state} · active ${activeAgo(session, now)}`;
}

function groupTitle(group: Group, members: readonly Session[], now: number): string {
  const base = `${group.name} · ${members.length} sessions`;
  if (members.length === 0) return base;
  const latest = Math.max(...members.map(lastActiveAt));
  return `${base} · active ${formatAgo(latest, now)}`;
}

/** The sid being renamed on the strip; a rename opened from the fleet is edited there. */
function useStripRenaming(): string | null {
  return useShellStore((s) => (s.renameSurface === 'strip' ? s.renamingSid : null));
}

/** A loose session's tab; a grouped session has none (C6 4.0.0). */
function Tab({
  session,
  index,
  active,
  controller,
}: {
  session: Session;
  index: number;
  active: boolean;
  controller: ShellController;
}): JSX.Element {
  const renaming = useStripRenaming() === session.sid;
  const hover = stampTitle(() => sessionTitle(session, Date.now()));

  return (
    <div
      className={`tab${active ? ' tab-active' : ''}`}
      data-testid={`tab-${session.sid}`}
      data-active={active}
      data-state={session.state}
      draggable={!renaming}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_MIME, session.sid);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        useShellStore.getState().openMenu({
          target: { kind: 'session', sid: session.sid, surface: 'strip' },
          x: e.clientX,
          y: e.clientY,
        });
      }}
    >
      <button
        type="button"
        role="tab"
        aria-selected={active}
        className="tab-main"
        onClick={() => controller.selectTab(session.sid)}
        onDoubleClick={() => controller.requestRename(session.sid, 'strip')}
        onMouseEnter={hover}
        onFocus={hover}
      >
        <TabBadge session={session} />
        {renaming ? null : <span className="tab-name">{session.name}</span>}
        <kbd className="tab-index">{index + 1}</kbd>
      </button>
      {renaming ? (
        <RenameInput
          name={session.name}
          onCommit={(name) => controller.commitRename(session.sid, name)}
          onCancel={() => useShellStore.getState().setRenaming(null)}
        />
      ) : null}
      <button
        type="button"
        className="tab-close"
        aria-label={`close ${session.name}`}
        onClick={() => controller.requestClose(session.sid)}
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}

/**
 * C6 4.0.0: `group › session` while one of its sessions is on the terminal, then the statistics
 * (total, needs_you gone at 0, a working dot, an unread dot; in that order and only these). The
 * whole tab selects, so the statistics stay outside the button and a rename lands in place.
 */
function GroupTab({
  group,
  members,
  stats,
  current,
  index,
  controller,
}: {
  group: Group;
  members: readonly Session[];
  stats: GroupStats;
  current: Session | undefined;
  index: number;
  controller: ShellController;
}): JSX.Element {
  const [over, setOver] = useState(false);
  const renamingGroup = useShellStore((s) => s.renamingGid) === group.gid;
  const stripRenaming = useStripRenaming();
  const renamingSession = current !== undefined && stripRenaming === current.sid;
  const active = current !== undefined;
  const hover = stampTitle(() => groupTitle(group, members, Date.now()));

  return (
    <div
      className={`tab tab-group${active ? ' tab-active' : ''}`}
      data-testid={`group-tab-${group.gid}`}
      data-active={active}
      data-drop-target={over}
      onClick={() => controller.selectGroup(group.gid)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.querySelector('button')?.focus();
        useShellStore.getState().openMenu({
          target: { kind: 'group', gid: group.gid },
          x: e.clientX,
          y: e.clientY,
        });
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const sid = draggedSid(e.dataTransfer);
        if (sid !== null) controller.setSessionGroup(sid, group.gid);
      }}
    >
      <button
        type="button"
        role="tab"
        aria-selected={active}
        className="tab-main"
        aria-label={`group ${group.name}`}
        onMouseEnter={hover}
        onFocus={hover}
      >
        {renamingGroup ? null : <span className="tab-name">{group.name}</span>}
        {current === undefined || renamingGroup ? null : (
          <>
            <span className="group-sep" aria-hidden="true">
              ›
            </span>
            {renamingSession ? null : <span className="group-session">{current.name}</span>}
          </>
        )}
      </button>
      {renamingGroup ? (
        <RenameInput
          name={group.name}
          onCommit={(name) => controller.commitGroupRename(group.gid, name)}
          onCancel={() => useShellStore.getState().setRenamingGroup(null)}
        />
      ) : null}
      {renamingSession ? (
        <RenameInput
          name={current.name}
          onCommit={(name) => controller.commitRename(current.sid, name)}
          onCancel={() => useShellStore.getState().setRenaming(null)}
        />
      ) : null}
      <span className="group-stats">
        <span className="group-total" aria-label={`${stats.total} sessions`}>
          {stats.total}
        </span>
        {stats.needsYou > 0 ? (
          <span className="group-needs" aria-label={`${stats.needsYou} need you`}>
            {stats.needsYou}
          </span>
        ) : null}
        {stats.working ? <span className="group-working" aria-label="working" /> : null}
        {stats.unread ? <span className="group-unread" aria-label="unread" /> : null}
        <kbd className="tab-index">{index + 1}</kbd>
      </span>
    </div>
  );
}

/** The top bar: tabs, new session, and the palette at the right end. On macOS' inset chrome it is the title bar. */
export function TabStrip({ controller }: { controller: ShellController }): JSX.Element {
  const { keys, run } = useShellKeys();
  const palette = chordFor(keys, ACTION_IDS.paletteOpen);

  return (
    <header className="titlebar" data-testid="titlebar">
      <div
        className="tabstrip"
        role="tablist"
        data-testid="tabstrip"
        // Loose area and the `+` alike (C6): the only place an empty group can be born.
        onContextMenu={(e) => {
          e.preventDefault();
          useShellStore.getState().openMenu({ target: { kind: 'strip' }, x: e.clientX, y: e.clientY });
        }}
      >
        {controller.rows.map((row, index) =>
          row.kind === 'group' ? (
            <GroupTab
              key={row.group.gid}
              group={row.group}
              members={row.members}
              stats={row.stats}
              current={row.current}
              index={index}
              controller={controller}
            />
          ) : (
            <Tab
              key={row.session.sid}
              session={row.session}
              index={index}
              active={row.session.sid === controller.activeSid}
              controller={controller}
            />
          ),
        )}
        <button
          type="button"
          className="titlebar-button tab-new"
          aria-label="new session"
          title="New session"
          onClick={() => run(ACTION_IDS.sessionNew)}
        >
          <Icon name="plus" />
        </button>
      </div>
      <button
        type="button"
        className="titlebar-button titlebar-palette"
        aria-label="command palette"
        title="Command palette"
        onClick={() => run(ACTION_IDS.paletteOpen)}
      >
        <Icon name="search" />
        {palette === undefined ? null : <kbd>{palette}</kbd>}
      </button>
    </header>
  );
}
