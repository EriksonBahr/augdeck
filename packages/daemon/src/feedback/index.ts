import type { DaemonContext, Disposable } from '../seams.js';
import { FeedbackReporter, type FeedbackOptions } from './reporter.js';

export interface FeedbackInput {
  kind: 'missing_component' | 'component_limitation' | 'tool_friction' | 'suggestion' | 'bug';
  summary: string;
  detailsMd?: string;
  wantedShape?: unknown;
  /** C3 4.3.0: the operator asked for this report; the focused viewer opens its issue. */
  open?: boolean;
}

/** `opening`: `feedback.open` was sent, which says nothing about a browser. */
export type FeedbackResult = { ok: true; id: string; opening?: true } | { ok: false; error: string };

export interface FeedbackSink extends Disposable {
  file(sid: string, input: FeedbackInput): Promise<FeedbackResult>;
  /** Auto-report path (kind `other` panels): shape only, never values. */
  fileAuto(sid: string, summary: string, wantedShape: unknown): void;
}

export { readIssuesTarget } from './config.js';
export type { IssuesTarget } from './config.js';
export { issueLinks, MODEL_NOTE, TRUNCATED } from './links.js';
export type { IssueLinks } from './links.js';
export { buildOrigin, cwdHash, repoBasename, CONTRACT_VERSIONS, UNKNOWN } from './origin.js';
export type { FeedbackOrigin } from './origin.js';
export { redact, redactDeep, REDACTED } from './redact.js';
export { buildReport, feedbackId, feedbackInputSchema, normalizeSummary, REPORT_VERSION } from './report.js';
export type { FeedbackReport } from './report.js';
export { FeedbackReporter } from './reporter.js';
export type { FeedbackOptions } from './reporter.js';
export { canonicalJson, shapeHash, shapeOf } from './shape.js';
export { FeedbackStore, FEEDBACK_TABLE_SQL, openFeedbackDb } from './store.js';
export type { FeedbackOutcome, PendingReport } from './store.js';

const DEAD = 'feedback reporter failed to start';

let current: FeedbackSink | null = null;

/** Seam: `server.ts` starts it, `mcp/tools.ts` reaches it through `currentFeedback()`. */
export function attachFeedback(ctx: DaemonContext): FeedbackSink {
  let reporter: FeedbackReporter;
  try {
    reporter = startFeedback(ctx);
  } catch (err) {
    ctx.log.error({ err }, DEAD);
    current = {
      file: async () => ({ ok: false, error: DEAD }),
      fileAuto: () => undefined,
      close: () => undefined,
    };
    return current;
  }
  const sink: FeedbackSink = {
    file: (sid, input) => reporter.file(sid, input),
    fileAuto: (sid, summary, wantedShape) => reporter.fileAuto(sid, summary, wantedShape),
    close: () => {
      if (current === sink) current = null;
      reporter.close();
    },
  };
  current = sink;
  return sink;
}

/** Same reporter, with the home, host and clock a test can replace. */
export function startFeedback(ctx: DaemonContext, options: FeedbackOptions = {}): FeedbackReporter {
  return new FeedbackReporter(ctx, options);
}

export function currentFeedback(): FeedbackSink | null {
  return current;
}
