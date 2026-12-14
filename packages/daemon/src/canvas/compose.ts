import type { CanvasComment, CanvasContent } from '@augdeck/shared';
import { stripControl } from '../composer/index.js';
import { attributesOf, shownPath } from './rules.js';

const CLOSING_FILE = 'Edit the file to address these; the canvas follows your edits.';
const CLOSING_PAGES = 'Edit the pages to address these; the canvas follows your edits.';
const OPENING_TEMPLATE = /<template\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;

/**
 * C1 "Canvas": the one message `canvas.send` pastes, control characters removed. `canvas` is the
 * panel's content: a file's board is named with the line of its opening tag in the text it holds,
 * a folder's page by its file alone.
 */
export function composeCanvasComments(
  canvas: Pick<CanvasContent, 'path' | 'html' | 'pages'>,
  cwd: string,
  comments: CanvasComment[],
): string {
  const folder = canvas.pages !== undefined;
  const lines = folder ? new Map<string, number>() : boardLines(canvas.html);
  const items = comments.map((comment, i) => {
    const prefix = `${i + 1}. `;
    const indent = ' '.repeat(prefix.length);
    const body = comment.body.replace(/\r\n?/g, '\n').split('\n').map((line) => `${indent}${line}`);
    return [`${prefix}${heading(comment, folder ? 'page' : 'board', lines.get(comment.board))}`, ...body].join('\n');
  });
  const closing = folder ? CLOSING_PAGES : CLOSING_FILE;
  const message = [`Canvas comments on ${shownPath(canvas.path, cwd)} (${comments.length}):`, '', ...items, '', closing];
  return stripControl(message.join('\n'));
}

function heading(comment: CanvasComment, kind: 'board' | 'page', line: number | undefined): string {
  let text = `${kind} "${oneLine(comment.board)}"${line === undefined ? '' : ` (line ${line})`}, `;
  if (comment.target === undefined) {
    text += `whole ${kind}`;
  } else {
    const picked = oneLine(comment.target.text ?? '');
    text += `${oneLine(comment.target.tag)}${picked === '' ? '' : ` "${picked}"`}`;
  }
  const knobs = Object.entries(comment.knobs ?? {}).map(([name, value]) => `${name}=${oneLine(value)}`);
  if (knobs.length > 0) text += ` [${knobs.join(', ')}]`;
  const trail = (comment.trail ?? []).map(oneLine).filter((step) => step !== '');
  if (trail.length > 0) text += ` after: ${trail.join(' > ')}`;
  return text;
}

/** The 1-based line each board's opening `<template>` tag starts on; a repeated id keeps the first. */
function boardLines(html: string): Map<string, number> {
  const lines = new Map<string, number>();
  let line = 1;
  let at = 0;
  for (const match of html.matchAll(OPENING_TEMPLATE)) {
    for (; at < match.index; at++) if (html.charCodeAt(at) === 10) line++;
    const board = attributesOf(match[1] ?? '').get('data-board');
    if (board !== undefined && !lines.has(board)) lines.set(board, line);
  }
  return lines;
}

/** The heading is one line: what the viewer picked may carry newlines of its own. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
