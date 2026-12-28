# C1 — WebSocket Protocol (daemon ⇄ UI)

Version: 3.7.0 · Consumers: F03, F04, F05, F07, F10, F12, F25, F29, F33, F35, F37, F39, F46, F47, F49 · Edited only by the orchestrator.

## Transport

- `ws://127.0.0.1:${AUGDECK_PORT}/ws`. Multiple simultaneous clients allowed (multi-viewer).
- **Loopback origin only (2.6.0).** The local listener refuses the `/ws` handshake — and any
  HTTP request — whose `Origin` header exists and is not `http://127.0.0.1`, `http://localhost`
  or `http://[::1]` (any port), or whose `Host` is not one of those three. `Origin: null`
  (sandboxed iframe, `file://`) is refused. No `Origin` passes: a client that is not a browser (the
  `claude`, the hooks shim, tests) does not send it, and a local process can already do anything. Refusal is `403`
  with no body, never a protocol `error`. This is what stops any web page, or a DNS
  rebinding, from creating a session and typing into it.
- **Text frames** = JSON with an envelope. **Binary frames** = exclusively `pty.data`.
- Text envelope: `{ v: 1, seq: number, ts: number, t: string, data: object }`. `seq` is the daemon's global counter (server→client only; client→server uses `seq: 0`).
- Binary frame: `u8 kind (0x01 = pty-out) | u16BE streamId | bytes` (raw PTY payload).
  What binds id→session is always the corresponding `attach.ok`.
- Zod schemas for all messages in `@augdeck/shared/protocol.ts`; golden fixtures in `packages/shared/fixtures/`.

## Client → Server

| `t` | `data` | Response |
|---|---|---|
| `hello.client` | `{ lastSeq?: number }` | `hello` |
| `attach` | `{ sid, cols, rows }` | `attach.ok { sid, streamId, snapshotB64, cols, rows }` |
| `detach` | `{ sid }` | — |
| `pty.input` | `{ sid, dataB64 }` | — |
| `pty.resize` | `{ sid, cols, rows }` | — (only the focused view sends; last-focus-wins) |
| `session.create` | `{ cwd?, name?, resume?, asleep?, gid?, groupName? }` | `session.upsert` (or `error`); `cwd` is only required without `resume`; `error bad_cwd` for a `cwd` that is not an existing directory, and nothing is created. Group: `gid` when the operator picked one from the list, `groupName` when they typed one; `gid` wins if both come, and `groupName` goes through the same idempotent create as `group.create` — the session is born inside, with no round trip (F29). `asleep: true`, only with `resume` (3.6.0): the session is born `parked` and no process starts until its first `attach` (C4) |
| `session.lookup` | `{ resume, reqId }` | `session.lookup.ok { reqId, cwd \| null }` |
| `cwd.recent` | `{ reqId, limit? }` (default 20, cap 50) | `cwd.recent.ok { reqId, items: { cwd, uses, lastUsedAt }[] }` (F27). Requested when the modal opens, **not** in `hello`: the data gets stale and `hello` comes back on every reconnection. Answers per daemon and never crosses machines (same note as `session.lookup` under F25) |
| `session.live` | `{ reqId }` | `session.live.ok { reqId, items }` (3.6.0, F47): the Claude Code sessions open on this machine outside this daemon. Asked for when the empty window shows and when its window regains the focus, **not** in `hello`: the list ages. Answers per daemon, like `cwd.recent` |
| `session.close` | `{ sid }` | `session.removed` (kills the process, archives the tab) |
| `session.rename` | `{ sid, name }` | `session.upsert` |
| `session.focus` | `{ sid: string \| null }` | clears unread; sets the resize owner |
| `session.park` / `session.resume` / `session.kill` | `{ sid }` | `session.upsert`; `error cwd_missing` for a resume whose folder is gone, and the session stays as it was |
| `session.keepHot` | `{ sid, keepHot: boolean }` | `session.upsert` |
| `session.archive` | `{ sid }` | `session.upsert` with `archivedAt` (F33). A live process is parked first through the F13 path; only the C4 reducer can refuse. Unknown sid → `error unknown_session`; refused park → `error archive_refused` |
| `session.restore` | `{ sid }` | `session.upsert` without `archivedAt` and with `restoredAt` (F33). Comes back as a sleeping tab (`parked`/`dead`); the resume stays lazy on the first `attach` |
| `session.history` | `{}` | `session.history.ok` (F33). Requested on demand, **not** in `hello`: the history only grows, and `hello` comes back on every reconnection |
| `group.create` | `{ name }` | `group.upsert`. **Idempotent by name** (trim + case-insensitive): a name that already exists returns the existing group instead of duplicating. Empty name or >40 chars → `error` (F29) |
| `group.rename` | `{ gid, name }` | `group.upsert` (or `error` if the name collides with another group) |
| `group.remove` | `{ gid }` | `group.removed` + one `session.upsert` per orphaned session, which becomes **loose** — removing a folder does not kill a session (C4) |
| `session.group` | `{ sid, gid: string \| null }` | `session.upsert`; `null` loosens the session |
| `panel.close` | `{ panelId, sid }` | `panel.removed` |
| `git.diff` | `{ sid, scope: "uncommitted" \| "branch", reqId, full?: string[] }` | `panel.upsert` of that session's panel `augdeck-diff` (kind `diff`, C3), then `git.diff.ok { reqId, panelId }`; or `error` with `reqId` (F37). See "Git diff" below |
| `review.save` | `{ sid, panelId, drafts: ReviewDraft[], dismissed: string[] }` | `panel.upsert` with the panel's `review` replaced (F39). See "Review" below |
| `review.send` | `{ sid, panelId, reqId }` | the review typed into the session, `panel.upsert` with what was sent marked, then `review.send.ok { reqId, count }`; or `error` with `reqId` (F39) |
| `canvas.save` | `{ sid, panelId, reqId, force?: boolean }` | the draft copied into the session folder, `panel.upsert` with `savedTo`, `savedHash`, `saved: true`, then `canvas.save.ok { reqId, path }`; or `error` with `reqId` (F46). See "Canvas" below |
| `canvas.send` | `{ sid, panelId, reqId, comments: CanvasComment[] }` | the comments typed into the session, then `canvas.send.ok { reqId, count }`; or `error` with `reqId` (F46) |
| `canvas.list` | `{ sid, reqId }` | `canvas.list.ok { reqId, designs }`: what the session folder's `design/` holds; or `error` with `reqId` (3.5.0, F46) |
| `canvas.open` | `{ sid, reqId, path }` | `panel.upsert` of a `canvas` panel showing that design, then `canvas.open.ok { reqId, panelId }`; or `error` with `reqId` (3.5.0, F46) |
| `feedback.resolve` | `{ id, outcome: "opened" \| "dismissed" }` | `feedback.removed { id }` (F35). `opened` = this viewer opened the report's `issueUrl`; the daemon cannot see whether the form was submitted and the name does not pretend it can. An id that is unknown or no longer pending → `error unknown_feedback` |
| `layout.save` | `{ id: "workspace", json }` | — (persists the window's own arrangement, C6; any other `id` → `error bad_message`) |
| `panel.action` | `{ panelId, sid, action, payload }` | — (F17: an `html` widget asked for something; the daemon logs it and rebroadcasts the same shape) |
| `ping` | `{}` | `pong` |

## Server → Client

| `t` | `data` |
|---|---|
| `hello` | `{ serverVersion, daemonId, hostName, seq, sessions: Session[], groups: Group[], panels: Panel[], layouts: {id, json}[], keybindings: object \| null, feedback: FeedbackItem[], glossaries: SessionGlossary[] }` (full snapshot; after reconnecting with `lastSeq`, the daemon MAY resend lost events from the ring; otherwise it sends a snapshot). `sessions` **excludes archived ones** (2.5.0); `panels` still brings their panels, so a restore does not need to resend them. `layouts` carries the `workspace` row when one is stored, and nothing else (3.0.0). `glossaries` (3.7.0) has one entry per session that holds a term, archived ones included, as `panels` does, so a restore does not need to resend them; a viewer reads a missing field as empty |
| `session.upsert` | `{ session: Session }` (shape in C4). With `archivedAt` present the session **leaves every visible list** of the viewer (tabs, fleet, group count); without it, it comes back (F33) |
| `session.history.ok` | `{ sessions: Session[] }` — every archived session of this daemon, most recent activity first (F33). Per daemon, like `cwd.recent` |
| `session.removed` | `{ sid }` |
| `cwd.recent.ok` | `{ reqId, items: { cwd, uses, lastUsedAt }[] }` (F27; every item still exists on this machine) |
| `session.live.ok` | `{ reqId, items: LiveSession[] }` (3.6.0, F47; newest first, at most 50; sent to the asking client only). Empty when nothing can be imported or the `claude` cannot say: never an `error` |
| `group.upsert` | `{ group: Group }` (shape in C4; F29) |
| `group.removed` | `{ gid }` (the sessions that were inside arrive loose in their own `session.upsert`) |
| `attach.ok` | see above; `snapshotB64` = addon-serialize output (written straight into xterm) |
| `pty.gap` | `{ sid }` (backpressure: there was a discard) — followed by `pty.snapshot { sid, snapshotB64 }` |
| `panel.upsert` | `{ panel: Panel }` |
| `panel.state` | `{ sid, panelId, state }` (C3 2.2.0: an `app` panel changed state. Carries the **already merged** state, not the patch — whoever just connected receives the same as whoever was open, with no replay) |
| `panel.removed` | `{ panelId, sid }` |
| `glossary.set` | `{ sid, terms: GlossaryTerm[] }` (3.7.0, F49: the session declared terms through C3's `ui_glossary`). Carries the session's **whole list after the merge**, not what was declared, as `panel.state` does. A viewer drops a session's list on its `session.removed` |
| `git.diff.ok` | `{ reqId, panelId }` (F37: the panel was upserted; sent to the asking client only) |
| `review.send.ok` | `{ reqId, count }` (F39: `count` comments reached the session; sent to the asking client only) |
| `canvas.save.ok` | `{ reqId, path }` (F46: `path` is the project copy, relative to the session's `cwd`; sent to the asking client only) |
| `canvas.send.ok` | `{ reqId, count }` (F46: `count` comments reached the session; sent to the asking client only) |
| `canvas.list.ok` | `{ reqId, designs: CanvasDesign[] }` (3.5.0; sent to the asking client only) |
| `canvas.open.ok` | `{ reqId, panelId }` (3.5.0; sent to the asking client only) |
| `feedback.upsert` | `{ item: FeedbackItem }` (F35: the model filed a report through C3's `ui_feedback`, or a panel of kind `other` filed one by itself) |
| `feedback.removed` | `{ id }` (the report left `pending`: opened or dismissed, by any viewer) |
| `feedback.open` | `{ item: FeedbackItem }` (C3 4.3.0: the model filed a report with `open`). A viewer whose window has the focus opens `item.issueUrl` in the system browser and, when the report is in its pending list, sends `feedback.resolve { id, outcome: "opened" }`. A viewer without the focus does nothing and the report stays pending. A command, not state: not in `hello`, never resent after a reconnect |
| `panel.action` | `{ panelId, sid, action, payload }` (F17: a widget asked for something. It is still rebroadcast; **delivery to the model is decided by the panel**, via C3 3.2.0's `on_action`, and happens with the daemon writing into the session's composer — it is not a new message) |
| `error` | `{ code, msg, reqId? }` |
| `pong` | `{}` |

## Shared shapes

```ts
Panel = { panelId, sid, title,
          kind: "markdown"|"mermaid"|"diff"|"table"|"tasklist"|"progress"|"stack"|"html"|"app"|"canvas"|"other",
          content: unknown, placement: "context"|"sidebar", pin: boolean,
          updatedAt }

FeedbackItem = { id, kind, summary, createdAt,   // a C3 `ui_feedback` report still pending
                 issueUrl,    // https://github.com/<repo>/issues/new?title=…&body=… — the daemon builds it
                 searchUrl }  // the same repository's issues, searched for `id`

GlossaryTerm = { term,       // a label the conversation coined, as the session spelled it; 2 to 60 characters, one line
                 meaning }    // what it stands for; plain text, 1 to 240 characters, one line

SessionGlossary = { sid, terms: GlossaryTerm[] }   // at most 100, in the order first declared

LiveSession = { id,          // Claude Code session id: what `session.create.resume` takes
                name?, cwd,  // `cwd` is the conversation's own directory, as `session.lookup` reads it
                startedAt, status: "idle"|"busy"|"waiting" }
```

## Daemon identity and federation (1.13.0)

`hello` carries `daemonId` (nanoid, generated **once** and persisted in `kv` under the key
`daemon.id`) and `hostName` (`os.hostname()`, label only — never a key). A federated viewer (F25)
connects to N daemons, and three things in the protocol **are per connection, not global**. Ignoring
any one of them corrupts data silently:

1. **`seq`** is one daemon's counter. The reconnection `lastSeq` must be stored per
   `daemonId`; a `lastSeq` from another daemon makes the ring return the wrong window of events.
2. **`streamId`** only makes sense within one connection (this already held for multi-viewer). With N
   daemons, two different `attach.ok` deliver the same id: the id→owner binding must be
   `(daemonId, streamId)`, otherwise PTY bytes from one machine show up in another's terminal.
3. **`sid` is not unique across machines.** Every store, map or selector key is `(daemonId, sid)`.
   The same goes for `cwd`: two PCs have `/home/u/project` and they are **not** the same directory.

Client→server messages are routed to the originating daemon; `session.lookup` answers per daemon
and can never cross machines.

## Remote connection auth (1.13.0)

Target rule: **loopback free, remote requires a token, `/mcp` and `/hooks` are never remote,
`/healthz` always open.**

The mechanism **cannot be the peer address**. The transport F25 assumes is
`tailscale serve --bg localhost:7777`, a reverse proxy that runs **on the machine itself**: every
tailnet connection reaches the daemon coming from `127.0.0.1`. A "loopback skips the token" rule
based on the socket lets in exactly who it should block, and would let remote `/mcp` in along with it —
tool execution one `curl` away inside the tailnet.

Therefore the distinction is by **listener**, which is deterministic and does not depend on trusting a header:

- **Local listener** (`127.0.0.1:${AUGDECK_PORT}`, today's): everything open, no token. Nothing
  changes for whoever does not federate.
- **Remote listener** (separate port, only exists if `auth.token` is in the config): serves
  **only** `/ws` and `/healthz`. `/ws` requires `?token=` (query param — a browser does not set headers on a
  WS handshake; acceptable because the tailnet already provides TLS). `/mcp` and `/hooks` answer 404 on this
  listener **always**, with or without a token: each machine's `claude` is local to its own daemon.
- `auth.token` lives in `${AUGDECK_HOME}/config.json` (C5) and is generated on first boot if absent. It is the proxy
  that points to the remote port (`tailscale serve --bg localhost:<remote-port>`).
- Token comparison in constant time; missing/wrong token → closes the handshake without details.

## Git diff (3.1.0, F37)

- On demand only: the daemon runs git when a viewer sends `git.diff`, never on a timer or a file
  watcher, and keeps nothing between requests but the panel it upserted.
- Runs in the session's `cwd`. `uncommitted` = the working tree against `HEAD`, staged or not,
  plus untracked files that are not ignored. `branch` = the working tree against the merge base
  of `HEAD` and the repository's default branch (`origin/HEAD`, else `main`, else `master`),
  untracked files included.
- The result is one panel per session, `panelId: "augdeck-diff"`, title `Diff`, stored and
  broadcast like any panel. Asking again replaces it. Its content is C3's `Content["diff"]` with
  `source: { kind: "git", scope, base? }` and, per file, `status`, `additions`, `deletions`,
  `generated`, `binary`, `omitted`.
- Limits: a file's `unified` over 200 KB, a binary file and a generated file come with counts
  and `omitted: true` and no text; once the texts sent add up to 1 MB the remaining files are
  omitted too. `full` names paths of this diff whose text is sent although generated (the
  200 KB and 1 MB limits still apply); a path that is not in the diff is ignored.
- Generated = a lockfile by name, `*.min.*`, `*.map`, `*.snap`, a path segment `generated` or
  `__generated__`, or the git attribute `linguist-generated`.
- git is run without a shell, with a 10 s timeout, external diff drivers and textconv off, and
  never writes: no index refresh, no lock.
- Errors, always with `reqId` and no panel change: `unknown_session`, `not_a_repo` (the `cwd` is
  not inside a work tree, or git is not installed), `no_base` (`branch` and no default branch
  found), `git_failed` (timeout or a non-zero exit; `msg` carries git's first line).

## Review (3.2.0, F39)

- A review belongs to one `diff` panel and lives in its content, as C3's `review`: the
  operator's drafts, the agent comments they dismissed, and the ids already sent. It is stored
  and broadcast with the panel and goes away with it. No new table.
- `review.save` replaces `drafts` and `dismissed` whole; the daemon keeps `sent`. Last write
  wins between two viewers. Limits: 200 drafts, body 1..2000 characters. A panel that does not
  exist or is not a `diff` → `error unknown_panel`.
- `review.send` sends, in the diff's file order and then by line, every draft and every agent
  comment (C3 `comments`) that is neither dismissed nor already sent. Their ids join `sent`.
- Delivery is the session's composer: the daemon pastes one message as a bracketed paste and
  submits it. The click is the operator's intent, so it starts the turn. The message:

  ```
  Review comments on "<panel title>" (<n>):

  1. <path>:<line> [operator] <body>
  2. <path>:<line> [yours, kept by the operator] <body>

  Ask the operator whether to fix these in the code or post them as review comments, then do it.
  ```

  A comment on the old side reads `<path>:<line> (old)`. For a panel with `source.kind: "git"`
  the last line is `These are on the working tree's diff. Ask the operator whether to fix them now.`
- Bodies are typed into a terminal: every control character but newline and tab is removed
  before the paste, so a body cannot end the paste or send an escape sequence.
- AugDeck posts nothing anywhere: fixing or posting is the session's work.
- Errors, always with `reqId` and nothing marked as sent: `unknown_panel`, `nothing_to_send`,
  `session_not_running` (the session has no process: the operator starts it and sends again).

## Canvas (3.4.0, F46)

- A `canvas` panel shows one design: a file (C3 "Design file") or a folder of pages (C3 "Design
  folder", 3.5.0). What is said of the file below holds for the folder. The file is the truth: the daemon
  reads it, never edits it, and the panel's content is what it last read.
- The daemon reads the file again when C3's `ui_canvas_open` names the panel and when a hook
  says the session wrote the file (C2 2.1.0). No timer, no file watcher. A changed text is a
  `panel.upsert`; the same text is nothing.
- A read that fails keeps the last `html` and sets `problem`: `missing` (not a readable regular
  file), `too_large` (over 512 KB), `no_boards`. The next good read clears it.
- `draft` = the file is outside the session's `cwd`. Only a draft can be saved.
- Paths are compared with symbolic links resolved, on both sides: the panel's `path`, the
  `cwd`, the save target and a hook's `file_path`. `/tmp/x.html` and `/private/tmp/x.html` are
  one file.

```ts
CanvasComment = { board: string(1..200),                // a file's board id; a folder's page `file`
                  target?: { tag: string(1..300), text?: string(<=120) },   // absent = the whole board
                  body: string(1..2000),
                  knobs?: Record<slug, string(<=24)>,     // up to 12: the values the board showed
                  trail?: string(1..120)[] }              // up to 10: what they did before, oldest first
```

- `canvas.save` copies the draft's text, as the panel holds it, to `<cwd>/design/<file name>`,
  creating `design/`, writing a temporary file beside the target and renaming it. A target that
  exists and whose sha256 is neither the panel's `savedHash` nor that of the text being written
  is not overwritten: `error target_changed`, and the viewer asks before sending `force: true`. The draft stays the file the
  panel shows; a later save writes the same target.
- A draft **folder** (3.5.0) is copied to `<cwd>/design/<folder name>/`: every `.html`, `.htm`,
  `.css` and `.md` file directly in it and directly in its subfolders, at the same relative path,
  each written as above. `savedHash` is the hash of **the copy as the save left it**: the sha256
  of the lines `<relative path>\t<sha256 of the file>`, sorted, each ending in a newline, over
  the target folder's own files of those kinds once written. A target file that exists and
  differs from the one being written makes the whole save `target_changed`, with nothing
  written, unless the target folder hashes to `savedHash`: nobody touched the copy since the
  last save. A file only the target has is left alone: a page removed from the draft stays in
  the copy until someone deletes it, and does not make a later save `target_changed`. `saved` is
  true when every file of the draft is in the copy with the same bytes, checked on every read.
- Errors, always with `reqId` and nothing written: `unknown_panel` (no such panel, or not a
  `canvas`), `not_a_draft`, `target_changed`, `write_failed` (`msg` carries the reason; a `cwd`
  that is gone is one).
- `canvas.send` takes 1..50 comments and delivers them as `review.send` does: one bracketed
  paste into the session's composer, submitted, every control character but newline and tab
  removed. The daemon keeps no comment: until they are sent they are the viewer's. The message:

  ```
  Canvas comments on <path> (<n>):

  1. board "<board>" (line <n>), <tag> "<text>" [<knob>=<value>, ...] after: <step> > <step>
     <body>
  2. board "<board>" (line <n>), whole board
     <body>

  Edit the file to address these; the canvas follows your edits.
  ```

  `<path>` is relative to the `cwd` for a file inside it, absolute for a draft. `<n>` is the
  line, in the text the panel holds, of the board's opening `<template>` tag, so the session
  reads that part of the file and not all of it; `(line <n>)` is left out for a board the text
  does not have. `"<text>"`, the
  bracket and `after:` are left out when empty. A body's further lines keep the indent.
- For a folder (3.5.0) an item reads `1. page "<file>", <tag> …` with no line number (`whole
  page` for a comment on the page itself), `<path>` is the folder, and the last line is `Edit the pages to address these; the canvas follows your
  edits.`
- Errors, always with `reqId`: `unknown_panel`, `session_not_running`.

```ts
CanvasDesign = { name: string(1..120),      // the file or folder name
                 path: string,              // relative to the session's `cwd`: "design/checkout"
                 folder: boolean }
```

- `canvas.list` (3.5.0): the direct children of `<cwd>/design` that are designs: an `.html`/`.htm`
  file, or a folder holding at least one page (C3 "Design folder"). By name, up to 100. No
  `design/` is an empty list. The viewer asks when a canvas appears, after a save, and when the
  operator opens the list: the daemon pushes nothing.
- `canvas.open` (3.5.0): `path` is one `canvas.list` would return. The session's `canvas` panel
  that already shows it answers; otherwise the daemon opens it as C3's `ui_canvas_open` would,
  with `panel_id` `design-<name as a slug>` and the name as title. The operator switches designs
  without a turn; the session is not told until a comment names the path.
- Errors, always with `reqId`: `unknown_session`, `panels_off` (`panels.html` is off in
  `config.json`, as C3's `ui_canvas_open` refuses), `not_a_design` (`msg` carries the reason: not
  under `design/`, unreadable, no board, too large).

## Flow rules

1. **Coalescing**: the daemon aggregates `pty.data` per session in ~16ms windows before sending.
2. **Backpressure**: if `socket.bufferedAmount > 4MB`, discard that session's pending output, send `pty.gap` and, once drained, a fresh `pty.snapshot`. Never buffer without a limit.
3. **Attach**: snapshot first, then stream. The UI writes the snapshot and follows frames in order of arrival.
4. **Session without a viewer**: the daemon keeps consuming the PTY (xterm headless + log), it just does not send frames.
5. Reconnection: the client sends `hello.client{lastSeq}`; the daemon's event ring (in-memory, 5k) covers short gaps; otherwise a full snapshot solves it.
6. Shutdown (3.2.1): from the signal on, the daemon accepts no client message; the ones it had
   accepted finish first, within 2 s. Then clients are closed, with 1 s to answer.

## Changelog

- 3.7.0 — `hello.glossaries` and `glossary.set` (F49, C3 4.6.0): the terms a session declared
  reach the viewer, which marks them in that session's terminal and shows the meaning on hover.
  Its own message and not a field of `Session`: `session.upsert` goes out on every hook event,
  and a list of up to 100 meanings has no place in it. MINOR: an earlier viewer ignores both.

- 3.6.0 — `session.live` and `session.live.ok` (F47): the empty window offers the Claude Code
  sessions already open on the machine. Importing one is `session.create { resume }` (1.4.0), so
  the process that had it keeps running. `session.create.asleep`: importing twenty does not start
  twenty processes. MINOR: an earlier viewer does neither.

- 3.5.0 — a canvas shows a folder of pages too (F46, C3 4.5.0): `canvas.save` copies a draft
  folder, a comment names its page, and `canvas.list` / `canvas.open` let the operator switch
  between the designs of the session folder without a turn.

- 3.4.0 — `canvas.save`, `canvas.send` and their `.ok` replies (F46): a draft design file copied
  into the session folder on the operator's click, and the operator's comments on a canvas sent
  to the session in one message.

- 3.3.0 — `feedback.open` (C3 4.3.0): a report the operator asked for opens as a prefilled
  issue without a click in the viewer.

- 3.2.2 — Wording only: the taskbar leaves the list of surfaces an archived session disappears
  from (F09 removed, C6 5.0.0). No message changes.

- 3.2.1 — `error bad_cwd` on a `session.create` whose `cwd` is not an existing directory, and
  `error cwd_missing` on a `session.resume` whose folder is gone; neither changes anything. The
  lazy resume on `attach` does not spawn either: the viewer says the folder is gone. Flow rule 6:
  what the daemon does with client messages at shutdown.

- 3.2.0 — `review.save`, `review.send` and `review.send.ok` (F39): the operator's review of a
  diff panel, kept in the panel and sent to the session in one message.

- 3.1.0 — `git.diff` and `git.diff.ok` (F37): the daemon reads the session folder's diff on
  demand and delivers it as the session's `augdeck-diff` panel. The git panel 2.0.0 removed
  watched the tree and showed a permanent indicator; this one runs only when asked.

- 3.0.0 — **pre-publication cut.** Panel actions and runners leave (F20): `action.invoke`,
  `runner.attach`/`detach`/`input`/`resize`/`kill`, `runner.upsert`, `runner.removed` and
  `Panel.actions`; the `streamId` space is the sessions' alone. Reason: a panel button ran a shell
  command outside Claude Code's permission system, which the security review flagged, and the
  product does not need that surface. The test panel and its commit notice leave (F23), and with
  them `session.dismiss`, whose only dismissable source was `tests`: it built one workflow's
  opinion into the product. **What stays**: `panel.action`, in both directions — the `html`/`app`
  widget's request, which a live panel's `on_action` (C3 3.2.0) may still deliver to the model.
  Named layouts leave too (F18): `layout.apply`, and the names `layout.save` accepted beside
  `"workspace"`. Its `id` is now `"workspace"` only, and `hello.layouts` carries that one row.
  Reason: saving and applying layouts by name is surface the product does not need. **What stays**:
  the window's own arrangement (C6), saved and restored exactly as before.
  MAJOR because client and server messages and a `Panel` field are removed. An older viewer still
  parses everything this daemon sends; a removed message it sends, or a `layout.save` with a name,
  is answered with `error bad_message`. A viewer at this version parses the `hello` of an older
  daemon, named rows included, and restores only `workspace`.

- 2.7.0 — feedback reports reach the viewer (F35): `hello.feedback`, `feedback.upsert`,
  `feedback.removed`, `feedback.resolve` and the `FeedbackItem` shape. A report used to leave the
  machine by a push to a repository of the operator's; now the operator opens it as a prefilled
  GitHub issue and submits it there, so the viewer has to know what is pending. `hello.feedback`
  carries at most the 50 most recent pending reports, newest first: bounded, and needed before the
  first click, unlike the history. The daemon builds both URLs, and they carry no host,
  repository name, cwd hash or session id. MINOR: an earlier viewer ignores the field and the two
  broadcasts, and reports simply wait.
- 2.6.0 — **mandatory loopback origin** on the local listener: `/ws` and all HTTP routes refuse
  non-loopback `Origin` (including `null`) and non-loopback `Host` with `403`. Before, the handshake only
  checked the path: any page open in the operator's browser could connect to
  `ws://127.0.0.1:7777/ws`, create a session and send `pty.input`. No message changes; legitimate
  clients (UI served by the daemon, Vite on `localhost`, desktop app) are already loopback.
- 2.5.0 — session history (F33): `session.archive`, `session.restore`, `session.history` and
  `session.history.ok`; `hello.sessions` now excludes archived ones. Archiving is not closing: the
  row, the conversation, the snapshot and the group stay, so restoring is the same lazy resume as a
  parked tab. The history does **not** go in `hello` because it only grows — an old session that today clutters the
  strip would keep costing bytes on every reconnection. MINOR: an earlier viewer does not request history and
  sees an archived session as a parked tab until the next `hello`, which no longer brings it.

- 2.4.0 — session groups (F29) and **`cwd.recent`/`cwd.recent.ok` documented late**: F27
  was implemented against a "C1 1.15.0" that was never written, so the code got ahead of the
  contract — exactly what the rule exists to prevent. The shape here is what is in
  `protocol.ts`, checked, not what the F27 doc proposed. Session groups (F29): `group.create`/`rename`/`remove`, `session.group`,
  `group.upsert`/`group.removed`, `groups` in `hello` and group fields in `session.create`.
  A group is the daemon's truth, not the viewer's: a grouping that only exists in the browser dies on F5
  and makes two viewers disagree about the same fleet. MINOR — no existing message changes its
  required shape, and a client that ignores `group.*` keeps seeing the whole fleet as today.

- 2.3.0 — `panel.state` (C3 2.2.0). The merged state goes, not the patch: the cost that matters is
  tokens on the model→daemon path, and sending the whole state over the local WS makes reconnection and a
  second viewer idempotent for free.

- 2.2.0 — `session.dismiss`. The tests gate raises `needs_you(tests)` and it only cleared with a green
  run: without a dismiss path the chip stayed stuck forever, which is how the operator
  found it. Only sources the operator can close on their own are dismissable — `permission` and
  `elicitation` mirror the TUI and are still resolved there, not here.

- 2.1.0 — `git.status`, `git.diffFile`, `git.diffFile.ok`, `metrics.watch` and `metrics.update`
  removed along with the surfaces that consumed them (C6 2.0.0). `placement` loses `"bottom"` (C6 2.0.0 removed the dock). Existing panels with that
  value are read as `context` at boot, so an old database does not lose a panel.

- 2.0.0 — **`Ask` and the `activity` feed removed.** Out go `ask.created`, `ask.resolved`,
  `ask.resolve`, `activity` and the `asks` field of `hello`.
  The model asks in the session itself: the question already shows up in the terminal the operator is
  reading, and intercepting it cost a tool, a table, four messages and a skill to move the
  question a few centimeters on the screen. The activity feed goes by the same criterion — it repeated, without
  adding anything, what the terminal already showed.
  What **stays**: the mirror chips (permission and elicitation, which the TUI asks for and the taskbar only
  reflects) and the watchdog chip. The taskbar still exists; what leaves it is the `ask` chip.

- 1.14.0 — `panel.action` gains the client→server direction (F17). 1.9.0 declared only the
  server→client side, so the iframe bridge produced the right shape and had no wire: the UI is the one that
  receives the `postMessage`, and without an inbound message the widget's request died in the console.
  The agent refused to reuse `action.invoke` (it requires an `actionId` declared in the F20 index and has nowhere
  to carry `payload`), which was the obvious improvisation.

- 1.13.0 — `hello.daemonId` + `hello.hostName` and the remote auth rule (F25). Two corrections that
  validation imposed on the original proposal: (a) auth **cannot** be decided by the peer
  address, because `tailscale serve` is a local proxy and delivers everything as loopback — it is by a separate
  listener; (b) `seq`, `streamId` and `sid` are per daemon, and treating them as global mixes PTY and
  events between machines silently.

- 1.12.0 — `layout.apply` (F18). `ui_layout_suggest` runs in the daemon, but only the UI moves
  Dockview nodes, and there was no channel back. The alternatives the agent refused (sniffing the text of the
  question, or hiding the layout id in an `options[].id`) would make an ordinary `ui_ask` rearrange the
  screen by coincidence — exactly what C6 forbids.

- 1.11.0 — `session.keepHot` (F13). The `keep_hot` column and the flag had existed since C5 1.0.0;
  all that was missing was for the operator to be able to change them. Without the message, "this session cannot be parked"
  was a state nobody could declare.

- 1.10.0 — `Panel.actions?` (<=4). C3 1.1.0 declared `actions[]` in the input of `ui_panel_upsert`
  but the `Panel` shape had nowhere to carry it: the daemon accepted it and discarded it silently.
  The footer applies to any kind — only `stack` can interleave actions in the body.

- 1.9.0 — `panel.action` (F17): the iframe's `postMessage` bridge needs a path back
  to the daemon. In v1 the destination is the log — enabling the model to react would require an input channel
  in MCP, which is another problem.

- 1.8.0 — `metrics.update.daemonRssBytes`. F16 shows the daemon's own total, and the shape only
  had `rows` of `MetricsRow`, whose `sid` is a **session**'s (C4). Emitting a synthetic row with
  a reserved sid would be lying about the shape — better a field of its own.

- 1.7.0 — `metrics.watch { on }` (addition already approved in F16): the daemon's sampler only runs
  while ≥1 client declares interest. Without it the closed panel would still cost CPU, which is the
  opposite of what decision 14 promises.

- 1.6.0 — `session.focus` now hydrates the session's `git.status`. `hello` does not carry git
  (the watcher is per repo, not per client), so without it a freshly connected client would have
  an empty panel until the next change in the repository. Documented here because F11 already
  implements it: a contract that does not describe what the code does is a dead contract.
- 1.5.0 — `cwd` becomes optional in `session.create` when there is `resume`, and `session.lookup` comes in
  so the UI can show beforehand where the conversation lives. A conversation **belongs** to a directory;
  asking for the cwd again is offering the operator the chance to get it wrong (`--resume` is scoped per
  project). The daemon reads the `cwd` field from the transcript itself — best-effort, with a fallback for the
  operator to type it, as decision 10 requires. The directory slug is **not** decoded: a repo
  called `my-app-web` is indistinguishable from nested directories once it
  becomes a slug.
- 1.4.0 — `session.create.resume?`: import an existing Claude Code conversation into a
  tab. It is not process adoption (impossible: you cannot attach a PTY to an already running process) —
  it is `claude --resume <id>` in a daemon PTY, reusing what F02/F12 already do. The `sid` remains
  the tab's identity; the given id becomes `claudeSessionId` **at creation**, so that a
  restart before the first hook still knows which conversation to continue. The daemon does **not** validate the
  id (the transcript layout is unstable — decision 10): an invalid id makes `claude` itself
  complain in the terminal, which is where the operator is already looking.
- 1.3.0 — runners and panel actions (F20, phase 4): `action.invoke`, `runner.attach/detach/
  input/resize/kill`, `runner.upsert`, `runner.removed`. **Orchestrator decision on the
  runner attach** (P01 left it open): dedicated `runner.*` messages instead of reusing
  `attach` with `rid` in place of `sid`. Reason: `sid` is the tab identity and appears in
  `Session`, `Panel`, `Ask`, hooks and persistence; letting a `rid` travel in that field would make
  every `attach` consumer responsible for guessing which of the two it received — saving
  4 messages does not pay for the ambiguity. `attach.ok` is reused as the **response** because the
  payload is identical (snapshot + streamId + dims) and the client already knows what it asked for.
  Binary frames share the `streamId` space with the session PTYs.
- 1.2.0 — `hello.layouts` now carries each layout's `json`, and `hello` gains
  `keybindings`. Before, `hello` only sent the ids: the UI saved the layout via `layout.save` and
  **could never read it back** — M3 ("layout comes back after restart") was unreachable and
  C6 cited a transport via `kv` that C1 did not define. `keybindings` = raw content of
  `${AUGDECK_HOME}/keybindings.json` (C6), `null` if absent or invalid.
- 1.1.0 — `Ask.defaultOptionId?`. `ui_ask` (C3) accepts `default_option_id` but the shape had
  nowhere to carry it, so the UI never saw it — and `leader+d` + `enter` (C6) needs it
  for "enter = default/primary". It must reference an `options[].id`; absent = use the
  first `kind: "primary"`, if any.
- 1.0.0 — initial.
