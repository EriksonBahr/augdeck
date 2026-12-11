# daemon/src/db

SQLite. The schema belongs to **C5**: SQL here mirrors the contract, never leads it.

- Migrations are `NNN_name.sql`, applied in sequence against `user_version`, one transaction each. A
  **gap throws** — never reserve a number you are not shipping. The `.sql` files are the source and
  are not compiled, so anything that moves them must keep the build's fallback path working.
- Repos stay dumb: rows in, rows out, validated on the way out. An unreadable row is dropped with a
  warning — a corrupt row never takes the boot down with it.
- **Nothing here is history.** Closing a session removes its row along with its panels. A feature
  that needs durable history needs a new table, and that is a C5 change — that is, a contract
  change, not a local decision. An **archived** session (F33) is not closed: it keeps its row, and
  `archived_at` is the only thing that moves it out of sight.
- `asks` and `events` are dead tables (C5 2.0.0), and `panels.actions_json` a dead column (C5
  3.0.0): no repo reads or writes them. Dropping them takes a migration, and any migration locks
  every older build out of the database (C5 policy 8) — leave them alone. The same goes for
  `layouts` rows other than `workspace`: named layouts an older build stored, never read and
  never deleted.
- A db whose `user_version` is past the newest migration shipped here belongs to a newer build:
  `openDatabase` ends the process (exit 78) before any caller can degrade around it. Every opener
  of `state.db`, the feedback outbox included, goes through it.
- Volatile state (needs-you, activity flags) has no column on purpose: a restored session comes back
  clean, and the reducer earns those fields again from live events.
