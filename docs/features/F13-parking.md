# F13 — Parking (RAM back from idle sessions)

Phase: 4 · Depends on: F07, F12 · Parallel with: F16, F17, F18
Contracts: C4 (eligibility), C5 (config), C1 (session.park/resume) · Ownership: `packages/daemon/src/parking/**`

## Goal

Sessions idle for hours stop costing RAM: deliberately kill the process, keep tab + scrollback, reattach with `--resume` on focus.

## Spec

- Config `${AUGDECK_HOME}/config.json`: `{ parking: { enabled: true, idleMinutes: 120 } }` (hot-reload by watching the file; default if absent).
- Evaluation loop every 60s: eligible sessions (exact C4 rule — never `working`/`needs_you`/bgTasks>0/keepHot) → park: final snapshot (F12), `kill SIGTERM` (escalate to SIGKILL after 5s), state `parked`, `session.upsert`.
- Unpark: already implemented by F12 (lazy resume on attach/focus) — here only make sure that an explicit `session.resume` and the attach trigger the same path and that the state transitions `parked → starting → idle` cleanly.
- `keepHot` toggleable from the UI (tab context menu — add an item to the TabStrip; coordination: new `tab-menu.tsx` component in `packages/ui/src/shell/`) and persisted (C5).
- Savings broadcast: `activity` kind `lifecycle` "parked (freed ~XXX MB)" — RSS measured before the kill (`ps -o rss= -p <pid>` + children).

## Acceptance

1. With `idleMinutes: 1` (test): an idle session parks in ≤2min; the tab shows ⏸ + readable frozen scrollback.
2. Focus → resume ≤5s → ask about earlier context → Claude remembers.
3. A `working` session (long turn running) NEVER parks; with a pending ask likewise; keepHot likewise — table tests on eligibility + integration test.
4. Manual park via the context menu works; unpark via the palette too.
