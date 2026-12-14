import { hostname } from 'node:os';
import type { Database as Db } from 'better-sqlite3';
import {
  augdeckHome,
  FEEDBACK_HELLO_MAX,
  feedbackItemSchema,
  type ClientData,
  type FeedbackItem,
} from '@augdeck/shared';
import type { BusClient, DaemonContext } from '../seams.js';
import { readIssuesTarget } from './config.js';
import type { FeedbackInput, FeedbackResult, FeedbackSink } from './index.js';
import { issueLinks } from './links.js';
import { buildOrigin, probeClaudeVersion, UNKNOWN } from './origin.js';
import { buildReport, feedbackInputSchema } from './report.js';
import { shapeHash, shapeOf } from './shape.js';
import { FeedbackStore, openFeedbackDb, type PendingReport } from './store.js';

export interface FeedbackOptions {
  home?: string;
  host?: string;
  now?: () => number;
  claudeVersion?: string;
}

/**
 * Files what the model reports about the augdeck itself and offers each report to the viewers,
 * who open it as a prefilled GitHub issue or dismiss it (F35). Nothing leaves the machine from
 * here. Nothing here may throw or block a tool call: a broken outbox answers with an error result.
 */
export class FeedbackReporter implements FeedbackSink {
  private readonly home: string;
  private readonly host: string;
  private readonly now: () => number;
  private readonly db: Db | null = null;
  private readonly store: FeedbackStore | null = null;
  private readonly failure: string | null = null;
  private claudeVersion: Promise<string> | null = null;
  private closed = false;

  constructor(
    private readonly ctx: DaemonContext,
    options: FeedbackOptions = {},
  ) {
    this.home = options.home ?? augdeckHome();
    this.host = options.host ?? hostname();
    this.now = options.now ?? Date.now;
    if (options.claudeVersion !== undefined) this.claudeVersion = Promise.resolve(options.claudeVersion);

    try {
      this.db = openFeedbackDb(this.home);
      this.store = new FeedbackStore(this.db);
    } catch (err) {
      this.failure = `feedback outbox unavailable: ${text(err)}`;
      ctx.log.error({ err, home: this.home }, 'feedback outbox disabled');
    }

    ctx.bus.snapshotProvider('feedback', () => this.offered());
    ctx.bus.handle('feedback.resolve', (data, client) =>
      this.resolve(data as ClientData['feedback.resolve'], client),
    );
  }

  async file(sid: string, input: FeedbackInput): Promise<FeedbackResult> {
    const parsed = feedbackInputSchema.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue?.path.join('.') ?? 'input';
      return { ok: false, error: `invalid feedback ${where}: ${issue?.message ?? 'unreadable'}` };
    }
    if (this.store === null) return { ok: false, error: this.failure ?? 'feedback outbox unavailable' };

    const ts = this.now();
    const session = this.ctx.registry.get(sid);
    const report = buildReport(
      parsed.data,
      buildOrigin({
        sid,
        cwd: session?.cwd ?? '',
        ...(session?.claudeSessionId === undefined ? {} : { claudeSessionId: session.claudeSessionId }),
        augdeckVersion: this.ctx.version,
        claudeVersion: await this.resolveClaudeVersion(),
        ts,
        host: this.host,
      }),
    );

    const filed: PendingReport = { id: report.id, report, createdAt: ts };
    const open = parsed.data.open === true;
    let inserted: boolean;
    let row = filed;
    try {
      inserted = this.store.insert(report, ts);
      // A repeat opens the report as stored, which is the one the viewers list.
      if (!inserted && open) row = this.store.find(report.id) ?? filed;
    } catch (err) {
      this.ctx.log.error({ err, id: report.id }, 'feedback outbox write failed');
      return { ok: false, error: `feedback outbox write failed: ${text(err)}` };
    }
    if (inserted) this.offer('feedback.upsert', row);
    if (open && this.offer('feedback.open', row)) return { ok: true, id: report.id, opening: true };
    return { ok: true, id: report.id };
  }

  /** Shape-only auto report: the summary carries the shape hash, so N alike panels file one. */
  fileAuto(sid: string, summary: string, wantedShape: unknown): void {
    const shape = shapeOf(wantedShape);
    void this.file(sid, {
      kind: 'missing_component',
      summary: `${summary.slice(0, 170)} [shape ${shapeHash(shape)}]`,
      wantedShape: shape,
    }).catch((err: unknown) => this.ctx.log.warn({ err }, 'auto feedback failed'));
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.db?.close();
    } catch (err) {
      this.ctx.log.warn({ err }, 'closing the feedback outbox failed');
    }
  }

  /** `hello.feedback`: the newest pending reports, or none while `feedback.issues` is `false`. */
  private offered(): FeedbackItem[] {
    if (this.store === null || this.closed) return [];
    const repo = readIssuesTarget(this.home, this.ctx.log);
    if (repo === null) return [];
    const items: FeedbackItem[] = [];
    for (const row of this.store.pending(FEEDBACK_HELLO_MAX)) {
      const item = this.item(row, repo);
      if (item !== null) items.push(item);
    }
    return items;
  }

  /** `false`: nothing published, because `feedback.issues` is `false` or the item is unusable. */
  private offer(t: 'feedback.upsert' | 'feedback.open', row: PendingReport): boolean {
    const repo = readIssuesTarget(this.home, this.ctx.log);
    if (repo === null) return false;
    const item = this.item(row, repo);
    if (item === null) return false;
    this.ctx.bus.publish(t, { item });
    return true;
  }

  /** Validated here: one unusable item must not cost the viewer the rest of its `hello`. */
  private item(row: PendingReport, repo: string): FeedbackItem | null {
    try {
      const parsed = feedbackItemSchema.safeParse({
        id: row.id,
        kind: row.report.kind,
        summary: row.report.summary,
        createdAt: row.createdAt,
        ...issueLinks(row.report, repo),
      });
      if (parsed.success) return parsed.data;
      this.ctx.log.warn({ id: row.id, issues: parsed.error.issues }, 'feedback report not offered');
    } catch (err) {
      this.ctx.log.warn({ err, id: row.id }, 'feedback report not offered');
    }
    return null;
  }

  private resolve(data: ClientData['feedback.resolve'], client: BusClient): void {
    const store = this.closed ? null : this.store;
    if (store === null || !store.resolve(data.id, data.outcome, this.now())) {
      this.ctx.bus.sendTo(client, 'error', {
        code: 'unknown_feedback',
        msg: `no pending feedback report ${data.id}`,
      });
      return;
    }
    this.ctx.log.info({ id: data.id, outcome: data.outcome }, 'feedback report resolved');
    this.ctx.bus.publish('feedback.removed', { id: data.id });
  }

  private resolveClaudeVersion(): Promise<string> {
    this.claudeVersion ??= probeClaudeVersion().catch(() => UNKNOWN);
    return this.claudeVersion;
  }
}

function text(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
