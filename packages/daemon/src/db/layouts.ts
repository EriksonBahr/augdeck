import type { Database as Db, Statement } from 'better-sqlite3';
import { log } from '../log.js';

export interface StoredLayout {
  id: string;
  json: Record<string, unknown>;
}

interface LayoutRow {
  id: string;
  json: string;
  updated_at: number;
}

/** C5 `layouts`, read and written by id. Only `workspace` is ever asked for (C1 `layout.save`). */
export class LayoutRepo {
  private readonly upsertStmt: Statement;
  private readonly selectStmt: Statement;

  constructor(db: Db) {
    this.upsertStmt = db.prepare(`
      INSERT INTO layouts (id, json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at
    `);
    this.selectStmt = db.prepare('SELECT * FROM layouts WHERE id = ?');
  }

  get(id: string): StoredLayout | undefined {
    const row = this.selectStmt.get(id) as LayoutRow | undefined;
    if (row === undefined) return undefined;
    const json = parse(row.json);
    if (json === null) log.warn({ id: row.id }, 'dropping unreadable layout row');
    return json === null ? undefined : { id: row.id, json };
  }

  save(id: string, json: Record<string, unknown>, now: number): void {
    this.upsertStmt.run(id, JSON.stringify(json), now);
  }
}

function parse(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
