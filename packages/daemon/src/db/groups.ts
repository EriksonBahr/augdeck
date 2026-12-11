import type { Database as Db, Statement } from 'better-sqlite3';
import { groupSchema, type Group } from '@augdeck/shared';
import { log } from '../log.js';

interface GroupRow {
  gid: string;
  name: string;
  created_at: number;
}

/** C5 `groups` (migration 004). The unique index on `lower(name)` is what C4 rule 4 rests on. */
export class GroupRepo {
  private readonly upsertStmt: Statement;
  private readonly deleteStmt: Statement;
  private readonly selectStmt: Statement;
  private readonly clearGidStmt: Statement;
  private readonly removeTx: (gid: string) => void;

  constructor(db: Db) {
    this.upsertStmt = db.prepare(`
      INSERT INTO groups (gid, name, created_at) VALUES (@gid, @name, @created_at)
      ON CONFLICT(gid) DO UPDATE SET name = excluded.name
    `);
    this.deleteStmt = db.prepare('DELETE FROM groups WHERE gid = ?');
    this.selectStmt = db.prepare('SELECT * FROM groups ORDER BY created_at, gid');
    this.clearGidStmt = db.prepare('UPDATE sessions SET gid = NULL WHERE gid = ?');
    this.removeTx = db.transaction((gid: string) => {
      this.deleteStmt.run(gid);
      this.clearGidStmt.run(gid);
    });
  }

  list(): Group[] {
    const groups: Group[] = [];
    for (const row of this.selectStmt.all() as GroupRow[]) {
      const parsed = groupSchema.safeParse({
        gid: row.gid,
        name: row.name,
        createdAt: row.created_at,
      });
      if (parsed.success) groups.push(parsed.data);
      else log.warn({ gid: row.gid, issues: parsed.error.issues }, 'dropping unreadable group row');
    }
    return groups;
  }

  upsert(group: Group): void {
    this.upsertStmt.run({ gid: group.gid, name: group.name, created_at: group.createdAt });
  }

  /** Loosens the members in the same transaction: no pointer may outlive its group row. */
  remove(gid: string): void {
    this.removeTx(gid);
  }
}
