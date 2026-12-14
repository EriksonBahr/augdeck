import { readdirSync, readFileSync, realpathSync, statSync, type Dirent } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  CANVAS_BOARDS_MAX,
  CANVAS_DESIGN_MAX_BYTES,
  CANVAS_DESIGNS_MAX,
  CANVAS_MAX_BYTES,
  CANVAS_STYLE_MAX_BYTES,
  CANVAS_STYLES_MAX,
  type CanvasContent,
  type CanvasDesign,
  type CanvasPage,
  type CanvasStyle,
} from '@augdeck/shared';
import {
  capNotes,
  countBoards,
  designPath,
  documentsOf,
  isDesignName,
  isInside,
  isPage,
  isSavedFile,
  PAGE_FILE_MAX,
  pageNote,
  problemMessage,
  STYLE_FILE_MAX,
  styleFile,
  styleNote,
  stylesheetHrefs,
  type DesignRead,
  type ReadProblem,
  type StyleFailure,
} from './rules.js';

const DESIGN_NAME_MAX = 120;

type Documents =
  | { ok: true; html: string; pages?: CanvasPage[]; boards: number; bytes: number; notes: string[] }
  | { ok: false; problem: ReadProblem };

/**
 * C1 "Canvas": `path` with symbolic links resolved, so two spellings of one file compare equal.
 * The part that does not exist yet is kept as written. Never throws.
 */
export function realPath(path: string): string {
  const absolute = resolve(path);
  try {
    return realpathSync.native(absolute);
  } catch {
    const parent = dirname(absolute);
    return parent === absolute ? absolute : join(realPath(parent), basename(absolute));
  }
}

/** C3 "Design file", "Design folder", "Stylesheets by link": the only place a design is read. Never throws. */
export function readDesign(path: string, cwd: string): DesignRead {
  const resolved = realPath(designPath(path, cwd));
  const root = realPath(cwd);
  const folder = isFolder(resolved);
  const refuse = (problem: ReadProblem, withStyles = false): DesignRead => ({
    ok: false,
    path: resolved,
    problem,
    message: problemMessage(resolved, problem, folder, withStyles),
  });
  const read = folder ? readPages(resolved) : readFile(resolved);
  if (!read.ok) return refuse(read.problem);
  const linked = readStyles(documentsOf({ path: resolved, ...read }), root);
  if (read.bytes + linked.bytes > CANVAS_DESIGN_MAX_BYTES) return refuse('too_large', true);
  const notes = capNotes([...read.notes, ...linked.notes]);
  return {
    ok: true,
    path: resolved,
    draft: resolved !== root && !isInside(root, resolved),
    html: read.html,
    boards: read.boards,
    ...(read.pages === undefined ? {} : { pages: read.pages }),
    ...(linked.styles.length === 0 ? {} : { styles: linked.styles }),
    ...(notes.length === 0 ? {} : { notes }),
  };
}

/** C2 2.2.0: every stylesheet the design links, resolved, whether it was read or not. */
export function linkedStyles(design: Pick<CanvasContent, 'path' | 'html' | 'pages'>): string[] {
  const { folder, pages } = documentsOf(design);
  return pages.flatMap((page) =>
    stylesheetHrefs(page.html).flatMap((href) => {
      const file = styleFile(page.file, href);
      return file === null ? [] : [realPath(resolve(folder, file))];
    }),
  );
}

/** C1 `canvas.save` (3.4.0): the files a draft folder's copy holds, by path relative to it; null when unreadable. */
export function readDraftFiles(folder: string): Map<string, Buffer> | null {
  const files = folderFiles(folder);
  if (files === null) return null;
  const read = new Map<string, Buffer>();
  for (const file of files.filter(isSavedFile)) {
    try {
      read.set(file, readFileSync(join(folder, file)));
    } catch {
      // Gone since the listing: not part of the copy.
    }
  }
  return read;
}

/** C1 `canvas.list` (3.4.0): the direct children of `<cwd>/design` that are designs, by name. Never throws. */
export function listDesigns(cwd: string): CanvasDesign[] {
  const designs = realPath(join(cwd, 'design'));
  const found: CanvasDesign[] = [];
  for (const { name, folder } of entriesOf(designs) ?? []) {
    if (found.length === CANVAS_DESIGNS_MAX) break;
    const path = join(designs, name);
    if (name.length > DESIGN_NAME_MAX || dirname(realPath(path)) !== designs) continue;
    const isDesign = folder ? (folderFiles(path) ?? []).some(isPage) : isDesignName(name);
    if (isDesign) found.push({ name, path: `design/${name}`, folder });
  }
  return found;
}

/** C1 `canvas.open` (3.4.0): `path` resolved, when it is a direct child of `<cwd>/design`; else null. */
export function designChild(path: string, cwd: string): string | null {
  const resolved = realPath(designPath(path, cwd));
  return dirname(resolved) === realPath(join(cwd, 'design')) ? resolved : null;
}

function readFile(path: string): Documents {
  if (!isDesignName(path)) return { ok: false, problem: 'not_html' };
  const read = readText(path, CANVAS_MAX_BYTES);
  if ('problem' in read) return { ok: false, problem: read.problem };
  const boards = countBoards(read.text);
  if (boards === 0) return { ok: false, problem: 'no_boards' };
  return { ok: true, html: read.text, boards, bytes: Buffer.byteLength(read.text), notes: [] };
}

/** C3 "Design folder": pages in show order, up to 24, together within 1 MB. */
function readPages(folder: string): Documents {
  const files = folderFiles(folder);
  if (files === null) return { ok: false, problem: 'missing' };
  const all = files.filter(isPage);
  const notes = all.slice(CANVAS_BOARDS_MAX).map((file) => pageNote(file, 'count'));
  const pages: CanvasPage[] = [];
  let bytes = 0;
  for (const file of all.slice(0, CANVAS_BOARDS_MAX)) {
    if (file.length > PAGE_FILE_MAX) {
      notes.push(pageNote(file, 'long'));
      continue;
    }
    const read = readText(join(folder, file), CANVAS_DESIGN_MAX_BYTES - bytes);
    if ('problem' in read && read.problem === 'too_large') return { ok: false, problem: 'too_large' };
    if ('problem' in read) {
      notes.push(pageNote(file, 'unreadable'));
      continue;
    }
    bytes += Buffer.byteLength(read.text);
    pages.push({ file, html: read.text });
  }
  if (pages.length === 0) return { ok: false, problem: 'no_boards' };
  return { ok: true, html: '', pages, boards: pages.length, bytes, notes };
}

/** C3 "Stylesheets by link": each linked stylesheet read once per design; a failure is a note. */
function readStyles({ folder, pages }: { folder: string; pages: CanvasPage[] }, root: string) {
  const styles: CanvasStyle[] = [];
  const notes: string[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  for (const page of pages) {
    for (const href of stylesheetHrefs(page.html)) {
      const file = styleFile(page.file, href);
      if (seen.has(file ?? href)) continue;
      seen.add(file ?? href);
      const style = file === null ? 'not_relative' : readStyle(folder, root, file, styles.length);
      if (typeof style === 'string') {
        notes.push(styleNote(file ?? href, style));
        continue;
      }
      bytes += Buffer.byteLength(style.css);
      styles.push(style);
    }
  }
  return { styles, notes, bytes };
}

function readStyle(folder: string, root: string, file: string, count: number): CanvasStyle | StyleFailure {
  if (file.length > STYLE_FILE_MAX) return 'long';
  if (count >= CANVAS_STYLES_MAX) return 'count';
  const target = realPath(resolve(folder, file));
  if (!isInside(folder, target) && !isInside(root, target)) return 'outside';
  const read = readText(target, CANVAS_STYLE_MAX_BYTES);
  if ('problem' in read) return read.problem === 'missing' ? 'unreadable' : 'too_large';
  return { file, css: read.text };
}

/** A regular file's text within `max` bytes. Never throws. */
function readText(path: string, max: number): { text: string } | { problem: 'missing' | 'too_large' } {
  let text: string;
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return { problem: 'missing' };
    if (stat.size > max) return { problem: 'too_large' };
    text = readFileSync(path, 'utf8');
  } catch {
    return { problem: 'missing' };
  }
  // The file may have grown between the stat and the read.
  return Buffer.byteLength(text) > max ? { problem: 'too_large' } : { text };
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Files directly in `folder` and directly in its subfolders, `/`-separated, in C3 show order. */
function folderFiles(folder: string): string[] | null {
  const top = entriesOf(folder);
  if (top === null) return null;
  const files = top.filter((entry) => !entry.folder).map((entry) => entry.name);
  for (const section of top.filter((entry) => entry.folder)) {
    for (const entry of entriesOf(join(folder, section.name)) ?? []) {
      if (!entry.folder) files.push(`${section.name}/${entry.name}`);
    }
  }
  return files;
}

/** Regular files and folders, links followed, by name in plain character order. Never throws. */
function entriesOf(dir: string): Array<{ name: string; folder: boolean }> | null {
  let dirents: Dirent[];
  try {
    dirents = readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  const entries: Array<{ name: string; folder: boolean }> = [];
  for (const dirent of dirents) {
    let file = dirent.isFile();
    let folder = dirent.isDirectory();
    if (dirent.isSymbolicLink()) {
      try {
        const stat = statSync(join(dir, dirent.name));
        file = stat.isFile();
        folder = stat.isDirectory();
      } catch {
        continue;
      }
    }
    if (file || folder) entries.push({ name: dirent.name, folder });
  }
  return entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
