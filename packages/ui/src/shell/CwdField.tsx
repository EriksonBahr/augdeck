import { useEffect, useMemo, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { useAugDeckStore } from '../state/store';
import { useShellServices } from './services';
import { useShellStore } from './shellStore';

/** Lets the leader action put the focus back here when the dialog is already open. */
export const CWD_FIELD_ATTR = 'data-augdeck-cwd';

const LIST_ID = 'cwd-suggestions';
const optionId = (index: number): string => `${LIST_ID}-${index}`;

let nextReqId = 0;

export interface CwdFieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  inputRef: RefObject<HTMLInputElement | null>;
}

function basename(path: string): string {
  const parts = path.split(/[\\/]/).filter((p) => p.length > 0);
  return parts[parts.length - 1] ?? path;
}

export function CwdField({ value, onChange, placeholder, inputRef }: CwdFieldProps): JSX.Element {
  const services = useShellServices();
  const sessions = services.useSessions();
  const activeSid = useShellStore((s) => s.activeSid);
  const recent = useAugDeckStore((s) => s.recentCwds);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  // The list ages, so it is asked for when the dialog opens instead of riding `hello`.
  useEffect(() => {
    nextReqId += 1;
    services.send('cwd.recent', { reqId: `cwd-${nextReqId}` });
  }, [services]);

  const suggestions = useMemo(() => {
    const activeCwd = sessions.find((s) => s.sid === activeSid)?.cwd;
    const ordered = [
      ...(activeCwd === undefined ? [] : [activeCwd]),
      ...recent.map((item) => item.cwd),
      // A directory used for the first time has no transcript yet, but its tab is right there.
      ...sessions.map((s) => s.cwd),
    ];
    return [...new Set(ordered)];
  }, [sessions, activeSid, recent]);

  const matches = useMemo(() => {
    const needle = value.trim().toLowerCase();
    if (needle.length === 0) return suggestions;
    return suggestions.filter((cwd) => cwd.toLowerCase().includes(needle));
  }, [suggestions, value]);

  const expanded = open && matches.length > 0;

  const choose = (cwd: string): void => {
    onChange(cwd);
    setOpen(false);
    setActive(-1);
    inputRef.current?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (matches.length === 0) return;
      setOpen(true);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => {
        const next = current + step;
        if (next < 0) return matches.length - 1;
        return next >= matches.length ? 0 : next;
      });
      return;
    }
    if (event.key === 'Enter' && expanded && active >= 0) {
      // The list owns Enter only while an option is highlighted; otherwise the form submits.
      event.preventDefault();
      const picked = matches[active];
      if (picked !== undefined) choose(picked);
      return;
    }
    if (event.key === 'Escape' && expanded) {
      // Two levels: the list closes first, the dialog only on a second Escape.
      event.stopPropagation();
      setOpen(false);
      setActive(-1);
      return;
    }
    if (event.key === 'Tab') setOpen(false);
  };

  return (
    <div className="cwd-field">
      <input
        {...{ [CWD_FIELD_ATTR]: '' }}
        ref={inputRef}
        name="cwd"
        aria-label="cwd"
        role="combobox"
        aria-expanded={expanded}
        aria-controls={LIST_ID}
        aria-autocomplete="list"
        {...(expanded && active >= 0 ? { 'aria-activedescendant': optionId(active) } : {})}
        autoComplete="off"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
      />
      {!expanded ? null : (
        <ul className="cwd-suggestions" id={LIST_ID} role="listbox" aria-label="recent directories">
          {matches.map((cwd, index) => (
            <li
              key={cwd}
              id={optionId(index)}
              role="option"
              aria-selected={index === active}
              className={index === active ? 'active' : undefined}
              // Blur would close the list before the click landed.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(cwd)}
            >
              <span className="cwd-name">{basename(cwd)}</span>
              <span className="cwd-path">{cwd}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
