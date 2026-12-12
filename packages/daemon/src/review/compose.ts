import type { DiffComment, DiffReview, PanelContent, ReviewDraft } from '@augdeck/shared';

type DiffContent = PanelContent['diff'];

export interface ComposedReview {
  /** Plain text, control characters already removed; empty when `ids` is. */
  message: string;
  /** What the message carries, in its order: these join `sent`. */
  ids: string[];
}

interface Item {
  id: string;
  path: string;
  line: number;
  side: 'new' | 'old';
  body: string;
  agent: boolean;
}

const EMPTY_REVIEW: DiffReview = { drafts: [], dismissed: [], sent: [] };

/** Every control character but tab and newline: C0, DEL and C1. */
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

const CLOSING = 'Ask the operator whether to fix these in the code or post them as review comments, then do it.';
const CLOSING_GIT = "These are on the working tree's diff. Ask the operator whether to fix them now.";

/** C1 "Review": the message `review.send` pastes, and the ids it carries. */
export function composeReview(title: string, content: DiffContent): ComposedReview {
  const review = content.review ?? EMPTY_REVIEW;
  const done = new Set([...review.dismissed, ...review.sent]);
  const items = [
    ...(content.comments ?? []).filter((c) => !done.has(c.id)).map(fromComment),
    ...review.drafts.filter((d) => !review.sent.includes(d.id)).map(fromDraft),
  ];
  if (items.length === 0) return { message: '', ids: [] };

  const order = fileOrder(content);
  const rank = (item: Item): number => order.get(item.path) ?? order.size;
  // Files outside the diff go last, grouped by path. Stable: on one line the agent's come first.
  items.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (rank(a) === order.size ? a.path.localeCompare(b.path) : 0) ||
      a.line - b.line ||
      Number(b.agent) - Number(a.agent),
  );

  const lines = items.map((item, i) => {
    const where = `${item.path}:${item.line}${item.side === 'old' ? ' (old)' : ''}`;
    const who = item.agent ? '[yours, kept by the operator]' : '[operator]';
    const prefix = `${i + 1}. `;
    const body = item.body.replace(/\r\n?/g, '\n').split('\n').join(`\n${' '.repeat(prefix.length)}`);
    return `${prefix}${where} ${who} ${body}`;
  });
  const closing = 'source' in content && content.source?.kind === 'git' ? CLOSING_GIT : CLOSING;
  const message = [`Review comments on "${title}" (${items.length}):`, '', ...lines, '', closing].join('\n');
  return { message: message.replace(CONTROL, ''), ids: items.map((item) => item.id) };
}

function fromComment(comment: DiffComment): Item {
  return { ...comment, side: comment.side ?? 'new', agent: true };
}

function fromDraft(draft: ReviewDraft): Item {
  return { id: draft.id, path: draft.path, line: draft.line, side: draft.side, body: draft.body, agent: false };
}

/** Each path's position in the diff; a rename answers to both of its names. */
function fileOrder(content: DiffContent): Map<string, number> {
  const order = new Map<string, number>();
  const add = (path: string | null): void => {
    if (path !== null && !order.has(path)) order.set(path, order.size);
  };
  if ('files' in content) {
    for (const file of content.files) {
      add(file.path);
      add(file.oldPath ?? null);
    }
    return order;
  }
  const lines = content.unified.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] as string;
    const git = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (git !== null) {
      add(git[2] ?? null);
      add(git[1] ?? null);
    } else if (line.startsWith('--- ') && (lines[i + 1] ?? '').startsWith('+++ ')) {
      add(headerPath((lines[i + 1] as string).slice(4)));
      add(headerPath(line.slice(4)));
    }
  }
  return order;
}

function headerPath(raw: string): string | null {
  const value = raw.split('\t')[0] ?? raw;
  if (value === '/dev/null') return null;
  const unquoted = value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
  return /^[ab]\//.test(unquoted) ? unquoted.slice(2) : unquoted;
}
