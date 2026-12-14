import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { FeedbackOrigin } from './origin.js';
import { redact, redactDeep } from './redact.js';

export const REPORT_VERSION = 1;
/** Enough to make a collision improbable, short enough to read in a filename. */
export const ID_CHARS = 16;

export const feedbackKinds = [
  'missing_component',
  'component_limitation',
  'tool_friction',
  'suggestion',
  'bug',
] as const;

export const feedbackInputSchema = z.object({
  kind: z.enum(feedbackKinds),
  summary: z.string().min(1).max(200),
  detailsMd: z.string().max(2000).optional(),
  wantedShape: z.unknown().optional(),
  open: z.boolean().optional(),
});

export type ParsedFeedbackInput = z.infer<typeof feedbackInputSchema>;

export interface FeedbackReport {
  version: number;
  id: string;
  kind: (typeof feedbackKinds)[number];
  summary: string;
  detailsMd?: string;
  wantedShape?: unknown;
  origin: FeedbackOrigin;
}

/** Two operators wording the same gap differently must still land on the same id. */
export function normalizeSummary(summary: string): string {
  return summary
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    .trim();
}

/** C3: `sha256(kind + normalized summary)`, truncated. Deterministic across machines. */
export function feedbackId(kind: string, summary: string): string {
  return createHash('sha256')
    .update(`${kind}\n${normalizeSummary(summary)}`)
    .digest('hex')
    .slice(0, ID_CHARS);
}

/** Redaction runs before the id, so the id of a report is the id of what was stored. */
export function buildReport(input: ParsedFeedbackInput, origin: FeedbackOrigin): FeedbackReport {
  const summary = redact(input.summary);
  return {
    version: REPORT_VERSION,
    id: feedbackId(input.kind, summary),
    kind: input.kind,
    summary,
    ...(input.detailsMd === undefined ? {} : { detailsMd: redact(input.detailsMd) }),
    ...(input.wantedShape === undefined ? {} : { wantedShape: redactDeep(input.wantedShape) }),
    origin,
  };
}
