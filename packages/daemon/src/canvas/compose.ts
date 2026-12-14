import type { CanvasComment, CanvasContent } from '@augdeck/shared';
import { stripControl } from '../composer/index.js';
import { shownPath } from './rules.js';

const CLOSING = 'Edit the file to address these; the canvas follows your edits.';
const OPENING_TEMPLATE = /<template\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

/**
 * C1 "Canvas": the one message `canvas.send` pastes, control characters removed. `canvas` is the
 * panel's content: each board is named with the line of its opening tag in the text it holds.
 */
export function composeCanvasComments(
  canvas: Pick<CanvasContent, 'path' | 'html'>,
  cwd: string,
  comments: CanvasComment[],
): string {
  const lines = boardLines(canvas.html);
  const items = comments.map((comment, i) => {
    const prefix = `${i + 1}. `;
    const indent = ' '.repeat(prefix.length);
    const body = comment.body.replace(/\r\n?/g, '\n').split('\n').map((line) => `${indent}${line}`);
    return [`${prefix}${heading(comment, lines.get(comment.board))}`, ...body].join('\n');
  });
  const message = [`Canvas comments on ${shownPath(canvas.path, cwd)} (${comments.length}):`, '', ...items, '', CLOSING];
  return stripControl(message.join('\n'));
}

function heading(comment: CanvasComment, line: number | undefined): string {
  let text = `board "${comment.board}"${line === undefined ? '' : ` (line ${line})`}, `;
  if (comment.target === undefined) {
    text += 'whole board';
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
    const board = boardOf(match[1] ?? '');
    if (board !== undefined && !lines.has(board)) lines.set(board, line);
  }
  return lines;
}

function boardOf(attributes: string): string | undefined {
  for (const [, name, double, single, bare] of attributes.matchAll(ATTRIBUTE)) {
    if (name?.toLowerCase() === 'data-board') return double ?? single ?? bare ?? '';
  }
  return undefined;
}

/** The heading is one line: what the viewer picked may carry newlines of its own. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
