import { CANVAS_BOARDS_MAX, slugSchema, type CanvasContent, type CanvasPage } from '@augdeck/shared';

/** C3 4.4.0 "Design file": the bounds shared does not name. */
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
const LINK_ATTRIBUTE = 'data-augdeck-link';
const NUMBERED = /^\d+-/;

export interface Knob {
  name: string;
  /** The first is the start. */
  options: string[];
}

export interface Board {
  /** A design file's `data-board`; a folder's page `file`. */
  id: string;
  title: string;
  w: number;
  h: number;
  /** Where the file puts it; both null when it is left to the layout. */
  x: number | null;
  y: number | null;
  /** Its own knobs, shown beside its title. */
  knobs: Knob[];
  /** The names of the design's file knobs it takes. */
  fileKnobs: string[];
  /** The markup, as the frame will parse it; each stylesheet link is an empty `<style data-augdeck-link>`. */
  source: string;
  /** CSS by placeholder key, for every stylesheet `source` links; `''` for one the daemon did not read. */
  sheets: Record<string, string>;
  /** A folder's subfolder, as a row of its own. */
  section: { name: string; title: string } | null;
}

export interface Design {
  folder: boolean;
  /** Every `<style>` and stylesheet link outside a board, in file order; `''` for a folder. */
  styles: string;
  /** A file's root knobs; a folder's knobs declared by two or more pages. */
  knobs: Knob[];
  boards: Board[];
  problems: string[];
  /** Each page as last parsed: a later parse reuses a page whose text did not change. */
  pages: ReadonlyMap<string, ParsedPage>;
}

/** What one page alone says, before knobs and stylesheets are resolved against the design. */
export interface ParsedPage {
  html: string;
  board: Omit<Board, 'fileKnobs' | 'sheets'>;
  /** Placeholder keys, in page order. */
  links: string[];
  problems: string[];
}

type DesignInput = Pick<CanvasContent, 'html' | 'pages' | 'styles'>;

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

function boardOf(
  template: Element,
  index: number,
  taken: Set<string>,
  problems: string[],
): { board: Omit<Board, 'fileKnobs' | 'sheets'>; links: string[] } {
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
  const content = (template as HTMLTemplateElement).content;
  const links = linkSheets(content, '');
  return {
    board: {
      id,
      title: title === undefined || title === '' ? id : title,
      w: size(template, 'data-w', DEFAULT_W, where, problems),
      h: size(template, 'data-h', DEFAULT_H, where, problems),
      ...place(template, where, problems),
      knobs: knobsOf(template, where, problems),
      source: (template as HTMLTemplateElement).innerHTML,
      section: null,
    },
    links,
  };
}

/**
 * `href` against the folder `dir` of the file that holds it, both relative to the design's folder:
 * `.` and `..` resolved, a leading `..` kept. Null for an absolute, remote or empty `href`.
 */
export function resolvePath(dir: string, href: string): string | null {
  if (href === '' || href.startsWith('/') || href.startsWith('\\') || /^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
  const parts: string[] = [];
  for (const segment of [...dir.split('/'), ...href.split('/')]) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..' && parts.length > 0 && parts.at(-1) !== '..') parts.pop();
    else parts.push(segment);
  }
  return parts.length === 0 ? null : parts.join('/');
}

const dirOf = (file: string): string => file.slice(0, Math.max(0, file.lastIndexOf('/')));

/**
 * The board a followed link names: in a folder, the page it resolves to from the page `from`,
 * query and fragment aside; in a file, `#<board>`. Whether the design has it is the caller's.
 */
export function linkTarget(href: string, from: string, folder: boolean): string | null {
  if (!folder) return href.startsWith('#') && href.length > 1 ? href.slice(1) : null;
  const path = href.replace(/[?#].*$/, '');
  const target = path === '' ? null : resolvePath(dirOf(from), path);
  return target === null || target.startsWith('../') || target === '..' ? null : target;
}

/** A stylesheet `<link>` becomes an empty placeholder named by its resolved key; any other goes. */
function sheetLink(link: Element, dir: string): string | null {
  const rel = (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/);
  const file = rel.includes('stylesheet') ? resolvePath(dir, link.getAttribute('href') ?? '') : null;
  if (file === null) {
    link.remove();
    return null;
  }
  const key = encodeURIComponent(file);
  const style = link.ownerDocument.createElement('style');
  style.setAttribute(LINK_ATTRIBUTE, key);
  link.replaceWith(style);
  return key;
}

/** Every `<link>` under `root` through `sheetLink`; the keys in order. */
function linkSheets(root: ParentNode, dir: string): string[] {
  return Array.from(root.querySelectorAll('link')).flatMap((link) => sheetLink(link, dir) ?? []);
}

const bare = (name: string): string => name.replace(NUMBERED, '') || name;

function parsePage(page: CanvasPage): ParsedPage {
  const problems: string[] = [];
  const doc = new DOMParser().parseFromString(page.html, 'text/html');
  const root = doc.documentElement;
  const where = `page "${page.file}"`;
  if (root.hasAttribute('data-x') || root.hasAttribute('data-y')) {
    problems.push(`${where}: data-x and data-y are not read in a folder; its section is its row`);
  }
  const slash = page.file.indexOf('/');
  const section = slash > 0 ? page.file.slice(0, slash) : null;
  const name = page.file.slice(page.file.lastIndexOf('/') + 1).replace(/\.html?$/i, '');
  const links = linkSheets(doc, dirOf(page.file));
  return {
    html: page.html,
    board: {
      id: page.file,
      title: doc.title.trim() || bare(name),
      w: size(root, 'data-w', DEFAULT_W, where, problems),
      h: size(root, 'data-h', DEFAULT_H, where, problems),
      x: null,
      y: null,
      knobs: knobsOf(root, where, problems),
      source: root.outerHTML,
      section: section === null ? null : { name: section, title: bare(section) },
    },
    links,
    problems,
  };
}

/**
 * Knobs on two or more pages, with the options of the first page that declares each: up to 6, in
 * the order first declared. The names past the 6th are left out of every page.
 */
function sharedKnobs(pages: readonly ParsedPage[], problems: string[]): { knobs: Knob[]; dropped: Set<string> } {
  const declared = new Map<string, { knob: Knob; pages: number }>();
  for (const page of pages) {
    for (const knob of page.board.knobs) {
      const seen = declared.get(knob.name);
      if (seen === undefined) declared.set(knob.name, { knob, pages: 1 });
      else seen.pages += 1;
    }
  }
  const shared = [...declared.values()].filter((d) => d.pages > 1).map((d) => d.knob);
  const dropped = new Set(shared.slice(KNOBS_MAX).map((knob) => knob.name));
  for (const name of dropped) problems.push(`knob "${name}": over ${KNOBS_MAX} knobs shared across pages; left out`);
  return { knobs: shared.slice(0, KNOBS_MAX), dropped };
}

const sameRecord = (a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((key) => a[key] === b[key]);

/** The board as it was, when nothing it shows changed: the frame then has nothing to compare. */
function kept(next: Board, previous: Board | undefined): Board {
  if (previous === undefined) return next;
  const same =
    previous.source === next.source &&
    sameRecord(previous.sheets, next.sheets) &&
    JSON.stringify({ ...previous, source: '', sheets: {} }) === JSON.stringify({ ...next, source: '', sheets: {} });
  return same ? previous : next;
}

/** Never throws: a value it cannot use falls back to the default and is listed in `problems`. */
export function parseDesign(content: DesignInput, previous: Design | null = null): Design {
  const css = new Map((content.styles ?? []).map((style) => [encodeURIComponent(style.file), style.css]));
  const sheetsOf = (keys: readonly string[]): Record<string, string> =>
    Object.fromEntries(keys.map((key) => [key, css.get(key) ?? '']));
  const before = new Map(previous?.boards.map((board) => [board.id, board]));
  const design = content.pages === undefined ? parseFile(content.html, sheetsOf) : parseFolder(content.pages, sheetsOf, previous);
  return { ...design, boards: design.boards.map((board) => kept(board, before.get(board.id))) };
}

function parseFolder(
  pages: readonly CanvasPage[],
  sheetsOf: (keys: readonly string[]) => Record<string, string>,
  previous: Design | null,
): Design {
  const problems: string[] = [];
  if (pages.length === 0) problems.push('no page: write one as a .html file in the folder');
  if (pages.length > CANVAS_BOARDS_MAX) problems.push(`${pages.length} pages: the first ${CANVAS_BOARDS_MAX} are shown`);
  const parsed = new Map<string, ParsedPage>();
  for (const page of pages.slice(0, CANVAS_BOARDS_MAX)) {
    if (parsed.has(page.file)) {
      problems.push(`page "${page.file}": named twice; the first is shown`);
      continue;
    }
    const last = previous?.pages.get(page.file);
    parsed.set(page.file, last?.html === page.html ? last : parsePage(page));
  }
  const all = [...parsed.values()];
  const { knobs, dropped } = sharedKnobs(all, problems);
  const shared = new Set(knobs.map((knob) => knob.name));
  const boards = all.map(({ board, links }) => ({
    ...board,
    knobs: board.knobs.filter((knob) => !shared.has(knob.name) && !dropped.has(knob.name)),
    fileKnobs: board.knobs.filter((knob) => shared.has(knob.name)).map((knob) => knob.name),
    sheets: sheetsOf(links),
  }));
  return { folder: true, styles: '', knobs, boards, problems: [...problems, ...all.flatMap((page) => page.problems)], pages: parsed };
}

function parseFile(text: string, sheetsOf: (keys: readonly string[]) => Record<string, string>): Design {
  const problems: string[] = [];
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const root = doc.documentElement;
  for (const attribute of Array.from(root.attributes)) {
    if (attribute.name.startsWith('data-') && !attribute.name.startsWith(KNOB_PREFIX)) {
      problems.push(`<html>: unknown attribute ${attribute.name}; ignored`);
    }
  }
  const knobs = knobsOf(root, 'file', problems);
  const shared = Array.from(doc.querySelectorAll('style, link')).map((element) => {
    if (element.localName === 'style') return element.textContent ?? '';
    const key = sheetLink(element, '');
    return key === null ? '' : (sheetsOf([key])[key] ?? '');
  });
  const templates = Array.from(doc.querySelectorAll('template[data-board]'));
  if (templates.length === 0) problems.push('no board: write one as <template data-board="id">…</template>');
  if (templates.length > CANVAS_BOARDS_MAX) {
    problems.push(`${templates.length} boards: the first ${CANVAS_BOARDS_MAX} are shown`);
  }
  const taken = new Set<string>();
  const names = knobs.map((knob) => knob.name);
  const boards = templates.slice(0, CANVAS_BOARDS_MAX).map((template, index) => {
    const { board, links } = boardOf(template, index, taken, problems);
    return { ...board, fileKnobs: names, sheets: sheetsOf(links) };
  });
  return { folder: false, styles: shared.join('\n'), knobs, boards, problems, pages: new Map() };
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
