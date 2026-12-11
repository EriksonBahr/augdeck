/** Chord = modifiers in fixed order (`ctrl+alt+shift+meta`) plus one normalized key. */

const KEY_ALIASES: Record<string, string> = {
  ' ': 'space',
  spacebar: 'space',
  escape: 'esc',
  arrowleft: 'left',
  arrowright: 'right',
  arrowup: 'up',
  arrowdown: 'down',
  return: 'enter',
  del: 'delete',
};

const MODIFIER_ALIASES: Record<string, 'ctrl' | 'alt' | 'shift' | 'meta'> = {
  ctrl: 'ctrl',
  control: 'ctrl',
  alt: 'alt',
  option: 'alt',
  opt: 'alt',
  shift: 'shift',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
  super: 'meta',
  win: 'meta',
};

const MODIFIER_ORDER = ['ctrl', 'alt', 'shift', 'meta'] as const;

const MODIFIER_KEYS = new Set(['control', 'alt', 'shift', 'meta', 'altgraph', 'capslock']);

function normalizeKey(raw: string): string {
  const key = raw.toLowerCase();
  return KEY_ALIASES[key] ?? key;
}

function assemble(mods: Set<string>, key: string): string {
  return [...MODIFIER_ORDER.filter((m) => mods.has(m)), key].join('+');
}

export function isModifierKey(key: string): boolean {
  return MODIFIER_KEYS.has(key.toLowerCase());
}

export function chordFromEvent(event: KeyboardEvent): string {
  const mods = new Set<string>();
  if (event.ctrlKey) mods.add('ctrl');
  if (event.altKey) mods.add('alt');
  if (event.shiftKey) mods.add('shift');
  if (event.metaKey) mods.add('meta');
  return assemble(mods, normalizeKey(event.key));
}

/** Parses a user-written chord (`"cmd+K"`, `"Ctrl+Space"`); returns null when unusable. */
export function normalizeChord(raw: string): string | null {
  const parts = raw
    .split('+')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length === 0) return null;

  const mods = new Set<string>();
  let key: string | null = null;
  for (const part of parts) {
    const mod = MODIFIER_ALIASES[part.toLowerCase()];
    if (mod !== undefined && part !== parts[parts.length - 1]) {
      mods.add(mod);
      continue;
    }
    if (key !== null) return null;
    key = normalizeKey(part);
  }
  return key === null ? null : assemble(mods, key);
}

/** Typing targets must keep their keystrokes unless the leader window already owns them. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (target === null || !(target instanceof Element)) return false;
  const el = target as HTMLElement;
  if (el.isContentEditable) return true;
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select';
}
