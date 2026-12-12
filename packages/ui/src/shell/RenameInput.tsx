import { useEffect, useRef, useState, type JSX } from 'react';

/** Edits a name where it is shown: enter commits, esc and blur cancel. */
export function RenameInput({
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
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onCommit(value);
        else if (e.key === 'Escape') onCancel();
        else return;
        e.stopPropagation();
      }}
    />
  );
}
