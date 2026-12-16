# F47 — Import the sessions already open

Phase: 7 (product polish) · Effort: S · Depends on: F44 (empty window), `session.create.resume` (C1 1.4.0)
Contracts: C1 3.6.0 (`session.live`, `session.create.asleep`), C4 3.2.0 (born `parked`), C6 5.5.0 (empty window)
Ownership: `packages/daemon/src/conversations/live.ts`,
`packages/ui/src/shell/{EmptyWindow,ImportSessions,Sash}.tsx`, `packages/ui/src/shell/importGroups.ts`,
their tests

## Goal

- Who opens AugDeck for the first time usually has Claude Code running in several terminals. The
  empty window offers those conversations beside **New session**.

## Daemon

| Point | Rule |
|---|---|
| Source | `claude agents --json`, the supported way to read session state from outside; run with the `claude` sessions run, only when a viewer asks, 5 s at most |
| Listed | `kind: "interactive"`, with a transcript, its folder still there, not held by this daemon (archived sessions count as held) |
| Left out | background sessions (a supervisor owns them); a session that never took a turn (`--resume` refuses it) |
| `cwd` | the one the transcript recorded: `--resume` is scoped to it. The process's own when the transcript does not say |
| Any surprise | an old `claude`, an `AUGDECK_CMD` that is not `claude`, a timeout: an empty list, a log line, never an `error` |

## Empty window

- Nothing to import: what it was before (C6 5.1.0).
- Something to import: the list on the left, **New session** on the right, a sash between them.
- Each row: name (else the folder), path, and how long it has been open, or "working" / "needs you".
- A folder with several sessions is a section with a box of its own, before the single ones; a box
  for all stays on top while the list scrolls. About seven rows show; the buttons never scroll away.
- Two or more checked in a folder → a group named after the folder (F29), and the fleet expands. One →
  a loose session. Folders of the same name take as much of their paths as tells them apart.
- Checked by default, except a session in the middle of a turn: that turn is not whole in the
  transcript yet.
- Import = one `session.create { resume, cwd, name, asleep, groupName? }` per checked row, in the
  order listed. All are born parked; the first takes the focus, and that attach starts it. The others
  read their conversation when opened, with what the other terminal added until then.
- The list is asked for again when the window regains the focus; what the operator checked stays.
- Until the first answer the window stays blank, 450 ms at most, so the halves do not jump in.

## Limits

- Importing is not adopting the process (C1 1.4.0): the other terminal keeps running on the same
  conversation. The window says so; AugDeck does not end a process it did not start.
- Offered only with no session in the window. Later, the new session dialog's `resume` field does it.

## Acceptance

1. `packages/daemon/test/live-sessions.test.ts`: what is listed and left out, the wire answer with
   a fake `claude`, the empty list when it cannot say.
2. `packages/ui/test/shell/import-sessions.test.tsx`: when it asks, the two layouts, the defaults,
   the messages an import sends, a refusal, the sash by drag, keys and double click.
3. Live, once (2026-12-16, Claude Code 2.1.349): a session left open in another terminal was listed,
   imported and showed its conversation in the new tab, with both processes running.
4. Human check: the sash and the first paint in the desktop app.

## Traps

- With Node 22 first on the PATH an old `claude` 1.0.57 may answer: it has no `agents --json`, and the
  window shows nothing to import.
- `session.create` has no `reqId`: an `error` while an import waits is read as its answer.
