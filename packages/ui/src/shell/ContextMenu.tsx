import { useCallback, useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './icons';
import { openNewSession } from './useShellActions';
import { useShellStore, type MenuTarget } from './shellStore';
import type { ShellController } from './useShellController';

const EDGE = 4;

export interface MenuItem {
  id: string;
  label: string;
  run: () => void;
  /** One of a set, marked when it is the current one. */
  checked?: boolean;
}

const ITEMS = '[role="menuitem"], [role="menuitemradio"]';

/**
 * C6 menu semantics, and nothing invented on top: esc closes, arrows walk, enter picks,
 * a click outside closes and acting closes. Rendered in a portal because the strip scrolls and a
 * menu clipped by its container is a broken menu.
 */
export function ContextMenu({
  x,
  y,
  label,
  items,
  onClose,
  status,
  anchor,
}: {
  x: number;
  y: number;
  label: string;
  items: MenuItem[];
  onClose: () => void;
  /** A line under the items, said as an alert. */
  status?: string | null;
  /** The control that opened it: a press there is its own toggle, not a press outside. */
  anchor?: HTMLElement | null;
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });

  // Pinned to the pointer, then pulled back inside the window.
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (box === undefined) return;
    setPos({
      x: Math.max(EDGE, Math.min(x, window.innerWidth - box.width - EDGE)),
      y: Math.max(EDGE, Math.min(y, window.innerHeight - box.height - EDGE)),
    });
  }, [x, y]);

  // Focus lands on the first item and goes home when the menu goes: a menu only the mouse can
  // reach is a surface the keyboard operator does not have.
  useEffect(() => {
    const opener = document.activeElement;
    ref.current?.querySelector<HTMLElement>(ITEMS)?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  useEffect(() => {
    const outside = (event: MouseEvent): void => {
      const target = event.target instanceof Node ? event.target : null;
      if (target === null || (ref.current?.contains(target) !== true && anchor?.contains(target) !== true)) onClose();
    };
    document.addEventListener('mousedown', outside, true);
    return () => document.removeEventListener('mousedown', outside, true);
  }, [onClose, anchor]);

  const move = (delta: number): void => {
    const nodes = [...(ref.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
    if (nodes.length === 0) return;
    const at = nodes.indexOf(document.activeElement as HTMLElement);
    const next = (at + delta + nodes.length) % nodes.length;
    nodes[next]?.focus();
  };

  return createPortal(
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      aria-label={label}
      data-testid="context-menu"
      style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
        else if (e.key === 'ArrowDown') move(1);
        else if (e.key === 'ArrowUp') move(-1);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
          aria-checked={item.checked}
          tabIndex={-1}
          className="context-menu-item"
          onClick={() => {
            onClose();
            item.run();
          }}
        >
          {item.checked === undefined ? null : (
            <span className="context-menu-check">{item.checked ? <Icon name="check" /> : null}</span>
          )}
          {item.label}
        </button>
      ))}
      {status === undefined || status === null ? null : (
        <p className="context-menu-status" role="alert">
          {status}
        </p>
      )}
    </div>,
    document.body,
  );
}

/**
 * The items C6 lists, per target. Every one is a palette action too: the group ones and the
 * session moves in `useGroupActions`, the rest on the active session in `useShellActions`.
 */
function menuFor(
  controller: ShellController,
  target: MenuTarget,
): { key: string; label: string; items: MenuItem[] } | null {
  if (target.kind === 'session') {
    const session = controller.sessions.find((s) => s.sid === target.sid);
    if (session === undefined) return null;
    const { sid, name } = session;
    const own = controller.groups.find((g) => g.gid === session.gid);
    const others = controller.groups
      .filter((g) => g.gid !== own?.gid)
      .sort((a, b) => a.createdAt - b.createdAt);
    return {
      key: `session:${sid}:${target.surface}`,
      label: `session ${name}`,
      items: [
        {
          id: 'session.rename',
          label: `Rename ${name}`,
          run: () => controller.requestRename(sid, target.surface),
        },
        ...others.map((group) => ({
          id: `session.move.${group.gid}`,
          label: `Move ${name} to ${group.name}`,
          run: () => controller.setSessionGroup(sid, group.gid),
        })),
        ...(own === undefined
          ? []
          : [
              {
                id: 'session.ungroup',
                label: `Remove ${name} from ${own.name}`,
                run: () => controller.setSessionGroup(sid, null),
              },
            ]),
        { id: 'session.archive', label: `Archive ${name}`, run: () => controller.archive(sid) },
        { id: 'session.close', label: `Close ${name}`, run: () => controller.requestClose(sid) },
      ],
    };
  }
  if (target.kind === 'strip') {
    return {
      key: 'strip',
      label: 'tab strip',
      items: [
        {
          id: 'group.new',
          label: 'New group',
          run: () => useShellStore.getState().openDialog('newGroup'),
        },
      ],
    };
  }
  const group = controller.groups.find((g) => g.gid === target.gid);
  if (group === undefined) return null;
  return {
    key: `group:${group.gid}`,
    label: `group ${group.name}`,
    items: [
      {
        id: 'group.rename',
        label: `Rename group ${group.name}`,
        run: () => controller.requestGroupRename(group.gid),
      },
      {
        id: 'group.session',
        label: `New session in ${group.name}`,
        run: () => openNewSession(group.name),
      },
      {
        id: 'group.remove',
        label: `Remove group ${group.name}`,
        run: () => controller.requestRemoveGroup(group.gid),
      },
    ],
  };
}

export function StripContextMenu({ controller }: { controller: ShellController }): JSX.Element | null {
  const menu = useShellStore((s) => s.menu);
  const close = useCallback(() => useShellStore.getState().closeMenu(), []);
  if (menu === null) return null;
  const built = menuFor(controller, menu.target);
  if (built === null) return null;

  // Keyed by target: a menu opened over another one is a new menu, and it takes the focus.
  return (
    <ContextMenu
      key={built.key}
      x={menu.x}
      y={menu.y}
      label={built.label}
      items={built.items}
      onClose={close}
    />
  );
}
