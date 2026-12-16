import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { LiveSession } from '@augdeck/shared';
import { byFolder, folderName, groupNames } from './importGroups';
import { formatAgo, useMinuteNow } from './lastActive';
import { useShellServices } from './services';
import { useShellStore } from './shellStore';

let nextReqId = 0;

/** Asked for while the empty window shows, and again when its window regains the focus: it ages. */
export function useLiveSessions(): LiveSession[] | null {
  const services = useShellServices();
  const open = services.useConnection() === 'open';
  useEffect(() => {
    if (!open) return;
    const ask = (): void => {
      nextReqId += 1;
      services.send('session.live', { reqId: `live-${nextReqId}` });
    };
    ask();
    window.addEventListener('focus', ask);
    return () => window.removeEventListener('focus', ask);
  }, [services, open]);
  return services.useLiveSessions();
}

const STATE: Partial<Record<LiveSession['status'], string>> = { busy: 'working', waiting: 'needs you' };

/** One box for several sessions: mixed while only some are checked. */
function CheckAll({
  className,
  label,
  hint,
  title,
  sessions,
  isPicked,
  onPick,
}: {
  className: string;
  label: string;
  hint: string;
  title?: string;
  sessions: LiveSession[];
  isPicked: (item: LiveSession) => boolean;
  onPick: (items: LiveSession[], on: boolean) => void;
}): JSX.Element {
  const count = sessions.filter(isPicked).length;
  const all = count === sessions.length;
  return (
    <label className={`live-row ${className}`} title={title}>
      <input
        type="checkbox"
        checked={all}
        ref={(box) => {
          if (box !== null) box.indeterminate = count > 0 && !all;
        }}
        onChange={() => onPick(sessions, !all)}
      />
      <span className="live-name">{label}</span>
      <span className="live-state">{hint}</span>
    </label>
  );
}

/** F47: the left half of the empty window. Importing continues a conversation here, by `resume`. */
export function ImportSessions({ live }: { live: LiveSession[] }): JSX.Element {
  const services = useShellServices();
  const error = services.useLastError();
  const now = useMinuteNow();
  const [picked, setPicked] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [importing, setImporting] = useState(false);
  // Half a turn is not in the transcript yet, so a working session is the operator's call.
  const isPicked = (item: LiveSession): boolean => picked.get(item.id) ?? item.status !== 'busy';
  const pick = (items: LiveSession[], on: boolean): void =>
    setPicked(new Map([...picked, ...items.map((item) => [item.id, on] as const)]));
  const folders = byFolder(live);
  // In the order they are listed: the first one created takes the focus.
  const chosen = folders.flatMap((folder) => folder.sessions).filter(isPicked);
  const groups = groupNames(chosen);

  // `session.create` has no reqId (C1): an `error` while an import waits is its answer.
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (error === null || !importing) return;
    setImporting(false);
    setFailed(error.msg);
  }, [error]);

  const importChosen = (): void => {
    setImporting(true);
    setFailed(null);
    if (groups.size > 0) useShellStore.getState().revealFleet();
    for (const { id, cwd, name } of chosen) {
      const groupName = groups.get(cwd);
      services.send('session.create', {
        resume: id,
        cwd,
        asleep: true,
        ...(name === undefined ? {} : { name }),
        ...(groupName === undefined ? {} : { groupName }),
      });
    }
  };

  return (
    <section className="empty-window-half" aria-label="import open sessions" data-testid="import-sessions">
      <h1 className="empty-window-title">
        {live.length === 1 ? '1 session open elsewhere' : `${live.length} sessions open elsewhere`}
      </h1>
      <p className="empty-window-lede">
        Claude Code is already running in other terminals. Continue those conversations here.
      </p>
      <div className="live-list">
        {live.length === 1 ? null : (
          <CheckAll
            className="live-all"
            label="All sessions"
            hint={`${chosen.length} of ${live.length}`}
            sessions={live}
            isPicked={isPicked}
            onPick={pick}
          />
        )}
        {folders.map(({ cwd, sessions }) => {
          const several = sessions.length > 1;
          const rows = sessions.map((item) => (
            <li key={item.id}>
              <label className="live-row" title={cwd}>
                <input
                  type="checkbox"
                  checked={isPicked(item)}
                  onChange={(e) => pick([item], e.target.checked)}
                />
                <span>
                  <span className="live-name">{item.name ?? folderName(cwd)}</span>
                  {several ? null : (
                    <span className="live-cwd">
                      <bdi>{cwd}</bdi>
                    </span>
                  )}
                </span>
                <span className="live-state" data-status={item.status}>
                  {STATE[item.status] ?? formatAgo(item.startedAt, now)}
                </span>
              </label>
            </li>
          ));
          if (!several) return <ul key={cwd}>{rows}</ul>;
          return (
            <section key={cwd} className="live-folder" aria-label={cwd}>
              <CheckAll
                className="live-folder-head"
                label={groups.get(cwd) ?? folderName(cwd)}
                hint={groups.has(cwd) ? 'group' : ''}
                title={cwd}
                sessions={sessions}
                isPicked={isPicked}
                onPick={pick}
              />
              <ul>{rows}</ul>
            </section>
          );
        })}
      </div>
      <button
        type="button"
        className="empty-window-new"
        disabled={chosen.length === 0 || importing}
        onClick={importChosen}
      >
        {importing
          ? 'Importing…'
          : chosen.length === 1
            ? 'Import 1 session'
            : `Import ${chosen.length} sessions`}
      </button>
      {failed === null ? null : (
        <p className="live-error" role="alert">
          {failed}
        </p>
      )}
      <p className="live-note">
        {chosen.length > 1 ? 'The first starts now, the others when you open them. ' : ''}
        The other terminals keep running: close each one before you continue its conversation here.
      </p>
    </section>
  );
}
