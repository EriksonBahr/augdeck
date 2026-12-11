import { useEffect, useRef, useState, type JSX } from 'react';
import { useAugDeckStore } from '../state';
import { SearchBar } from './SearchBar';
import { createTerminalSession, type TerminalSession } from './session';
import { useTerminalStore } from './terminalStore';
import './terminal.css';

const OFFLINE_LABEL: Record<string, string> = {
  connecting: 'connecting…',
  closed: 'disconnected — reconnecting…',
};

export interface TerminalHostProps {
  sid: string | null;
}

/**
 * Only the active session owns a renderer; hidden tabs live in the daemon. The element is
 * reparented by dockview, never remounted (C6), so the effect keys on `sid` alone.
 */
export function TerminalHost({ sid }: TerminalHostProps): JSX.Element {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<TerminalSession | null>(null);
  const [session, setSession] = useState<TerminalSession | null>(null);
  const connection = useAugDeckStore((s) => s.connection);
  const searchOpen = useTerminalStore((s) => s.searchOpen);

  useEffect(() => {
    const host = surfaceRef.current;
    if (sid === null || host === null) return;
    const created = createTerminalSession({ host, sid });
    sessionRef.current = created;
    setSession(created);
    created?.focus();
    return () => {
      sessionRef.current = null;
      setSession(null);
      created?.dispose();
    };
  }, [sid]);

  // Re-attach on every (re)connection: the daemon replays the session from its own memory.
  useEffect(() => {
    if (connection === 'open') sessionRef.current?.attach();
  }, [sid, connection]);

  return (
    <div className="terminal" data-testid="terminal" data-sid={sid ?? ''}>
      <div ref={surfaceRef} className="terminal-surface" data-testid="terminal-surface" />
      {sid === null ? <p className="terminal-empty">no session</p> : null}
      {connection === 'open' ? null : (
        <div className="terminal-offline" data-testid="terminal-offline" role="status">
          {OFFLINE_LABEL[connection] ?? connection}
        </div>
      )}
      {searchOpen && sid !== null ? <SearchBar session={session} /> : null}
    </div>
  );
}
