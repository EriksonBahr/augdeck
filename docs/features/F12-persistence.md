# F12 — Persistence and rehydration (SQLite + snapshots + resume)

Phase: 3 · Depends on: F02, F04, F08 (F07 merged in practice) · Parallel with: F11, F14
Contracts: **C5 (full)**, C4 (boot rules), C1 (hello/layout) · Ownership: `packages/daemon/src/db/**`, `packages/daemon/src/persist/**`

## Goal

Nothing gets lost: tabs, panels, asks, layout and scrollback survive crash/restart/reboot; tabs reattach the conversation via `--resume`.

## Spec

- `db/`: better-sqlite3 + C5 migrations (001 complete); typed repositories (SessionRepo, AskRepo, PanelRepo, LayoutRepo, KvRepo) — synchronous API, transactions on compound writes.
- **Write-through**: subscribe to the existing mutation points (F07's `onSessionChanged`, F08's PanelStore/AskStore, the bus's `layout.save`) and write immediately. Zero behavior change when the DB is empty/new.
- **Scrollback snapshots**: 30s job (only if ≥4KB new — counter in the PtyManager), graceful shutdown (SIGTERM handler: snapshot all + WAL checkpoint) and on park. Restore: `attach` of a session with no process serves `snapshot.bin` as `attach.ok` (a readable "frozen" terminal with no process!).
- **Boot/rehydrate**: apply the C5 rules (working→dead, pending→expired); publish the full snapshot in `hello`; `workspace` layout restored. **Lazy resume**: first `attach`/`session.resume` of a `dead|parked` session with `claude_session_id` → `spawn(resume)` (F02); no id → new conversation with a notice in the terminal (an `echo` banner before the spawn is acceptable).
- Asks expired at boot: besides `expired`, inject a best-effort reminder on the next resume: first line after spawn → `pty.write` of a visible comment? NO — do not write to claude's stdin without the user asking; instead, an automatic `markdown` panel "questions expired in the last run" (sid-local). Record the decision.

## Acceptance

1. Create 2 sessions + panels + custom layout; `kill -9` on the daemon; restart: `hello` brings everything; tabs show frozen scrollback BEFORE any resume.
2. Focus a dead tab → resume; ask "what did I ask before?" → Claude remembers (continuous conversation).
3. Simulated reboot (stop everything, bring it up): same, with no stampede — no `claude` starts until the first focus.
4. Pending ask crossing a restart → `expired` + notice panel in the session.
5. Race: 500 panel upserts in a loop → consistent DB, the UI does not freeze (synchronous write-through holds; measure and report ms/op).
