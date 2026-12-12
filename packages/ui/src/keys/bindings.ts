import { z } from 'zod';
import { LEADER_KEY } from '@augdeck/shared';
import { ACTION_IDS } from './actions';
import { normalizeChord } from './chord';

/** Post-leader chord -> action id. C6 table, v1. */
export const DEFAULT_LEADER_BINDINGS: Readonly<Record<string, string>> = Object.freeze({
  ...Object.fromEntries(
    Array.from({ length: 9 }, (_, i) => [String(i + 1), ACTION_IDS.gotoTab(i + 1)]),
  ),
  n: ACTION_IDS.tabNext,
  p: ACTION_IDS.tabPrev,
  space: ACTION_IDS.tabAlternate,
  t: ACTION_IDS.sessionNew,
  w: ACTION_IDS.sessionClose,
  r: ACTION_IDS.sessionRename,
  f: ACTION_IDS.toggleSidebar,
  i: ACTION_IDS.toggleContext,
  d: ACTION_IDS.focusDecisions,
  k: ACTION_IDS.paletteOpen,
  z: ACTION_IDS.toggleZen,
  s: ACTION_IDS.terminalSearch,
  g: ACTION_IDS.diffUncommitted,
  e: ACTION_IDS.panelExpand,
});

/**
 * Chords that fire without the leader (C6 "Direct extras"). Convenience only: every action
 * here is also reachable behind the leader, because a browser can keep a chord for itself —
 * `ctrl+t`/`meta+t` never reach a normal tab, and only pay off in a standalone window.
 */
export const DEFAULT_DIRECT_BINDINGS: Readonly<Record<string, string>> = Object.freeze({
  'ctrl+tab': ACTION_IDS.mruNext,
  'ctrl+shift+tab': ACTION_IDS.mruPrev,
  'meta+k': ACTION_IDS.paletteOpen,
  'ctrl+t': ACTION_IDS.sessionNew,
  'meta+t': ACTION_IDS.sessionNew,
});

export interface Keybindings {
  leader: string;
  /** Post-leader chord -> action id. */
  bindings: Record<string, string>;
  /** Leader-less chord -> action id. */
  direct: Record<string, string>;
}

/** `${AUGDECK_HOME}/keybindings.json` (C6): overrides are action id -> chord. */
export const keybindingsFileSchema = z.object({
  leader: z.string().min(1).optional(),
  bindings: z.record(z.string().min(1), z.string().min(1)).optional(),
});
export type KeybindingsFile = z.infer<typeof keybindingsFileSchema>;

export function defaultKeybindings(): Keybindings {
  return {
    leader: normalizeChord(LEADER_KEY) ?? 'ctrl+space',
    bindings: { ...DEFAULT_LEADER_BINDINGS },
    direct: { ...DEFAULT_DIRECT_BINDINGS },
  };
}

function applyOverride(target: Record<string, string>, chord: string, actionId: string): void {
  for (const [existing, id] of Object.entries(target)) {
    if (id === actionId) delete target[existing];
  }
  target[chord] = actionId;
}

/** Invalid override file is dropped with a warning; defaults always survive. */
export function resolveKeybindings(raw: unknown): Keybindings {
  const resolved = defaultKeybindings();
  if (raw === undefined || raw === null) return resolved;

  const parsed = keybindingsFileSchema.safeParse(raw);
  if (!parsed.success) {
    console.warn('keybindings.json ignored:', parsed.error.issues.map((i) => i.message).join('; '));
    return resolved;
  }

  const leader = parsed.data.leader === undefined ? null : normalizeChord(parsed.data.leader);
  if (parsed.data.leader !== undefined && leader === null) {
    console.warn(`keybindings.json: unusable leader "${parsed.data.leader}"`);
  }
  if (leader !== null) resolved.leader = leader;

  for (const [actionId, rawChord] of Object.entries(parsed.data.bindings ?? {})) {
    const chord = normalizeChord(rawChord);
    if (chord === null) {
      console.warn(`keybindings.json: unusable chord "${rawChord}" for ${actionId}`);
      continue;
    }
    const target = chord.includes('+') ? resolved.direct : resolved.bindings;
    applyOverride(target, chord, actionId);
  }
  return resolved;
}

/** Chord that currently triggers `actionId`, for overlay/palette hints. */
export function chordFor(keys: Keybindings, actionId: string): string | undefined {
  const leaderChord = Object.entries(keys.bindings).find(([, id]) => id === actionId)?.[0];
  if (leaderChord !== undefined) return `${keys.leader} ${leaderChord}`;
  return Object.entries(keys.direct).find(([, id]) => id === actionId)?.[0];
}
