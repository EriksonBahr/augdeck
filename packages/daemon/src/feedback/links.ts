import { FEEDBACK_ISSUE_URL_MAX } from '@augdeck/shared';
import type { FeedbackReport } from './report.js';

export const TRUNCATED = '… (truncated)';
export const MODEL_NOTE =
  'Written by the model in an AugDeck session and reviewed by the operator before posting.';

export interface IssueLinks {
  issueUrl: string;
  searchUrl: string;
}

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * F35: the prefilled GitHub issue for a report, and the search for its id. The public text is a
 * subset of the stored report: nothing from `origin` that names the machine, the project or the
 * session (`host`, `repoBasename`, `cwdHash`, `sid`, `claudeSessionId`) is ever read here.
 * Past `max` encoded characters the wanted shape gives way first, then the details; the title,
 * the environment and the id line are never cut.
 */
export function issueLinks(
  report: FeedbackReport,
  repo: string,
  max: number = FEEDBACK_ISSUE_URL_MAX,
): IssueLinks {
  const base = `https://github.com/${repo}/issues`;
  const title = encodeURIComponent(wellFormed(`[${report.kind}] ${report.summary}`));
  const tail = `${environment(report)}\n\n---\n${MODEL_NOTE}\nReport id: ${report.id}`;
  const details = wellFormed(report.detailsMd?.trim() ?? '');
  const shape = report.wantedShape === undefined ? null : wellFormed(shapeJson(report.wantedShape));

  const render = (detailsText: string, shapeText: string | null): string =>
    `${base}/new?title=${title}&body=${encodeURIComponent(body(detailsText, shapeText, tail))}`;

  let shapeText = shape;
  let issueUrl = render(details, shapeText);
  if (issueUrl.length > max && shape !== null) {
    shapeText = fit(shape, (cut) => render(details, cut), max);
    issueUrl = render(details, shapeText);
  }
  if (issueUrl.length > max && details.length > 0) {
    issueUrl = render(fit(details, (cut) => render(cut, shapeText), max), shapeText);
  }

  return { issueUrl, searchUrl: `${base}?q=${encodeURIComponent(`is:issue ${report.id}`)}` };
}

function body(details: string, shape: string | null, tail: string): string {
  const parts: string[] = [];
  if (details.length > 0) parts.push(details);
  if (shape !== null) parts.push(`### Wanted shape\n\n${fenced(shape)}`);
  parts.push(tail);
  return parts.join('\n\n');
}

function environment(report: FeedbackReport): string {
  const origin = (report.origin ?? {}) as Partial<FeedbackReport['origin']>;
  const contracts = Object.entries(origin.contracts ?? {})
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, version]) => `${name} ${String(version)}`)
    .join(', ');
  return [
    '### Environment',
    '',
    `- Kind: ${report.kind}`,
    `- AugDeck: ${text(origin.augdeckVersion)}`,
    `- Claude Code: ${text(origin.claudeVersion)}`,
    `- OS: ${text(origin.os)}`,
    `- Arch: ${text(origin.arch)}`,
    `- Contracts: ${contracts.length === 0 ? 'unknown' : contracts}`,
  ].join('\n');
}

/** The longest whole-grapheme prefix, plus the marker, whose rendering still fits. */
function fit(full: string, render: (cut: string) => string, max: number): string {
  const pieces = Array.from(graphemes.segment(full), (piece) => piece.segment);
  const cut = (count: number): string =>
    count === 0 ? TRUNCATED : `${pieces.slice(0, count).join('')}\n${TRUNCATED}`;
  let lo = 0;
  let hi = pieces.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (render(cut(mid)).length <= max) lo = mid;
    else hi = mid - 1;
  }
  return cut(lo);
}

/** A fence longer than any backtick run inside, so the shape can never close it early. */
function fenced(json: string): string {
  let longest = 0;
  for (const run of json.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}json\n${json}\n${fence}`;
}

function shapeJson(shape: unknown): string {
  try {
    return JSON.stringify(shape, null, 2) ?? 'null';
  } catch {
    return 'null';
  }
}

function text(value: unknown): string {
  return typeof value === 'string' && value.length > 0 ? value : 'unknown';
}

/** `encodeURIComponent` throws on a lone surrogate; the model's text may carry one. */
function wellFormed(value: string): string {
  return value.replace(LONE_SURROGATE, '�');
}
