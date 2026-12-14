import type { Database as Db, Statement } from 'better-sqlite3';
import { homePaths } from '@augdeck/shared';
import { log } from '../log.js';
import { openDatabase } from '../db/index.js';
import type { FeedbackReport } from './report.js';

/**
 * C5 migration 003. `packages/daemon/src/db/migrations` belongs to F12, so the outbox creates
 * its own table; the statement is the migration verbatim plus `IF NOT EXISTS`, which is also
 * what makes the two orders of arrival (migration first, outbox first) equivalent.
 */
export const FEEDBACK_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY, report_json TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL, synced_at INTEGER
);
`;

/** C5 2.5.0. Rows an older build marked `synced` match none of these and are never touched. */
export type FeedbackOutcome = 'opened' | 'dismissed';

export interface PendingReport {
  id: string;
  report: FeedbackReport;
  createdAt: number;
}

interface FeedbackRow {
  id: string;
  report_json: string;
  created_at: number;
}

/** C5 `feedback`: append-only outbox, single writer (the daemon), dedup by the C3 id. */
export class FeedbackStore {
  private readonly insertStmt: Statement;
  private readonly pendingStmt: Statement;
  private readonly findStmt: Statement;
  private readonly resolveStmt: Statement;

  constructor(db: Db) {
    db.exec(FEEDBACK_TABLE_SQL);
    this.insertStmt = db.prepare(`
      INSERT OR IGNORE INTO feedback (id, report_json, status, created_at, synced_at)
      VALUES (@id, @report_json, 'pending', @created_at, NULL)
    `);
    this.pendingStmt = db.prepare(`
      SELECT id, report_json, created_at FROM feedback
      WHERE status = 'pending' ORDER BY created_at DESC, id DESC LIMIT ?
    `);
    this.findStmt = db.prepare('SELECT id, report_json, created_at FROM feedback WHERE id = ?');
    this.resolveStmt = db.prepare(
      "UPDATE feedback SET status = ?, synced_at = ? WHERE id = ? AND status = 'pending'",
    );
  }

  /** `false` = this id was already filed; the caller still answers with the same id. */
  insert(report: FeedbackReport, createdAt: number): boolean {
    const info = this.insertStmt.run({
      id: report.id,
      report_json: JSON.stringify(report),
      created_at: createdAt,
    });
    return info.changes > 0;
  }

  /** Newest first. */
  pending(limit: number): PendingReport[] {
    const reports: PendingReport[] = [];
    for (const row of this.pendingStmt.all(limit) as FeedbackRow[]) {
      const read = readRow(row);
      if (read !== null) reports.push(read);
    }
    return reports;
  }

  /** The stored report, whatever its status; `null` when unknown or unreadable. */
  find(id: string): PendingReport | null {
    const row = this.findStmt.get(id) as FeedbackRow | undefined;
    return row === undefined ? null : readRow(row);
  }

  /** `false` = no pending row with this id: unknown, or already opened or dismissed. */
  resolve(id: string, outcome: FeedbackOutcome, at: number): boolean {
    return this.resolveStmt.run(outcome, at, id).changes > 0;
  }
}

function readRow(row: FeedbackRow): PendingReport | null {
  try {
    return {
      id: row.id,
      report: JSON.parse(row.report_json) as FeedbackReport,
      createdAt: row.created_at,
    };
  } catch (err) {
    log.warn({ err, id: row.id }, 'skipping unreadable feedback row');
    return null;
  }
}

export function openFeedbackDb(home: string): Db {
  return openDatabase(homePaths(home).db);
}
