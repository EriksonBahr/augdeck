# F33 — session history (auto-archive) + last activity

Phase: 5 · Effort: M/L · Depends on: F12 (persistence), F13 (parking), F29 (groups), F30 (menu)
Contracts: C1 2.5.0, C4 2.3.0, C5 2.3.0, C6 2.3.0 (see "Contract deltas")
Ownership: `packages/daemon/src/parking/**`, `packages/daemon/src/state/**`,
`packages/daemon/src/db/**`, `packages/daemon/src/persist/**`, `packages/ui/src/shell/**`,
`packages/ui/src/state/**`, `packages/ui/src/fleet/**`, `packages/ui/src/taskbar/**`,
`packages/ui/src/panels/` (`selectors.ts`, `PanelHost.tsx`, `progress-badge.ts`),
`packages/ui/src/keys/actions.ts`, `packages/shared/**`
Numbering/phase: the orchestrator's decision.

## Goal

Very old tabs clutter the tab strip, the taskbar and the fleet. After X days without activity a session
leaves the visible UI and goes into a **history**, from where it can be found and restored. And, separately,
the operator wants to see **when each session last had activity** — in `ctrl+K` and in every
session list.

## Finding: `lastEventAt` is not "last activity"

`Session.lastEventAt` already existed and the taskbar/fleet already read it. But it measures the **last event**, and
almost everything is an event:

| What moves `lastEventAt` today | Where |
|---|---|
| lazy resume on `attach` (patch `lastEventAt: now`) | `persist/persistence.ts` `resume()` |
| `SessionStart` (every resume fires one) | `state/reducer.ts` |
| park, resume, kill, PTY exit | `state/reducer.ts` `reduceAction`/`exit` |
| `Notification` ("waiting for your input" reminder), `MessageDisplay`, `SessionEnd` | `state/reducer.ts` |

In other words: opening a 3-week-old tab made it look current. I did **not** fix `lastEventAt`:
parking (C4) depends on exactly that behavior — if resume did not restart its
clock, a freshly resumed tab would be parked on the next tick. Hence a field of its own,
`lastActiveAt`, moved only by work in the conversation (exact list in C4 2.3.0): prompt, tools,
answered permission/elicitation, subagents/tasks, `Stop`/`StopFailure`, compaction, and the
creation of the tab. Boot and rehydration never touch it (`rehydrate` rewrites nothing besides
`dead_at`).

**Nested/headless Claude inheriting the tab's env**: verified that it does **not** reach the daemon in the
default installation. The plugin is loaded only via `--plugin-dir` on the `claude` the daemon spawns; a
`claude -p` run inside the tab inherits `AUGDECK_SESSION`, but not the plugin, so it posts no
hooks at all. (Checked: the `augdeck` plugin is not in the user's `enabledPlugins`.) If someday the plugin
is installed globally, the nested one's turn events would count as activity — they
happen inside a tool of the parent turn, which is already activity — and its `SessionStart` **would rebind
the tab's `claudeSessionId`** (`hooks/ingest.ts` `bind`). That second one is a pre-existing C2
problem, outside this scope; it is recorded here.

## Spec

### Daemon

- **Config** `${AUGDECK_HOME}/config.json`: `archive: { enabled: true, afterDays: 7 }`, default
  when absent, `afterDays` accepts a fraction (`0.0003` ≈ 26s, which is how the live verification ran).
  Read by the same `ParkingConfig`, with the same hot-reload; the `parking` and `archive` blocks are
  validated **separately** — an invalid block falls back to the default without resetting the other.
- **Loop** (`parking/archiver.ts`, every 60s, same interval as parking): sessions eligible under the
  C4 2.3.0 rule are archived. Eligible = not archived, not focused, `state ∉ {working,
  needs_you}`, no pending source, no bgTasks, no keepHot, `now - max(lastActiveAt, restoredAt) >=
  afterDays` **and** `now - lastEventAt >= parking.idleMinutes`.
- **Archive** = `Parker.parkWhen` (the same path as F13: measure RSS, C4 transition before the kill,
  SIGTERM → SIGKILL, tree kill, `dispose`) + `archivedAt`. Eligibility is re-evaluated after
  measuring, as in parking. A `dead` session does not need a park; its headless mirror is released
  after persistence writes the snapshot on the upsert.
- **Restore** = erase `archivedAt`, write `restoredAt`. It stays `parked`/`dead`; focus does the
  usual lazy resume.
- **History on the wire**: `session.archive`, `session.restore`, `session.history` →
  `session.history.ok` (C1 2.5.0). The `hello`'s `sessions` provider is replaced by parking's and
  excludes archived ones.
- An `attach` of an archived session (old viewer) serves the frozen scrollback with the notice "this
  session is archived; restore it to resume" and does **not** resume.

### UI

- Store: `sessions` only has visible ones; `history: Map | null` (null = not requested on this connection) is
  filled by `session.history.ok` and maintained by the following `session.upsert`s (an upsert with
  `archivedAt` moves from `sessions` to `history`; without, the reverse). `hello` resets the history.
- A single formatter (`shell/lastActive.ts`, `formatAgo`): `now`, `12m`, `3h`, `12d`, `4mo`, `2y`,
  always rounding down. Used in: palette (right-hand column), tooltip of the tab and of the group
  tab (max of the members), fleet row, taskbar chip tooltip, history dialog.
- Palette: visible sessions sorted by last activity (without a search; with a search cmdk's score
  rules). With a search, a **history** group brings the archived ones marked `archived · 12d`; picking one
  restores it and focuses when the upsert arrives. New actions: **Archive session** (active tab) and
  **History…**.
- History… dialog: name, group · cwd, `active 12d`, `archived 3d`, searchable by name, cwd and group,
  most recent activity first, `enter`/click restores and focuses.
- Session tab context menu: **Archive <name>** (C6 2.3.0).
- Pinned (`pin`) panels of an archived session leave the dock: `visiblePanels` only accepts pinned ones from a
  visible session.

## Decisions (the points the brief left open)

1. **`hello` without archived ones, history on demand.** The history only grows; sending it on every
   reconnection would make `hello` worse exactly in proportion to how well the feature works. With this,
   every UI consumer that reads `sessions` (tab strip, `1..9`, MRU, fleet, taskbar, notifications,
   badge, group count) ignores archived ones **without having been touched** — the no-regression
   guarantee comes from the shape of the data, not from a filter in each place. The request is once per connection;
   after that the upserts maintain the map. `hello.panels` **still** carries the archived ones' panels:
   removing them would force resending them on restore, and their size is today's (it does not get worse).
2. **Restore = an `afterDays` grace, not activity.** `restoredAt` restarts the archive clock
   and `lastActiveAt` stays intact: the history showed "12d", the restored tab keeps saying
   "12d" — restoring is opening, and opening is not work. Left unused, it goes back to the history after
   a whole `afterDays` (a test proves both halves).
3. **Silence window = `parking.idleMinutes`.** Without it, an old tab the operator opened and
   left would vanish on the next tick (≤60s). With it, the cycle is predictable: an untouched tab first
   sleeps (parking), then leaves (archive). Applies even with parking off (it uses the configured value).
4. **The focused session is never archived by the loop** (`registry.focused()`, last-focus-wins). Manual
   archiving archives any of them, like the manual park parks any of them.
5. **The palette sorts by last activity** without a search; archived ones only appear with a search, in a
   separate group and after the actions, so as not to push the actions off the screen.
6. **History in the `sessions` table itself** (columns), not a new table: an archived one is still a
   session (conversation, group, snapshot), and a parallel table would force copying the row there and
   back. `db/CLAUDE.md` gained a line saying that archived is not closed.
7. **Group**: the archived member keeps its `gid`. A group whose members were all archived
   shows up as an empty group (C4 rule 1 — empty is not collected), and the restore returns the session to it.
8. **Where the loop lives**: in `parking/`, wired by `startParking`. It reuses the `Parker` and the
   `ParkingConfig` without a new line in `server.ts`. The price is depending on registration order: the
   parking `sessions` provider replaces the one `server.ts` installs **before** it. A test
   that brings up the real `server.ts` covers this.

## Contract deltas

All in the `docs(contracts): ...` commit, isolated from the code; only `CONTRACT_VERSIONS`
(`feedback/origin.ts`) goes along with it, which mirrors the headers and is pinned by a test — reverting the commit reverts
both together.

| Contract | Version | Delta |
|---|---|---|
| C1 | 2.4.0 → **2.5.0** | client→server `session.archive {sid}`, `session.restore {sid}`, `session.history {}`; server→client `session.history.ok {sessions}`; `hello.sessions` excludes archived ones (`hello.panels` does not); `session.upsert` with `archivedAt` takes the session out of the visible lists; errors `unknown_session`/`archive_refused` |
| C4 | 2.2.0 → **2.3.0** | `Session.lastActiveAt?`, `archivedAt?`, `restoredAt?`; section "Last activity and history": what moves/does not move `lastActiveAt`, archive eligibility, archive/restore semantics, invisibility of archived ones |
| C5 | 2.2.0 → **2.3.0** | migration `005_session-history.sql` (3 columns + backfill `last_active_at = last_event_at`); policy 7 (archived ≠ closed; `archive` config in `config.json`) |
| C6 | 2.2.0 → **2.3.0** | the session tab gains a context menu with only "Archive" (2.2.0 had refused a session menu "until someone asks"); History section: palette with last activity and archived ones in the search, "History…", tooltips |

Shapes in `@augdeck/shared`: the three optional fields in `sessionSchema` (optional on the wire so an
earlier daemon keeps parsing), helper `lastActiveAt(session)`, the four messages, and
golden fixtures for each (`session.archive/restore/history/history.ok.json`, plus a valid archived
session in `session.upsert.json`).

## Out of scope

Closing/deleting permanently from the history (`session.close` remains the path); archiving a
whole group; a leader key of its own for the history; showing the last activity on the tab label
(only on hover — the strip is narrow and the number gets stale between renders).

## Acceptance

1. **Eligibility** — table test (`daemon/test/history.test.ts`, 19 rows + focus + fraction):
   archives `parked`/`dead`/cold `idle`/stuck `starting`; never `working`, `needs_you`
   (permission or `idle_prompt`), pending source, bgTasks, keepHot, already archived, focused, opened
   1min ago, within the parking window, restored 1 day ago.
2. **`lastActiveAt` is real activity** — table in the reducer: moves on prompt, tools, `Stop`, answered
   permission, subagent, compaction; stays on `SessionStart` (startup and resume), idle `Notification`,
   `MessageDisplay`, `SessionEnd`, park, resume, kill, exit — and on all of those
   `lastEventAt` still moves. Integration: `attach` of an old tab → lazy resume + `SessionStart` →
   `lastActiveAt` intact, does not archive in 1min, archives when the parking window passes.
3. **Migration** — 005 over a v4 database fills `last_active_at` from `last_event_at`, leaves
   everything visible; a migrated database remains writable by a daemon without 005 and that daemon does not erase the
   stamp; round-trip of the three fields and back to `NULL`. F29's pin tests adjusted so as not to
   assume that 004 is the last one.
4. **Restore without re-archive** — restoring returns `parked`, `restoredAt`, conversation, group and
   `lastActiveAt` intact; ticks at `+0` and `+afterDays-1ms` do not archive; at `+afterDays` it archives
   (the grace is finite). Restore followed by work counts from the work.
5. **Survives a restart** — an archived one comes back archived, out of `hello`, in `session.history`, and the
   boot does not "refresh" it.
6. **Wire** — `hello` without archived ones (in the rig and in the real `startDaemon`); `session.history.ok` most
   recent first; manual archive of a
   live session with fresh activity parks first; unknown sid → `error`; `attach` of an archived one
   spawns nothing.
7. **UI** (`ui/test/shell/history.test.tsx`): formatter (table); palette shows `3h`/`5m`/`12d`
   and sorts; falls back to `lastEventAt` without `lastActiveAt`; requests the history once per connection; archived one
   out of the empty palette, found in the search marked `archived · 12d`, selecting sends
   `session.restore` and **only** focuses when the upsert arrives; palette actions; dialog with loading,
   group · cwd, `active 12d`, `archived 3d`, search by cwd + `enter`, empty; tab context
   menu; an archived tab disappears and focus falls to the MRU; tab and group tooltips written on hover (and a
   later hover reads a later clock); fleet and chip with the same label; the store moves between the two
   maps, `hello` resets, `session.removed` removes from both. A pinned panel of a non-visible session disappears
   (`ui/test/panels/host.test.tsx`).
8. **Clock**: every test injects the time (`now` of `Parker`/`Archiver`/`Persistence`,
   `receivedAt` of the hooks, fake `Date` only in the UI). No duration assertion.
9. **Live verification** (2026-11-23, done by the agent, outside the repo): own `dist` daemon on
   port 47911, `AUGDECK_HOME` in the scratchpad, `AUGDECK_CMD=bash`, `afterDays: 0.0003`, headless
   Chrome served by the daemon itself. Two tabs; the focused one (alpha) stayed, the other (beta) was
   parked (RSS measured) and archived on the next tick; `hello` with only alpha; searching "beta" in the
   palette showed `archived · 1m`; clicking restored it, the tab came back and became active; the context menu
   on alpha showed only "Archive alpha" and archived it (5s: the interactive `bash` ignores SIGTERM, escalated to
   SIGKILL); History… listed alpha with `active 1m · archived now`; daemon restart: `hello`
   [beta], history [alpha]. Process and port checked free at the end. It was **not** done against
   real `claude`, nor with two viewers open at the same time (the upsert is broadcast, but nobody
   looked at the second browser) — it stays for the human checklist.

## Recorded traps

- **`idle_prompt` never archives** (nor parks — it is the same C4 rule). The "Claude
  is waiting for your input" `Notification` becomes `needs_you(idle_prompt)` and stays until the next prompt; if Claude
  Code fires it for every idle session, a tab in that state only becomes eligible after a
  daemon restart makes it `dead` (C5 policy 4). I followed the brief to the letter; it is worth the orchestrator
  deciding whether `idle_prompt` is a "pending question" for archiving.
- **The backfill is approximate**: `last_active_at` is born equal to the old `last_event_at`, which may already have
  been "refreshed" by a resume. Only sessions that have activity after the migration get the
  honest number. There is no better source in the database.
- **A viewer earlier than C1 2.5.0** does not know `archivedAt`: it sees the freshly archived session as a parked
  tab until the next `hello`. Its `attach` does not wake it up (it only shows the notice).
- **Federation**: the daemon is per daemon by construction (each one with its loop, config and history, and
  `session.history.ok` answers per connection). The UI is still single-connection (F25's pool does not
  exist in `ui/src`); when it does, `history` has to be keyed by `daemonId` like
  `sessions`.
- **Registration order**: the `hello` filter depends on `startParking` registering the `sessions` provider
  after `server.ts`. Changing that order would bring archived ones back into `hello`
  silently; the "hello from startDaemon leaves archived sessions out" test brings up the real `server.ts`
  precisely to catch that.
