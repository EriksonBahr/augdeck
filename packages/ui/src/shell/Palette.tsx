import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { Command } from 'cmdk';
import type { Session } from '@augdeck/shared';
import type { ActionRegistry } from '../keys/actions';
import { chordFor, type Keybindings } from '../keys/bindings';
import { useActions } from '../keys/useLeader';
import { activeAgo, byLastActive, useMinuteNow } from './lastActive';
import { useShellStore } from './shellStore';
import type { ShellController } from './useShellController';

function sessionMeta(session: Session): string {
  return session.state === 'parked' || session.state === 'dead'
    ? `${session.cwd} · ${session.state} — selecting wakes it`
    : session.cwd;
}

/** The name keeps its width; the folder gives way, cut from the left so its tail stays. */
function Folder({ text }: { text: string }): JSX.Element {
  return (
    <span className="palette-meta palette-path">
      <bdi>{text}</bdi>
    </span>
  );
}

export function Palette({
  registry,
  keys,
  controller,
}: {
  registry: ActionRegistry;
  keys: Keybindings;
  controller: ShellController;
}): JSX.Element {
  const actions = useActions(registry);
  const inputRef = useRef<HTMLInputElement>(null);
  const close = useShellStore((s) => s.closeDialog);
  const [search, setSearch] = useState('');
  const now = useMinuteNow();
  const latest = useRef(controller);
  latest.current = controller;

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => latest.current.requestHistory(), []);

  // The fuzzy score decides once there is a query; until then, what was worked in last comes first.
  const sessions = useMemo(() => [...controller.sessions].sort(byLastActive), [controller.sessions]);
  // Archived sessions answer a search, never crowd the empty palette (F33).
  const archived = search.trim().length === 0 ? [] : (controller.history ?? []);

  return (
    <div className="overlay" data-testid="palette" onMouseDown={close}>
      <Command
        label="command palette"
        className="palette"
        loop
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close();
        }}
      >
        <Command.Input
          ref={inputRef}
          value={search}
          onValueChange={setSearch}
          placeholder="sessions and actions…"
        />
        <Command.List>
          <Command.Empty>no match</Command.Empty>
          <Command.Group heading="sessions">
            {sessions.map((session) => (
              <Command.Item
                key={session.sid}
                value={`session:${session.sid}:${session.name}`}
                keywords={[session.name, session.cwd, session.sid]}
                onSelect={() => {
                  close();
                  controller.selectTab(session.sid);
                }}
              >
                <span className="palette-name">{session.name}</span>
                <Folder text={sessionMeta(session)} />
                <span className="palette-age" data-testid={`palette-age-${session.sid}`}>
                  {activeAgo(session, now)}
                </span>
              </Command.Item>
            ))}
          </Command.Group>
          <Command.Group heading="actions">
            {actions.map((action) => (
              <Command.Item
                key={action.id}
                value={`action:${action.id}:${action.title}`}
                keywords={[action.title, ...(action.keywords ?? [])]}
                onSelect={() => {
                  close();
                  action.run();
                }}
              >
                <span>{action.title}</span>
                <span className="palette-meta">{chordFor(keys, action.id) ?? ''}</span>
              </Command.Item>
            ))}
          </Command.Group>
          {archived.length === 0 ? null : (
            <Command.Group heading="history">
              {archived.map((session) => (
                <Command.Item
                  key={`archived:${session.sid}`}
                  value={`archived:${session.sid}:${session.name}`}
                  keywords={[session.name, session.cwd, session.sid]}
                  data-testid={`palette-archived-${session.sid}`}
                  onSelect={() => {
                    close();
                    controller.restore(session.sid);
                  }}
                >
                  <span className="palette-name">{session.name}</span>
                  <Folder text={session.cwd} />
                  <span className="palette-age palette-archived">
                    {`archived · ${activeAgo(session, now)}`}
                  </span>
                </Command.Item>
              ))}
            </Command.Group>
          )}
        </Command.List>
      </Command>
    </div>
  );
}
