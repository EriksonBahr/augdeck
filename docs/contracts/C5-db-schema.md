# C5 — Persistence (SQLite + files)

Version: 3.1.0 · Consumers: F12, F13, F02 (log/snapshot paths), F29, F33, F34 (home), F35, F49 · Edited only by the orchestrator.

## Location

- Home (`${AUGDECK_HOME}` below): the `AUGDECK_HOME` variable when it is set and not empty, and then
  the legacy home is never looked at. Otherwise `~/.augdeck` (`~` = `HOME`, or `USERPROFILE` when
  `HOME` is unset), **unless** `~/.augdeck` holds no `state.db` and `~/.cockpit/state.db` exists:
  then the home **is** `~/.cockpit`, the home earlier builds used, taken in place.
  Nothing is moved, renamed or copied, and nothing is created under `~/.augdeck`. The daemon says
  so once at start, at info level, with the path. One implementation of the rule
  (`resolveAugdeckHome` in `@augdeck/shared`); a Node process resolves it once and states the
  result in `AUGDECK_HOME`, so the processes it starts use the same home.
- DB: `${AUGDECK_HOME}/state.db` — better-sqlite3, `journal_mode=WAL`, `synchronous=NORMAL`.
- Per-session files: `${AUGDECK_HOME}/sessions/<sid>/output.log` (raw PTY bytes, append-only, rotation at 50MB × 2 generations) and `snapshot.bin` (addon-serialize output, atomic via write-tmp+rename).
- `${AUGDECK_HOME}/sessions/<sid>/glossary.json` (3.1.0, F49): the terms the session declared
  (C3 `ui_glossary`), `{ v: 1, terms: [{ term, meaning, at }] }`, atomic via write-tmp+rename,
  written on each change and read once at start. A file that does not parse is an empty
  glossary and a log line. It leaves with the session directory.
- Migrations: `packages/daemon/src/db/migrations/*.sql`, applied by sequential `PRAGMA user_version`.

## Schema (migration 001)

```sql
CREATE TABLE sessions (
  sid TEXT PRIMARY KEY, name TEXT NOT NULL, cwd TEXT NOT NULL,
  claude_session_id TEXT, state TEXT NOT NULL,
  keep_hot INTEGER NOT NULL DEFAULT 0, goal TEXT,
  created_at INTEGER NOT NULL, last_event_at INTEGER NOT NULL,
  parked_at INTEGER, dead_at INTEGER
);
CREATE TABLE asks (
  ask_id TEXT PRIMARY KEY, sid TEXT NOT NULL, question TEXT NOT NULL,
  options_json TEXT NOT NULL, context_md TEXT,
  status TEXT NOT NULL,              -- pending|answered|dismissed|expired
  choice_id TEXT, free_text TEXT,
  created_at INTEGER NOT NULL, resolved_at INTEGER
);
CREATE TABLE panels (
  panel_id TEXT NOT NULL, sid TEXT NOT NULL, title TEXT NOT NULL,
  kind TEXT NOT NULL, content_json TEXT NOT NULL,
  placement TEXT NOT NULL, pin INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (panel_id, sid)
);
CREATE TABLE events (                -- activity feed; ring
  seq INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL,
  sid TEXT, type TEXT NOT NULL, payload_json TEXT NOT NULL
);
CREATE TABLE layouts ( id TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL );  -- only the "workspace" row is read (3.0.0)
CREATE TABLE kv ( key TEXT PRIMARY KEY, value TEXT NOT NULL );
CREATE INDEX idx_events_sid ON events(sid, seq);
```

## Schema (migration 002 — panel actions)

```sql
ALTER TABLE panels ADD COLUMN actions_json TEXT;   -- dead since 3.0.0: never read or written
```

## Schema (migration 003 — F24)

`CREATE TABLE IF NOT EXISTS`: the reporter opens its own connection and creates the table in any
daemon that already ran before this migration existed.

```sql
-- Feedback outbox; single writer = daemon, N concurrent sessions do not collide.
CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY, report_json TEXT NOT NULL,
  status TEXT NOT NULL,               -- pending|opened|dismissed (2.5.0); `synced` only in rows older builds wrote
  created_at INTEGER NOT NULL, synced_at INTEGER   -- when the row left `pending`
);
```

## Schema (migration 004 — F29, session groups)

File `004_session-groups.sql`. Additive: nothing is dropped or rewritten. A build earlier than it
refuses the database it migrated (policy 8) instead of running without grouping.

```sql
CREATE TABLE groups (
  gid TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL
);
-- Case-insensitively unique name (C4): creation by a typed name has to be unambiguous.
CREATE UNIQUE INDEX idx_groups_name ON groups(lower(name));
ALTER TABLE sessions ADD COLUMN gid TEXT;   -- NULL = loose
```

No foreign key on purpose: an orphaned `gid` already means "loose" per C4, and an `ON DELETE` that
deleted sessions along with the group would be exactly the behavior C4 forbids.

## Schema (migration 005 — F33, session history)

File `005_session-history.sql`. Additive, like 004: nothing is dropped or rewritten, and a build
earlier than it refuses the database it migrated (policy 8).

```sql
ALTER TABLE sessions ADD COLUMN last_active_at INTEGER;   -- NULL = read last_event_at
ALTER TABLE sessions ADD COLUMN archived_at INTEGER;      -- NULL = visible
ALTER TABLE sessions ADD COLUMN restored_at INTEGER;
UPDATE sessions SET last_active_at = last_event_at;       -- the best record that existed before
```

## Policies

1. **Write-through**: every mutation of sessions/panels/layouts writes immediately (synchronous transaction; better-sqlite3 is sync and fast). No write-back cache.
2. `asks` and `events` **are no longer written or read** (C1 2.0.0), and neither is the column `panels.actions_json` (3.0.0): the panel repo names its columns and leaves that one out, so a row an older build wrote loads without it and an upsert leaves it as it was. Nor is any `layouts` row but `workspace` (3.0.0): rows named layouts stored are never offered, and stay as they were. The tables and the column stay in the schema on purpose: dropping them takes a migration, and any migration locks every older build out of the database (policy 8). They go away when someone needs the migration number for another reason.
3. Scrollback snapshot: every 30s **only if** there were ≥4KB new since the last one; always on graceful shutdown and on park.
4. Boot: load sessions (states `working|needs_you|starting` become `dead` — the process no longer exists), panels and the `workspace` layout are restored as they are. **`idle` stays `idle`**, even though it also lost its process: what matters is that **resume is lazy and applies to any session without a live PTY**, not the label. No `claude` starts at boot — only on the first `attach`/`session.resume`.
5. `output.log` of archived sessions (`session.close`): move to `${AUGDECK_HOME}/archive/<sid>/` (do not delete).
6. *(vacant — it was the mandatory `actor` in `events`, which left with the feed in 2.0.0.)* If F19 again
   needs history to learn from, it brings its own table **with `actor` from the first
   row**: the original reason still holds — learning from automatic actions poisons the profile with a
   feedback loop.
7. **Archived is not closed** (F33). `session.close` deletes the row and moves the log to
   `${AUGDECK_HOME}/archive/<sid>/` (policy 5); archiving only writes `archived_at`. Row, panels,
   `claude_session_id`, `gid` and `sessions/<sid>/` (log and `snapshot.bin`) stay where they are, because
   restoring is a lazy resume. Boot loads archived ones like any other (policy 4 applies
   the same); what takes them out of view is `hello` (C1 2.5.0). The loop reads `archive: { enabled, afterDays }`
   from the same `config.json` as parking (default `true`/`7`; `afterDays` accepts a fraction), with the same
   hot-reload; an invalid block falls back to the default without taking down the parking one.
8. **A database ahead of the build is refused.** A `user_version` above the highest migration the build
   carries means a newer build migrated the database. Whoever opens `state.db` — any
   connection, the feedback outbox included — **does not degrade**: it logs the database's version and the one the build
   knows and exits the process with code **78**, before opening a port or spawning anything,
   without writing anything. This applies to additive migrations too: old code writing to a schema it
   does not know is exactly the failure this policy exists to make visible. Consequence: a
   rollback that crosses a migration needs the copy of the database from before it.

## Changelog

- 3.1.0 — `sessions/<sid>/glossary.json` (F49). A per-session file and not a table: it needs no
  migration and leaves with the directory, as `claude-sessions.json` does (C2 1.4.0). MINOR.

- 3.0.0 — **pre-publication cut.** Panel actions and runners left (C1 3.0.0, C3 4.0.0), so
  `panels.actions_json` (migration 002) becomes a dead column, under policy 2 like `asks` and
  `events`: never read, never written, **not dropped** — a `DROP COLUMN` takes a migration, and any
  migration locks every older build out (policy 8). An older build that comes back finds `NULL` on panels
  created since and, on a panel that had actions before, the actions it had then. No other
  table or column belonged to these features. Runner logs an older build left under
  `sessions/<sid>/runners/` are read by nothing and leave with their session directory on
  `session.close` (policy 5). A persisted `stack` whose items include an `action` no longer parses
  and is dropped at boot like any unreadable row. Named layouts leave too (F18, C1 3.0.0): surface
  the product does not need. `layouts` stays in use, because it holds the `workspace` row, the
  window's own arrangement; rows under any other id are no longer read or offered, and are **not
  deleted**, under policy 2. The home rule gains its fallback to `~/.cockpit` (Location). The login
  service and the script update leave as well (F26's autostart part, F28): one way to install
  less, because the desktop app is the supported way to run AugDeck and carries its own updater.
  Nothing writes or reads `${AUGDECK_HOME}/service/` (the launcher and `current.json`) or
  `~/.augdeck/versions/<tag>` (installs from release tarballs) any more, nothing reads
  `update.auto` or `update.url` in `config.json`, and nothing is deleted: the directories and keys
  a machine already has stay as they are, and a login unit an earlier install wrote keeps starting
  what it points at until it is removed by hand. F28's rule against rolling back across a
  destructive migration leaves with it; policy 8 already locks an older build out of any migrated
  database. No migration.

- 2.5.0 — `feedback.status` is `pending`, `opened` or `dismissed` (F35). A report no longer syncs
  to a repository: the operator opens it as a prefilled GitHub issue, or dismisses it. `synced`
  is no longer written; rows that carry it are left as they are and never offered. `synced_at`
  keeps its name and holds the moment the row left `pending`. No migration: the column is `TEXT`
  and the table is untouched.

- 2.4.0 — policy 8: a database with `user_version` above the build's last migration refuses boot
  (log of both versions, exit 78, nothing written). Before, the old build came up, each connection
  degraded around the error, and the daemon ran half-alive against a schema it does not know — that
  is how an old autostart task on Windows spent two months looking like a random crash.
  The migration 004 note stops promising rollback across it.
- 2.3.0 — `sessions.last_active_at`, `archived_at`, `restored_at` (migration 005, F33) and policy 7.
  The history lives in `sessions` itself, not in a new table: an archived session is still
  a session (restorable, with conversation, group and scrollback), and a parallel table would force
  copying the row there and back. Additive, no `DROP`.

- 2.2.0 — `groups` table and `sessions.gid` (migration 004, F29). A group is operator intent, and
  intent that does not survive a restart is not worth typing. Additive, no `DROP` and no FK.

- 2.1.0 — the state of an `app` panel lives inside the `content_json` that already exists
  (`{ view, state }`), so **there is no migration**. Persisting is mandatory, not a detail: without it
  an F5 comes back with the view in its initial state, which is the difference between an app and a shop window.

- 2.0.0 — `asks` and `events` become dead tables (C1 2.0.0 removed `Ask` and the `activity` feed).
  Nothing writes or reads them. **They are not dropped**: a `DROP TABLE` is a destructive migration, and
  F28's rule is that automatic rollback does not cross one. Cost of keeping them: zero new rows
  per day.

- 1.3.0 — `panels.actions_json` (migration 002). Without a column, the footer survived the process but
  not a restart. The F19 reservation leaves 002 and becomes the next free number: `migrate()`
  rejects version gaps, so a reserved, vacant number blocks the boot of whoever comes after.
- 1.2.0 — `feedback` table (F24), migration 003. Append-only outbox: offline accumulates `pending`
  and the sync can never block or break a session.

- 1.1.1 — policy 4: `idle` does not become `dead` at boot; what guarantees correctness is that the lazy resume
  applies to any session without a live PTY. Ambiguity raised by F12 and confirmed by measuring:
  a daemon with a session in the database comes up with **0** `claude` processes.
- 1.1.0 — mandatory `actor` in the `events` payload (policy 6); migration for F19 (profiles table) to be allocated when the feature comes in.
- 1.0.0 — initial.
