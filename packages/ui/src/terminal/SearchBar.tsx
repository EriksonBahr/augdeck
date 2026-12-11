import { useEffect, useRef, type JSX } from 'react';
import type { TerminalSession } from './session';
import { useTerminalStore } from './terminalStore';

export interface SearchBarProps {
  session: TerminalSession | null;
}

export function SearchBar({ session }: SearchBarProps): JSX.Element {
  const query = useTerminalStore((s) => s.query);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const find = (direction: 1 | -1, text: string = query): void => {
    if (session === null) return;
    if (text.length === 0) {
      session.clearSearch();
      return;
    }
    if (direction === 1) session.findNext(text);
    else session.findPrevious(text);
  };

  const close = (): void => {
    session?.clearSearch();
    useTerminalStore.getState().closeSearch();
    session?.focus();
  };

  return (
    <div className="terminal-search" data-testid="terminal-search">
      <input
        ref={inputRef}
        className="terminal-search-input"
        type="text"
        value={query}
        placeholder="find"
        aria-label="Search scrollback"
        onChange={(event) => {
          const text = event.target.value;
          useTerminalStore.getState().setQuery(text);
          find(1, text);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close();
            return;
          }
          if (event.key === 'Enter') {
            event.preventDefault();
            find(event.shiftKey ? -1 : 1);
          }
        }}
      />
      <button type="button" aria-label="Previous match" onClick={() => find(-1)}>
        ↑
      </button>
      <button type="button" aria-label="Next match" onClick={() => find(1)}>
        ↓
      </button>
      <button type="button" aria-label="Close search" onClick={close}>
        ✕
      </button>
    </div>
  );
}
