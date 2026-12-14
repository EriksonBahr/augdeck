import { createHash } from 'node:crypto';
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import {
  CANVAS_BOARDS_MAX,
  CANVAS_NOTES_MAX,
  CANVAS_STYLES_MAX,
  type CanvasContent,
  type CanvasPage,
  type CanvasProblem,
  type CanvasStyle,
} from '@augdeck/shared';

/** Why a design was not read; `not_html` is only ever the tool's, never a panel's. */
export type ReadProblem = CanvasProblem | 'not_html';

export interface DesignFile {
  path: string;
  draft: boolean;
  /** A folder: `""`. */
  html: string;
  boards: number;
  pages?: CanvasPage[];
  styles?: CanvasStyle[];
  notes?: string[];
}

export type DesignRead = ({ ok: true } & DesignFile) | { ok: false; path: string; problem: ReadProblem; message: string };

const DESIGN_NAME = /\.html?$/i;
const SAVED_NAME = /\.(?:html?|css|md)$/i;
const STYLE_NAME = /\.css$/i;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const HIDDEN = /^[._]/;
const BOARD_TAG = /<template\b[^>]*?\sdata-board(?=[\s=/>])/gi;
const BOARD_EXAMPLE = '<template data-board="home" data-title="Home">';
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
/** Comments and scripts are matched only to be skipped; template tags carry the depth. */
const LINK_SCAN =
  /<!--[\s\S]*?-->|<script(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/script\s*>|<(\/?)template(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>|<link(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const NOTE_MAX = 200;
const PANEL_ID_MAX = 64;
/** C3 `CanvasPage.file`, `CanvasStyle.file`. */
export const PAGE_FILE_MAX = 200;
export const STYLE_FILE_MAX = 300;

export function designPath(path: string, cwd: string): string {
  return resolve(cwd, path);
}

export function isDesignName(path: string): boolean {
  return DESIGN_NAME.test(path);
}

/** C3 "Design folder": an `.html`/`.htm` file, no part of its path starting with `.` or `_`. */
export function isPage(file: string): boolean {
  return DESIGN_NAME.test(file) && file.split('/').every((part) => !HIDDEN.test(part));
}

/** C1 `canvas.save` (3.5.0): what a draft folder's copy holds. */
export function isSavedFile(file: string): boolean {
  return SAVED_NAME.test(file);
}

export function isStyleName(path: string): boolean {
  return STYLE_NAME.test(path);
}

export function isInside(cwd: string, path: string): boolean {
  const rel = relative(cwd, path);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** C1 "Canvas": relative for a file in the project, absolute for a draft. */
export function shownPath(path: string, cwd: string): string {
  return isInside(cwd, path) ? relative(cwd, path) : path;
}

/** The daemon has no DOM: a board is an opening `<template` that carries `data-board`. */
export function countBoards(html: string): number {
  return html.match(BOARD_TAG)?.length ?? 0;
}

/** The attributes of one tag, names lowercased; a repeated name keeps the first, as a browser does. */
export function attributesOf(tag: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, name = '', double, single, bare] of tag.matchAll(ATTRIBUTE)) {
    const key = name.toLowerCase();
    if (!found.has(key)) found.set(key, double ?? single ?? bare ?? '');
  }
  return found;
}

/** C3 "Stylesheets by link": the `href` of each stylesheet `<link>` outside every `<template>`, in order. */
export function stylesheetHrefs(html: string): string[] {
  const hrefs: string[] = [];
  let depth = 0;
  for (const [, closing, link] of html.matchAll(LINK_SCAN)) {
    if (closing !== undefined) depth = closing === '' ? depth + 1 : Math.max(0, depth - 1);
    if (link === undefined || depth > 0) continue;
    const attributes = attributesOf(link);
    const rel = (attributes.get('rel') ?? '').toLowerCase().split(/\s+/);
    const href = (attributes.get('href') ?? '').trim();
    if (rel.includes('stylesheet') && href !== '') hrefs.push(href);
  }
  return hrefs;
}

/**
 * C3 `CanvasStyle.file`: `href` resolved against the linking page's own `file`, normalised, relative
 * to the design's folder. Null for a link that is not a relative path to a `.css` file.
 */
export function styleFile(page: string, href: string): string | null {
  if (URL_SCHEME.test(href) || href.startsWith('/') || !STYLE_NAME.test(href)) return null;
  return posix.normalize(posix.join(posix.dirname(page), href));
}

/** The design's folder and the documents that link stylesheets: a folder's pages, or a file as one page. */
export function documentsOf(design: Pick<CanvasContent, 'path' | 'html' | 'pages'>): {
  folder: string;
  pages: CanvasPage[];
} {
  return design.pages === undefined
    ? { folder: dirname(design.path), pages: [{ file: basename(design.path), html: design.html }] }
    : { folder: design.path, pages: design.pages };
}

export function sha256(text: string | Buffer): string {
  return createHash('sha256').update(text).digest('hex');
}

/** C1 `canvas.save` (3.5.0): the sha256 of the lines `<relative path>\t<sha256 of the file>`, sorted. */
export function folderHash(files: ReadonlyMap<string, string | Buffer>): string {
  const lines = [...files].map(([file, data]) => `${file}\t${sha256(data)}\n`).sort();
  return sha256(lines.join(''));
}

/** C1 `canvas.save`: where a draft's project copy goes, a file or a folder. */
export function saveTarget(path: string, cwd: string): string {
  return join(cwd, 'design', basename(path));
}

/** C1 `canvas.open` (3.5.0): `design-<name as a slug>`, within the slug rule of `ui_canvas_open`. */
export function designPanelId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');
  return `design-${slug}`.slice(0, PANEL_ID_MAX).replace(/-+$/, '');
}

export function pageNote(file: string, why: 'count' | 'unreadable' | 'long'): string {
  const reason = {
    count: `a design shows up to ${CANVAS_BOARDS_MAX} pages`,
    unreadable: 'not a readable file',
    long: `its path is over ${PAGE_FILE_MAX} characters`,
  }[why];
  return `page ${file} left out: ${reason}`;
}

export type StyleFailure = 'not_relative' | 'long' | 'count' | 'outside' | 'unreadable' | 'too_large';

export function styleNote(file: string, why: StyleFailure): string {
  const reason = {
    not_relative: 'not a relative path to a .css file',
    long: `its path is over ${STYLE_FILE_MAX} characters`,
    count: `a design links up to ${CANVAS_STYLES_MAX} stylesheets`,
    outside: "outside the design's folder and the session folder",
    unreadable: 'not a readable file',
    too_large: 'over 256 KB',
  }[why];
  return `stylesheet ${file} left out: ${reason}`;
}

/** C3 `notes`: up to 8 lines of up to 200 characters; when cut, the last says how many more. */
export function capNotes(notes: string[]): string[] {
  const kept =
    notes.length > CANVAS_NOTES_MAX
      ? [...notes.slice(0, CANVAS_NOTES_MAX - 1), `and ${notes.length - CANVAS_NOTES_MAX + 1} more left out`]
      : notes;
  return kept.map((note) => (note.length > NOTE_MAX ? `${note.slice(0, NOTE_MAX - 1)}…` : note));
}

/** `withStyles`: a file too large only once its stylesheets are counted. */
export function problemMessage(path: string, problem: ReadProblem, folder: boolean, withStyles = false): string {
  switch (problem) {
    case 'missing':
      return `${path} is not a readable file or folder: write the design first, then open it`;
    case 'not_html':
      return `${path} is not a design file: its name must end in .html or .htm`;
    case 'too_large':
      if (folder) return `${path} is over 1 MB with its stylesheets: split the pages across smaller designs`;
      return withStyles
        ? `${path} is over 1 MB with its stylesheets: link fewer or smaller stylesheets`
        : `${path} is over 512 KB: split the boards across smaller design files`;
    case 'no_boards':
      return folder
        ? `${path} holds no page: write each screen as an .html file in it, such as 01-home.html`
        : `${path} has no board: put each screen in ${BOARD_EXAMPLE}...</template>`;
  }
}

/**
 * The panel's content after a good read. The project copy is remembered only for the same design,
 * and `saved` is recomputed against it from what was just read.
 */
export function contentFromRead(
  previous: CanvasContent | undefined,
  read: DesignFile,
  isSaved: (savedTo: string | undefined, savedHash: string) => boolean,
): CanvasContent {
  const kept = previous?.path === read.path ? previous : undefined;
  const { savedTo, savedHash } = kept ?? {};
  return {
    path: read.path,
    draft: read.draft,
    html: read.html,
    ...(read.pages === undefined ? {} : { pages: read.pages }),
    ...(read.styles === undefined ? {} : { styles: read.styles }),
    ...(read.notes === undefined ? {} : { notes: read.notes }),
    ...(savedTo === undefined ? {} : { savedTo }),
    ...(savedHash === undefined ? {} : { savedHash, saved: isSaved(savedTo, savedHash) }),
  };
}

/** A failed read keeps the last text the panel showed and names what went wrong. */
export function contentWithProblem(previous: CanvasContent, problem: ReadProblem): CanvasContent {
  return { ...previous, problem: problem === 'not_html' ? 'missing' : problem };
}

/** C1 "Canvas": only a change of what the panel holds is worth a `panel.upsert`. */
export function isVisibleChange(previous: CanvasContent, next: CanvasContent): boolean {
  return (
    previous.html !== next.html ||
    previous.problem !== next.problem ||
    previous.saved !== next.saved ||
    !sameList(previous.pages, next.pages, (a, b) => a.file === b.file && a.html === b.html) ||
    !sameList(previous.styles, next.styles, (a, b) => a.file === b.file && a.css === b.css) ||
    !sameList(previous.notes, next.notes, (a, b) => a === b)
  );
}

function sameList<T>(a: T[] | undefined, b: T[] | undefined, same: (x: T, y: T) => boolean): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.length === b.length && a.every((item, i) => same(item, b[i] as T));
}
