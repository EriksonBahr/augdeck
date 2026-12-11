import { useEffect, useRef, type JSX } from 'react';
import { Command } from 'cmdk';
import { activeAgo, formatAgo, useMinuteNow } from './lastActive';
import { useShellStore } from './shellStore';
import type { ShellController } from './useShellController';

/**
 * F33: the archived sessions of this daemon, searchable, most recent activity first. Picking one
 * restores it as a sleeping tab and focuses it; the resume stays lazy, as for any parked tab.
 */
export function HistoryDialog({ controller }: { controller: ShellController }): JSX.Element {
  const close = useShellStore((s) => s.closeDialog);
  const inputRef = useRef<HTMLInputElement>(null);
  const now = useMinuteNow();
  const latest = useRef(controller);
  latest.current = controller;

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => latest.current.requestHistory(), []);

  const { history, groups } = controller;
  const groupName = (gid: string | undefined): string | undefined =>
    gid === undefined ? undefined : groups.find((group) => group.gid === gid)?.name;

  return (
    <div className="overlay" data-testid="history" onMouseDown={close}>
      <Command
        label="session history"
        className="palette history"
        loop
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close();
        }}
      >
        <h2 className="history-title">history</h2>
        <Command.Input ref={inputRef} placeholder="search archived sessions…" />
        <Command.List>
          {history === null ? (
            <Command.Loading>loading…</Command.Loading>
          ) : (
            <Command.Empty>{history.length === 0 ? 'nothing archived' : 'no match'}</Command.Empty>
          )}
          {(history ?? []).map((session) => {
            const group = groupName(session.gid);
            return (
              <Command.Item
                key={session.sid}
                value={`archived:${session.sid}:${session.name}`}
                keywords={[session.name, session.cwd, session.sid, ...(group === undefined ? [] : [group])]}
                data-testid={`history-row-${session.sid}`}
                onSelect={() => {
                  close();
                  controller.restore(session.sid);
                }}
              >
                <span className="history-main">
                  <span className="palette-name">{session.name}</span>
                  <span className="palette-meta">
                    {group === undefined ? session.cwd : `${group} · ${session.cwd}`}
                  </span>
                </span>
                <span className="history-dates">
                  <span className="palette-age" data-testid={`history-active-${session.sid}`}>
                    {`active ${activeAgo(session, now)}`}
                  </span>
                  <span className="palette-meta" data-testid={`history-archived-${session.sid}`}>
                    {`archived ${formatAgo(session.archivedAt ?? now, now)}`}
                  </span>
                </span>
                <span className="history-restore" aria-hidden="true">
                  restore ↵
                </span>
              </Command.Item>
            );
          })}
        </Command.List>
      </Command>
    </div>
  );
}
