import { useEffect, useRef, useState, type JSX } from 'react';
import { lastActiveAt, type Group, type Session } from '@augdeck/shared';
import type { ShellController } from './useShellController';
import { activeAgo, formatAgo } from './lastActive';
import { TabBadge } from './tab-badge';
import type { GroupStats } from './tabRows';
import { openNewSession } from './useShellActions';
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

function RenameInput({
  name,
  onCommit,
  onCancel,
}: {
  name: string;
  onCommit: (name: string) => void;
  onCancel: () => void;
}): JSX.Element {
  const [value, setValue] = useState(name);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.select(), []);

  return (
    <input
      ref={ref}
      className="tab-rename"
      aria-label={`rename ${name}`}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={onCancel}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onCommit(value);
        else if (e.key === 'Escape') onCancel();
        else return;
        e.stopPropagation();
      }}
    />
  );
}

function Tab({
  session,
  index,
  active,
  inGroup,
  controller,
}: {
  session: Session;
  index: number;
  active: boolean;
  inGroup: boolean;
  controller: ShellController;
}): JSX.Element {
  const renaming = useShellStore((s) => s.renamingSid) === session.sid;
  const hover = stampTitle(() => sessionTitle(session, Date.now()));

  return (
    <div
      className={`tab${active ? ' tab-active' : ''}`}
      data-testid={`tab-${session.sid}`}
      data-active={active}
      data-state={session.state}
      data-in-group={inGroup}
      draggable={!renaming}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_MIME, session.sid);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        useShellStore.getState().openMenu({
          target: { kind: 'session', sid: session.sid },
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
        onDoubleClick={() => controller.requestRename(session.sid)}
        onMouseEnter={hover}
        onFocus={hover}
      >
        <span className="tab-index">{index + 1}</span>
        <TabBadge session={session} />
        {renaming ? null : <span className="tab-name">{session.name}</span>}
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
        ×
      </button>
    </div>
  );
}

/** C6: total, needs_you (gone at 0), a working dot and an unread dot. In that order, and only these. */
function GroupTab({
  group,
  stats,
  expanded,
  index,
  controller,
}: {
  group: Group;
  stats: GroupStats;
  expanded: boolean;
  index: number;
  controller: ShellController;
}): JSX.Element {
  const [over, setOver] = useState(false);
  const renaming = useShellStore((s) => s.renamingGid) === group.gid;
  const hover = stampTitle(() => groupTitle(group, controller.groupMembers(group.gid), Date.now()));

  return (
    <div
      className="tab tab-group"
      data-testid={`group-tab-${group.gid}`}
      data-expanded={expanded}
      data-drop-target={over}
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
        className="tab-main"
        aria-expanded={expanded}
        aria-label={`group ${group.name}`}
        onClick={() => controller.toggleTabGroup(group.gid)}
        onMouseEnter={hover}
        onFocus={hover}
      >
        <span className="tab-index">{index + 1}</span>
        <span className="group-caret" aria-hidden="true">
          {expanded ? '▾' : '▸'}
        </span>
        {renaming ? null : <span className="tab-name">{group.name}</span>}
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
      </button>
      {renaming ? (
        <RenameInput
          name={group.name}
          onCommit={(name) => controller.commitGroupRename(group.gid, name)}
          onCancel={() => useShellStore.getState().setRenamingGroup(null)}
        />
      ) : null}
    </div>
  );
}

export function TabStrip({ controller }: { controller: ShellController }): JSX.Element {
  return (
    <div
      className="tabstrip"
      role="tablist"
      data-testid="tabstrip"
      // Loose area and the `+` alike (C6): the only place an empty group can be born.
      onContextMenu={(e) => {
        e.preventDefault();
        useShellStore.getState().openMenu({ target: { kind: 'strip' }, x: e.clientX, y: e.clientY });
      }}
      onDragOver={(e) => e.preventDefault()}
      // Loose area: dropping here is the way back out of a folder (C6).
      onDrop={(e) => {
        e.preventDefault();
        const sid = draggedSid(e.dataTransfer);
        if (sid === null) return;
        const session = controller.sessions.find((s) => s.sid === sid);
        if (session?.gid !== undefined) controller.setSessionGroup(sid, null);
      }}
    >
      {controller.rows.map((row, index) =>
        row.kind === 'group' ? (
          <GroupTab
            key={row.group.gid}
            group={row.group}
            stats={row.stats}
            expanded={row.expanded}
            index={index}
            controller={controller}
          />
        ) : (
          <Tab
            key={row.session.sid}
            session={row.session}
            index={index}
            inGroup={row.inGroup}
            active={row.session.sid === controller.activeSid}
            controller={controller}
          />
        ),
      )}
      <button
        type="button"
        className="tab-new"
        aria-label="new session"
        onClick={() => openNewSession()}
      >
        +
      </button>
    </div>
  );
}
