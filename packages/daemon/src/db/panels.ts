import type { Database as Db, Statement } from 'better-sqlite3';
import { panelSchema, type Panel } from '@augdeck/shared';
import { log } from '../log.js';

/** `actions_json` is left out: a dead column (C5 3.0.0). */
const COLUMNS = 'panel_id, sid, title, kind, content_json, placement, pin, updated_at';

interface PanelRow {
  panel_id: string;
  sid: string;
  title: string;
  kind: string;
  content_json: string;
  placement: string;
  pin: number;
  updated_at: number;
}

/** C5 `panels`, keyed like the C3 upsert (panel_id + sid). */
export class PanelRepo {
  private readonly upsertStmt: Statement;
  private readonly deleteStmt: Statement;
  private readonly deleteBySidStmt: Statement;
  private readonly selectStmt: Statement;
  private readonly selectOneStmt: Statement;
  private readonly setStateStmt: Statement;

  constructor(db: Db) {
    this.upsertStmt = db.prepare(`
      INSERT INTO panels (${COLUMNS})
      VALUES (@panel_id, @sid, @title, @kind, @content_json, @placement, @pin, @updated_at)
      ON CONFLICT(panel_id, sid) DO UPDATE SET
        title = excluded.title,
        kind = excluded.kind,
        content_json = excluded.content_json,
        placement = excluded.placement,
        pin = excluded.pin,
        updated_at = excluded.updated_at
    `);
    this.deleteStmt = db.prepare('DELETE FROM panels WHERE panel_id = ? AND sid = ?');
    this.deleteBySidStmt = db.prepare('DELETE FROM panels WHERE sid = ?');
    this.selectStmt = db.prepare(`SELECT ${COLUMNS} FROM panels ORDER BY updated_at`);
    this.selectOneStmt = db.prepare(`SELECT ${COLUMNS} FROM panels WHERE panel_id = ? AND sid = ?`);
    this.setStateStmt = db.prepare(
      'UPDATE panels SET content_json = ?, updated_at = ? WHERE panel_id = ? AND sid = ?',
    );
  }

  list(): Panel[] {
    const panels: Panel[] = [];
    for (const row of this.selectStmt.all() as PanelRow[]) {
      const parsed = panelSchema.safeParse(toPanel(row));
      if (parsed.success) panels.push(parsed.data);
      else
        log.warn(
          { panelId: row.panel_id, sid: row.sid, issues: parsed.error.issues },
          'dropping unreadable panel row',
        );
    }
    return panels;
  }

  upsert(panel: Panel): void {
    this.upsertStmt.run({
      panel_id: panel.panelId,
      sid: panel.sid,
      title: panel.title,
      kind: panel.kind,
      content_json: JSON.stringify(panel.content ?? null),
      placement: panel.placement,
      pin: panel.pin ? 1 : 0,
      updated_at: panel.updatedAt,
    });
  }

  /**
   * C5 2.1.0: an `app` panel keeps its state inside the `content_json` it already had, so a
   * state patch is a rewrite of that column and never a migration.
   */
  setState(sid: string, panelId: string, state: unknown, now: number): void {
    const row = this.selectOneStmt.get(panelId, sid) as PanelRow | undefined;
    if (row === undefined || row.kind !== 'app') return;
    const content = json(row.content_json);
    if (content === null || typeof content !== 'object') return;
    this.setStateStmt.run(JSON.stringify({ ...content, state }), now, panelId, sid);
  }

  remove(sid: string, panelId: string): void {
    this.deleteStmt.run(panelId, sid);
  }

  removeBySid(sid: string): void {
    this.deleteBySidStmt.run(sid);
  }
}

function toPanel(row: PanelRow): unknown {
  return {
    panelId: row.panel_id,
    sid: row.sid,
    title: row.title,
    kind: row.kind,
    content: json(row.content_json),
    // C1 2.1.0: the `bottom` dock is gone, so a row written before it lands in `context`.
    placement: row.placement === 'bottom' ? 'context' : row.placement,
    pin: row.pin === 1,
    updatedAt: row.updated_at,
  };
}

function json(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
