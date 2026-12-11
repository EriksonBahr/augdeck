import { useEffect, useState } from 'react';
import { lastActiveAt, type Session } from '@augdeck/shared';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

/**
 * F33: the one relative-age format every list uses -- "now", "12m", "3h", "12d", "4mo", "2y".
 * Floors, so a session never looks fresher than it is; a clock skewed ahead reads as "now".
 */
export function formatAgo(at: number, now: number): string {
  const age = Math.max(0, now - at);
  if (age < MINUTE) return 'now';
  if (age < HOUR) return `${Math.floor(age / MINUTE)}m`;
  if (age < DAY) return `${Math.floor(age / HOUR)}h`;
  if (age < 60 * DAY) return `${Math.floor(age / DAY)}d`;
  if (age < 2 * YEAR) return `${Math.floor(age / MONTH)}mo`;
  return `${Math.floor(age / YEAR)}y`;
}

/** How long since the session last saw real work (C4 2.3.0), formatted. */
export function activeAgo(session: Session, now: number): string {
  return formatAgo(lastActiveAt(session), now);
}

/** Most recent activity first; creation order breaks ties so the list never shuffles. */
export function byLastActive(a: Session, b: Session): number {
  return lastActiveAt(b) - lastActiveAt(a) || a.createdAt - b.createdAt;
}

/** A coarse clock for labels at minute resolution; nothing here needs to tick faster. */
export function useMinuteNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(timer);
  }, []);
  return now;
}
