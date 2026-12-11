import type { Database as Db, Statement } from 'better-sqlite3';
import { sessionSchema, type Session } from '@augdeck/shared';
import { log } from '../log.js';

/** States whose process cannot outlive the daemon (C5 boot rule 4). */
export const ORPHAN_STATES = ['working', 'needs_you', 'starting'] as const;

interface SessionRow {
  sid: string;
  name: string;
  cwd: string;
  claude_session_id: string | null;
  state: string;
  keep_hot: number;
  goal: string | null;
  gid: string | null;
  created_at: number;
  last_event_at: number;
  last_active_at: number | null;
  parked_at: number | null;
  dead_at: number | null;
  archived_at: number | null;
  restored_at: number | null;
}

/**
 * C5 `sessions`. The table has no column for `needsYou`, `activity` or the volatile flags, so a
 * restored session comes back with an empty needs-you set and clean flags except `keepHot`.
 */
export class SessionRepo {
  private readonly upsertStmt: Statement;
  private readonly deleteStmt: Statement;
  private readonly selectStmt: Statement;
  private readonly orphansStmt: Statement;

  constructor(db: Db) {
    this.upsertStmt = db.prepare(`
      INSERT INTO sessions (sid, name, cwd, claude_session_id, state, keep_hot, goal, gid,
                            created_at, last_event_at, last_active_at, parked_at, dead_at,
                            archived_at, restored_at)
      VALUES (@sid, @name, @cwd, @claude_session_id, @state, @keep_hot, @goal, @gid,
              @created_at, @last_event_at, @last_active_at, @parked_at, @dead_at,
              @archived_at, @restored_at)
      ON CONFLICT(sid) DO UPDATE SET
        name = excluded.name,
        cwd = excluded.cwd,
        claude_session_id = excluded.claude_session_id,
        state = excluded.state,
        keep_hot = excluded.keep_hot,
        goal = excluded.goal,
        gid = excluded.gid,
        last_event_at = excluded.last_event_at,
        last_active_at = excluded.last_active_at,
        parked_at = excluded.parked_at,
        archived_at = excluded.archived_at,
        restored_at = excluded.restored_at,
        dead_at = CASE WHEN excluded.state = 'dead'
                       THEN COALESCE(sessions.dead_at, excluded.dead_at) END
    `);
    this.deleteStmt = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this.selectStmt = db.prepare('SELECT * FROM sessions ORDER BY created_at');
    this.orphansStmt = db.prepare(
      `UPDATE sessions SET state = 'dead', dead_at = COALESCE(dead_at, ?)
       WHERE state IN (${ORPHAN_STATES.map(() => '?').join(', ')})`,
    );
  }

  list(): Session[] {
    const sessions: Session[] = [];
    for (const row of this.selectStmt.all() as SessionRow[]) {
      const parsed = sessionSchema.safeParse(toSession(row));
      if (parsed.success) sessions.push(parsed.data);
      else log.warn({ sid: row.sid, issues: parsed.error.issues }, 'dropping unreadable session row');
    }
    return sessions;
  }

  upsert(session: Session, now: number): void {
    this.upsertStmt.run({
      sid: session.sid,
      name: session.name,
      cwd: session.cwd,
      claude_session_id: session.claudeSessionId ?? null,
      state: session.state,
      keep_hot: session.flags.keepHot ? 1 : 0,
      goal: session.goal ?? null,
      gid: session.gid ?? null,
      created_at: session.createdAt,
      last_event_at: session.lastEventAt,
      last_active_at: session.lastActiveAt ?? null,
      parked_at: session.parkedAt ?? null,
      dead_at: session.state === 'dead' ? now : null,
      archived_at: session.archivedAt ?? null,
      restored_at: session.restoredAt ?? null,
    });
  }

  remove(sid: string): void {
    this.deleteStmt.run(sid);
  }

  /** C5 boot rule 4: a process that died with the daemon must not come back as alive. */
  markOrphansDead(now: number): number {
    return this.orphansStmt.run(now, ...ORPHAN_STATES).changes;
  }
}

function toSession(row: SessionRow): Session {
  return {
    sid: row.sid,
    name: row.name,
    cwd: row.cwd,
    ...(row.claude_session_id === null ? {} : { claudeSessionId: row.claude_session_id }),
    state: row.state as Session['state'],
    ...(row.gid === null ? {} : { gid: row.gid }),
    needsYou: [],
    flags: { unread: false, compacting: false, bgTasks: 0, keepHot: row.keep_hot === 1 },
    ...(row.goal === null ? {} : { goal: row.goal }),
    createdAt: row.created_at,
    lastEventAt: row.last_event_at,
    ...(row.last_active_at === null ? {} : { lastActiveAt: row.last_active_at }),
    ...(row.parked_at === null ? {} : { parkedAt: row.parked_at }),
    ...(row.archived_at === null ? {} : { archivedAt: row.archived_at }),
    ...(row.restored_at === null ? {} : { restoredAt: row.restored_at }),
  };
}
