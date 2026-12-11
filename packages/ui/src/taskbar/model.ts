import type { Session } from '@augdeck/shared';
import { activeAgo } from '../shell/lastActive';

/** Sources the TUI answers itself; the taskbar only mirrors them (F09 spec). */
const MIRROR_SOURCES = ['permission', 'elicitation'] as const;
export type MirrorSource = (typeof MIRROR_SOURCES)[number];

export const QUESTION_MAX = 80;

/** A tool still in flight after this long is worth surfacing; below it, silence. */
export const STALL_MS = 10 * 60 * 1000;

interface ChipBase {
  key: string;
  sid: string;
  label: string;
  hue: number;
  /** Sort key: oldest chip sits leftmost. */
  at: number;
  /** Last real activity, in the format every list uses (F33). */
  active: string;
}

export interface MirrorChip extends ChipBase {
  kind: 'mirror';
  sources: MirrorSource[];
}

export interface StallChip extends ChipBase {
  kind: 'stall';
  tool: string;
  minutes: number;
}

export type Chip = MirrorChip | StallChip;

export function stalledFor(session: Session, now: number): number | null {
  const startedAt = session.activity?.toolStartedAt;
  if (startedAt === undefined || session.state !== 'working') return null;
  const elapsed = now - startedAt;
  return elapsed >= STALL_MS ? elapsed : null;
}

/** Stable per-session hue so two sessions never share a chip color by accident. */
export function sessionHue(sid: string): number {
  let hash = 2166136261;
  for (let i = 0; i < sid.length; i += 1) {
    hash ^= sid.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % 360;
}

export function truncate(text: string, max = QUESTION_MAX): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function buildChips(sessions: Map<string, Session>, now: number): Chip[] {
  const chips: Chip[] = [];

  for (const session of sessions.values()) {
    const elapsed = stalledFor(session, now);
    if (elapsed !== null) {
      chips.push({
        kind: 'stall',
        key: `stall:${session.sid}`,
        sid: session.sid,
        label: session.name,
        hue: sessionHue(session.sid),
        at: session.activity?.toolStartedAt ?? session.lastEventAt,
        active: activeAgo(session, now),
        tool: session.activity?.lastTool ?? 'tool',
        minutes: Math.floor(elapsed / 60_000),
      });
    }

    const sources = MIRROR_SOURCES.filter((source) => session.needsYou.includes(source));
    if (sources.length === 0) continue;
    chips.push({
      kind: 'mirror',
      key: `mirror:${session.sid}`,
      sid: session.sid,
      label: session.name,
      hue: sessionHue(session.sid),
      // A mirror has no stamp of its own; the last event is when the TUI started blocking.
      at: session.lastEventAt,
      active: activeAgo(session, now),
      sources,
    });
  }

  return chips.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
}

export type ChipIntent =
  | { type: 'move'; delta: number }
  | { type: 'goto'; sid: string }
  | { type: 'exit' };

/** C6 `leader+d` keymap. `null` = key belongs to whatever else wants it. */
export function chipIntent(chip: Chip | undefined, chord: string): ChipIntent | null {
  if (chord === 'esc') return { type: 'exit' };
  if (chord === 'left') return { type: 'move', delta: -1 };
  if (chord === 'right') return { type: 'move', delta: 1 };
  if (chip === undefined) return null;
  // Answering lives in the TUI, so the session jump is the chip's only action.
  return chord === 'enter' ? { type: 'goto', sid: chip.sid } : null;
}

export function wrapIndex(index: number, length: number): number {
  if (length === 0) return -1;
  return ((index % length) + length) % length;
}
