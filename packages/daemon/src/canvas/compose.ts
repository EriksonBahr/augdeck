import type { CanvasComment } from '@augdeck/shared';
import { stripControl } from '../composer/index.js';
import { shownPath } from './rules.js';

const CLOSING = 'Edit the file to address these; the canvas follows your edits.';

/** C1 "Canvas": the one message `canvas.send` pastes, control characters removed. */
export function composeCanvasComments(path: string, cwd: string, comments: CanvasComment[]): string {
  const items = comments.map((comment, i) => {
    const prefix = `${i + 1}. `;
    const indent = ' '.repeat(prefix.length);
    const body = comment.body.replace(/\r\n?/g, '\n').split('\n').map((line) => `${indent}${line}`);
    return [`${prefix}${heading(comment)}`, ...body].join('\n');
  });
  const message = [`Canvas comments on ${shownPath(path, cwd)} (${comments.length}):`, '', ...items, '', CLOSING];
  return stripControl(message.join('\n'));
}

function heading(comment: CanvasComment): string {
  let line = `board "${comment.board}"`;
  if (comment.target === undefined) {
    line += ' (whole board)';
  } else {
    const text = oneLine(comment.target.text ?? '');
    line += `, ${oneLine(comment.target.tag)}${text === '' ? '' : ` "${text}"`}`;
  }
  const knobs = Object.entries(comment.knobs ?? {}).map(([name, value]) => `${name}=${oneLine(value)}`);
  if (knobs.length > 0) line += ` [${knobs.join(', ')}]`;
  const trail = (comment.trail ?? []).map(oneLine).filter((step) => step !== '');
  if (trail.length > 0) line += ` after: ${trail.join(' > ')}`;
  return line;
}

/** The heading is one line: what the viewer picked may carry newlines of its own. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
