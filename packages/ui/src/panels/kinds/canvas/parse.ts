import { CANVAS_BOARDS_MAX, slugSchema } from '@augdeck/shared';

/** C3 4.3.0 "Design file": the bounds shared does not name. */
export const SIZE_MIN = 120;
export const SIZE_MAX = 4000;
export const DEFAULT_W = 1280;
export const DEFAULT_H = 800;
const KNOBS_MAX = 6;
const OPTIONS_MIN = 2;
const OPTIONS_MAX = 8;
const OPTION_MAX_CHARS = 24;
const KNOB_PREFIX = 'data-knob-';
const BOARD_ATTRIBUTES = new Set(['data-board', 'data-title', 'data-w', 'data-h', 'data-x', 'data-y']);

export interface Knob {
  name: string;
  /** The first is the start. */
  options: string[];
}

export interface Board {
  id: string;
  title: string;
  w: number;
  h: number;
  /** Where the file puts it; both null when it is left to the layout. */
  x: number | null;
  y: number | null;
  knobs: Knob[];
  /** The template's markup, as the frame will parse it. */
  source: string;
}

export interface Design {
  /** Every `<style>` outside a board, in file order. */
  styles: string;
  knobs: Knob[];
  boards: Board[];
  problems: string[];
}

const isSlug = (value: string): boolean => slugSchema.safeParse(value).success;

function number(value: string): number | null {
  const trimmed = value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return null;
  return Number(trimmed);
}

function knobsOf(element: Element, scope: string, problems: string[]): Knob[] {
  const knobs: Knob[] = [];
  for (const attribute of Array.from(element.attributes)) {
    if (!attribute.name.startsWith(KNOB_PREFIX)) continue;
    const name = attribute.name.slice(KNOB_PREFIX.length);
    const where = `${scope} knob "${name}"`;
    if (!isSlug(name)) {
      problems.push(`${where}: the name is not a slug; ignored`);
      continue;
    }
    const options = [...new Set(attribute.value.split('|').map((option) => option.trim()).filter(Boolean))];
    if (options.length < OPTIONS_MIN || options.length > OPTIONS_MAX) {
      problems.push(`${where}: needs ${OPTIONS_MIN} to ${OPTIONS_MAX} options separated by "|"; ignored`);
      continue;
    }
    if (options.some((option) => option.length > OPTION_MAX_CHARS)) {
      problems.push(`${where}: an option is over ${OPTION_MAX_CHARS} characters; ignored`);
      continue;
    }
    if (knobs.length === KNOBS_MAX) {
      problems.push(`${where}: over ${KNOBS_MAX} knobs; ignored`);
      continue;
    }
    knobs.push({ name, options });
  }
  return knobs;
}

function size(template: Element, attribute: 'data-w' | 'data-h', fallback: number, where: string, problems: string[]): number {
  const raw = template.getAttribute(attribute);
  if (raw === null) return fallback;
  const value = number(raw);
  if (value !== null && value >= SIZE_MIN && value <= SIZE_MAX) return Math.round(value);
  problems.push(`${where}: ${attribute} "${raw}" is not ${SIZE_MIN}..${SIZE_MAX} px; ${fallback} used`);
  return fallback;
}

function place(template: Element, where: string, problems: string[]): { x: number | null; y: number | null } {
  const rawX = template.getAttribute('data-x');
  const rawY = template.getAttribute('data-y');
  if (rawX === null && rawY === null) return { x: null, y: null };
  const x = rawX === null ? null : number(rawX);
  const y = rawY === null ? null : number(rawY);
  if (x === null || y === null) {
    problems.push(`${where}: data-x and data-y need a number each; placed after the previous board`);
    return { x: null, y: null };
  }
  return { x, y };
}

function boardOf(template: Element, index: number, taken: Set<string>, problems: string[]): Board {
  const raw = template.getAttribute('data-board') ?? '';
  let id = raw;
  if (!isSlug(id)) {
    id = `board-${index + 1}`;
    problems.push(`board ${index + 1}: data-board "${raw}" is not a slug; "${id}" used`);
  }
  if (taken.has(id)) {
    let n = 2;
    while (taken.has(`${id}-${n}`)) n += 1;
    problems.push(`board "${id}": the id is used twice; "${id}-${n}" used`);
    id = `${id}-${n}`;
  }
  taken.add(id);
  const where = `board "${id}"`;
  for (const attribute of Array.from(template.attributes)) {
    if (!BOARD_ATTRIBUTES.has(attribute.name) && !attribute.name.startsWith(KNOB_PREFIX)) {
      problems.push(`${where}: unknown attribute ${attribute.name}; ignored`);
    }
  }
  const title = template.getAttribute('data-title')?.trim();
  return {
    id,
    title: title === undefined || title === '' ? id : title,
    w: size(template, 'data-w', DEFAULT_W, where, problems),
    h: size(template, 'data-h', DEFAULT_H, where, problems),
    ...place(template, where, problems),
    knobs: knobsOf(template, where, problems),
    source: (template as HTMLTemplateElement).innerHTML,
  };
}

/** Never throws: a value it cannot use falls back to the default and is listed in `problems`. */
export function parseDesign(text: string): Design {
  const problems: string[] = [];
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const root = doc.documentElement;
  for (const attribute of Array.from(root.attributes)) {
    if (attribute.name.startsWith('data-') && !attribute.name.startsWith(KNOB_PREFIX)) {
      problems.push(`<html>: unknown attribute ${attribute.name}; ignored`);
    }
  }
  const knobs = knobsOf(root, 'file', problems);
  const styles = Array.from(doc.querySelectorAll('style'))
    .map((style) => style.textContent ?? '')
    .join('\n');
  const templates = Array.from(doc.querySelectorAll('template[data-board]'));
  if (templates.length === 0) problems.push('no board: write one as <template data-board="id">…</template>');
  if (templates.length > CANVAS_BOARDS_MAX) {
    problems.push(`${templates.length} boards: the first ${CANVAS_BOARDS_MAX} are shown`);
  }
  const taken = new Set<string>();
  const boards = templates.slice(0, CANVAS_BOARDS_MAX).map((template, index) => boardOf(template, index, taken, problems));
  return { styles, knobs, boards, problems };
}

/** The chosen value when it is still an option, otherwise the start. */
export function knobValues(knobs: readonly Knob[], chosen: Readonly<Record<string, string>> = {}): Record<string, string> {
  const values: Record<string, string> = {};
  for (const knob of knobs) {
    const value = chosen[knob.name];
    values[knob.name] = value !== undefined && knob.options.includes(value) ? value : (knob.options[0] ?? '');
  }
  return values;
}
