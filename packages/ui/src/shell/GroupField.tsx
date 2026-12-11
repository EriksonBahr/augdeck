import { useMemo, useState } from 'react';
import type { Group } from '@augdeck/shared';
import type { JSX, RefObject } from 'react';
import { useShellServices } from './services';
import type { GroupChoice } from './useShellController';

const LIST_ID = 'group-suggestions';
const optionId = (index: number): string => `${LIST_ID}-${index}`;

const key = (name: string): string => name.trim().toLowerCase();

/** Picked from the list means `gid`, typed means `groupName`; empty leaves the session loose. */
export function resolveGroupChoice(value: string, groups: readonly Group[]): GroupChoice {
  const typed = value.trim();
  if (typed.length === 0) return {};
  const existing = groups.find((group) => key(group.name) === key(typed));
  return existing === undefined ? { groupName: typed } : { gid: existing.gid };
}

export interface GroupFieldProps {
  value: string;
  onChange: (value: string) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  placeholder?: string;
}

/** Same shape and keyboard contract as the F27 cwd combobox; only the source list differs. */
export function GroupField({ value, onChange, inputRef, placeholder }: GroupFieldProps): JSX.Element {
  const groups = useShellServices().useGroups();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const matches = useMemo(() => {
    const needle = value.trim().toLowerCase();
    if (needle.length === 0) return groups;
    return groups.filter((group) => group.name.toLowerCase().includes(needle));
  }, [groups, value]);

  const expanded = open && matches.length > 0;

  const choose = (name: string): void => {
    onChange(name);
    setOpen(false);
    setActive(-1);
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
      if (picked !== undefined) choose(picked.name);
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
        ref={inputRef}
        name="group"
        aria-label="group"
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
        placeholder={placeholder ?? 'optional — pick or type a new one'}
      />
      {!expanded ? null : (
        <ul className="cwd-suggestions" id={LIST_ID} role="listbox" aria-label="groups">
          {matches.map((group, index) => (
            <li
              key={group.gid}
              id={optionId(index)}
              role="option"
              aria-selected={index === active}
              className={index === active ? 'active' : undefined}
              // Blur would close the list before the click landed.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(group.name)}
            >
              <span className="cwd-name">{group.name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
