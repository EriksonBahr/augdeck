import { createHash } from 'node:crypto';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { CanvasContent, CanvasProblem } from '@augdeck/shared';

/** Why a design file was not read; `not_html` is only ever the tool's, never a panel's. */
export type ReadProblem = CanvasProblem | 'not_html';

export interface DesignFile {
  path: string;
  draft: boolean;
  html: string;
  boards: number;
}

export type DesignRead = ({ ok: true } & DesignFile) | { ok: false; path: string; problem: ReadProblem; message: string };

const DESIGN_NAME = /\.html?$/i;
const BOARD_TAG = /<template\b[^>]*?\sdata-board(?=[\s=/>])/gi;
const BOARD_EXAMPLE = '<template data-board="home" data-title="Home">';

export function designPath(path: string, cwd: string): string {
  return resolve(cwd, path);
}

export function isDesignName(path: string): boolean {
  return DESIGN_NAME.test(path);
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

export function sha256(text: string | Buffer): string {
  return createHash('sha256').update(text).digest('hex');
}

/** C1 `canvas.save`: where a draft's project copy goes. */
export function saveTarget(path: string, cwd: string): string {
  return join(cwd, 'design', basename(path));
}

export function problemMessage(path: string, problem: ReadProblem): string {
  switch (problem) {
    case 'missing':
      return `${path} is not a readable file: write the design file first, then open it`;
    case 'not_html':
      return `${path} is not a design file: its name must end in .html or .htm`;
    case 'too_large':
      return `${path} is over 512 KB: split the boards across smaller design files`;
    case 'no_boards':
      return `${path} has no board: put each screen in ${BOARD_EXAMPLE}...</template>`;
  }
}

/**
 * The panel's content after a good read. The project copy is remembered only for the same file,
 * and `saved` is recomputed from the text just read.
 */
export function contentFromRead(previous: CanvasContent | undefined, read: DesignFile): CanvasContent {
  const kept = previous?.path === read.path ? previous : undefined;
  const { savedTo, savedHash } = kept ?? {};
  return {
    path: read.path,
    draft: read.draft,
    html: read.html,
    ...(savedTo === undefined ? {} : { savedTo }),
    ...(savedHash === undefined ? {} : { savedHash, saved: sha256(read.html) === savedHash }),
  };
}

/** A failed read keeps the last text the panel showed and names what went wrong. */
export function contentWithProblem(previous: CanvasContent, problem: ReadProblem): CanvasContent {
  return { ...previous, problem: problem === 'not_html' ? 'missing' : problem };
}

/** C1 "Canvas": only a change of text, problem or saved state is worth a `panel.upsert`. */
export function isVisibleChange(previous: CanvasContent, next: CanvasContent): boolean {
  return previous.html !== next.html || previous.problem !== next.problem || previous.saved !== next.saved;
}
