import type { JSX } from 'react';

const PATHS = {
  fleet: <path d="M3 4h10M3 8h10M3 12h10" />,
  context: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="2" />
      <path d="M10 3v10" />
    </>
  ),
  plus: <path d="M8 3v10M3 8h10" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4" />
      <path d="M10 10l3.5 3.5" />
    </>
  ),
  fit: <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />,
  comment: <path d="M3.5 3h9a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H7.5L4.5 13.5V11h-1a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />,
  check: <path d="M3.5 8.5l3 3 6-7" />,
  designs: (
    <>
      <rect x="2.5" y="5" width="8" height="8.5" rx="1" />
      <path d="M5.5 5V3.5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1V10a1 1 0 0 1-1 1h-2" />
    </>
  ),
} satisfies Record<string, JSX.Element>;

export type IconName = keyof typeof PATHS;

/** 16 px, stroked in `currentColor`: the control around it decides the colour. */
export function Icon({ name }: { name: IconName }): JSX.Element {
  return (
    <svg
      className="icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}

/** The app's mark (F43): the geometry of `public/favicon.svg`, its colours from the tokens. */
export function AppMark({ size }: { size: number }): JSX.Element {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
      <rect width="100" height="100" rx="22" fill="var(--bg-raised)" />
      <polyline
        points="28,73 50,25 72,73"
        fill="none"
        stroke="var(--text)"
        strokeWidth="9.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="42" y="57" width="16" height="8.5" rx="1.5" fill="var(--attention)" />
    </svg>
  );
}
