# C2 — Hooks Ingest (claude → daemon)

Version: 2.2.0 · Consumers: F06, F07, F12, F13, F26, F46 · Edited only by the orchestrator.

## Non-negotiable principle

Hooks can **never** delay or break the Claude session. The shim is fire-and-forget; daemon down = silent failure and the session carries on normally.

## Shim (plugin, a single script for all events)

**Native shim per OS** since 1.3.0 — `shim.sh` (POSIX, runs under dash) on unix and `shim.cmd`
(cmd.exe + `curl.exe`) on Windows; `hooks.json` names the extensionless `hooks/shim`, which unix
runs through its shebang and Windows resolves to `shim.cmd` through `PATHEXT`. Node was
considered and **measured out**: 40ms median against 10ms for the shell, on an event that fires
dozens of times per turn. What cannot diverge across platforms is the semantics, not the
file:

```bash
#!/usr/bin/env bash
curl -s --max-time 2 -X POST \
  "http://127.0.0.1:${AUGDECK_PORT:-7777}/hooks/$1" \
  -H "content-type: application/json" \
  -H "x-augdeck-session: ${AUGDECK_SESSION:-unknown}" \
  -H "x-augdeck-claude-pid: ${CLAUDE_PID:-}" \
  --data-binary @- >/dev/null 2>&1 || true
exit 0
```

**Pid of whoever fired it (1.4.0)**: every POST carries `x-augdeck-claude-pid` with the `CLAUDE_PID` that
Claude Code itself exports to the hooks it fires — each `claude` overwrites the value it
inherited with its own. Empty or malformed reads as unknown, never as an error.

**Response-mode exception (1.1.0)**: `SessionStart` and `UserPromptSubmit` are the only events
whose return Claude Code reads. Only for those two does the shim echo the daemon's JSON to stdout
(`{ hookSpecificOutput: { hookEventName, additionalContext } }`); for all the others the
fire-and-forget behavior is identical to before. The non-negotiable principle still holds:
hard cap of 2s, error swallowed, empty output on any doubt, `exit 0` always — daemon
down cannot cost the session anything. The daemon answers from state **already in memory**, never
by processing the event (the queue keeps draining on a later tick).

`plugin/hooks/hooks.json` registers the shim for all events in the table below, with a `timeout` of 5s. Exit 0 always.

## Endpoint (daemon)

`POST /hooks/:event` — body = the hook's stdin forwarded as is (Claude Code JSON: `session_id`, `transcript_path`, `cwd`, `hook_event_name` + event fields). The daemon answers `200 {}` in <50ms (enqueues the processing; never processes inline).

**Session correlation**: the `x-augdeck-session` header (env `AUGDECK_SESSION` injected by the daemon at spawn) is the primary key. Payload with an unknown sid: log and discard.

**Binding (1.4.0)**: `AUGDECK_SESSION` is inherited by every descendant of the tab's `claude`, and a
child session that Claude Code itself starts also inherits `--plugin-dir` — its hooks arrive
with the tab's sid. The header proves the tab, not the process. Only the tab's own `claude` moves
`claude_session_id`:

1. No PTY for the sid (parked, disposed) → no process of ours is running: the `SessionStart` is someone else's.
2. `x-augdeck-claude-pid` equal to the PTY's pid → it is the tab's process, any `source`.
3. The first `SessionStart` accepted since the PTY came up claims the tab; while that PTY lives,
   a `SessionStart` from another pid is from another process. Covers a wrapper between the PTY and `claude`
   (`claude.cmd` → node, shell in dev).
4. `source: "startup"` on a tab that already has a binding is from another process: a process only does startup
   once, and the tab only starts without `--resume` when it has no conversation to resume.

Accepted: `claude_session_id = body.session_id` (`startup` on a new tab, `resume` on `--resume` and on
`/resume`, `clear` = same tab, new conversation). From another process: logged and discarded **entirely**
— no binding, no effect on C4 (does not revive a parked tab, does not reset `needsYou`).

The other events follow the same claim: with the tab claimed by a pid, an event whose
`x-augdeck-claude-pid` names another one is discarded — the `SessionEnd` of a child `claude` does not kill the
live tab. With no pid on one of the sides, nothing changes.

Each accepted binding goes into the tab's history, `${AUGDECK_HOME}/sessions/<sid>/claude-sessions.json`
(the 20 most recent; goes away with the session directory). Before a `--resume`, if the bound id
**provably** has no transcript and an earlier one from the same tab has, the daemon rebinds the tab to the
most recent earlier one and resumes that, with a `warn` log. Only the file's existence is read, never its
content (decision 10); any doubt keeps the bound id.

## Subscribed events and use (mapping to C4)

| Event | Use in the daemon |
|---|---|
| `SessionStart` | may return `additionalContext` (response mode); bind claude_session_id/transcript_path; state `idle`; source startup/resume/clear |
| `UserPromptSubmit` | → `working`; may return `additionalContext` (response mode) |
| `PreToolUse` / `PostToolUse` | activity (lastTool, since); PostToolUse clears needs_you(source=permission). **`TodoWrite` matcher**: the payload already carries the whole list, so the daemon mirrors it into an ambient `tasklist` panel (`panel_id "todos"`) at zero token cost — it shows up even when the skill does not fire. The curated `"tasks"` panel takes precedence: if it exists, the mirror goes away |
| `PostToolUse` of `Write`, `Edit`, `MultiEdit` | **Canvas refresh (2.1.0)**: when `tool_input.file_path`, resolved against the payload's `cwd`, is the file of one of that session's `canvas` panels, a file inside its design folder, or a stylesheet its design links (2.2.0), the daemon reads the design again (C1 "Canvas"). A payload without a string `file_path` is ignored |
| `PostToolUseFailure` | activity with an error flag |
| `Notification` | matcher: permission/idle/elicitation → needs_you(corresponding source) |
| `PermissionRequest` | needs_you(permission) + the permission payload for the mirror chip |
| `PermissionDenied` | clears needs_you(permission) |
| `Elicitation` / `ElicitationResult` | needs_you(elicitation) / clears |
| `SubagentStart` / `SubagentStop` | bgTasks±1 + activity |
| `TaskCreated` / `TaskCompleted` | bgTasks±1 + activity |
| `Stop` / `StopFailure` | → `idle`; if the tab is unfocused → unread flag; StopFailure → activity error |
| `PreCompact` / `PostCompact` | compacting flag on/off |
| `MessageDisplay` | lastMsgPreview (truncate 140 chars) — best-effort |
| `SessionEnd` | → `dead` (if it was not a deliberate park) |

Events outside the table: accept and log (forward-compat), no effect.

## Rules

1. Asynchronous processing with an in-memory queue; per-session order preserved.
2. The daemon validates with zod only the fields it uses; extra fields pass through untouched.
3. Target latency hook→`session.upsert` broadcast: <200ms.
4. F06 installs the wiring and logs; the state machine itself is F07 (reducer separate from the ingest).

## Changelog

- 2.2.0 — the canvas refresh also matches a file inside a panel's design folder and a stylesheet
  the design links (F46, C3 4.5.0).

- 2.1.0 — `PostToolUse` of `Write`, `Edit` and `MultiEdit` refreshes a `canvas` panel whose file
  the tool wrote (F46). A file changed any other way (a shell command) is read again on the next
  `ui_canvas_open`.

- 2.0.0 — **pre-publication cut.** The decision mode on `PreToolUse` (1.2.0) leaves with the
  commit gate it existed for (F23), together with `AUGDECK_TEST_GATE` and the test-runner
  matcher: the gate built one workflow's opinion into the product, and the daemon now never
  decides anything on Claude Code's behalf. The shim echoes the daemon's reply on `SessionStart`
  and `UserPromptSubmit` only, as in 1.1.0; `PreToolUse` stays subscribed, fire-and-forget, for
  activity. MAJOR because an accepted reply is removed. An older shim still echoes the reply on
  `PreToolUse`; it is always `{}`, which is what Claude Code got with the gate off. A newer shim
  beside an older daemon with the gate on drops the deny, so the commit goes through, the same
  direction as daemon down. `install.mjs` leaves with the login service (F26's autostart part):
  one way to install less, because the desktop app is the supported way to run AugDeck. Nothing
  picks a shim at install time; the extensionless `hooks/shim` in `hooks.json` already resolved
  per OS, so no hook changes.

- 1.4.0 — the tab is only rebound by its own `claude`, and the shim sends `x-augdeck-claude-pid`.
  **Reason (feedback c1933bf8, recurring)**: a tab that resumed a real conversation was rebound,
  over days, by several `startup` `SessionStart`s from other `claude` processes that inherited
  `AUGDECK_SESSION`; the last id had no transcript, `--resume` died with "No conversation
  found" and the conversation, intact on disk, seemed lost. **Measured** (Claude Code 2.1.330, macOS):
  the hook receives its own process's `CLAUDE_PID` even when a value was inherited, and it is the
  PTY's pid when `claude` is spawned directly; `--resume` arrives as `source: "resume"`; `/clear` is
  `SessionEnd(reason: clear)` + `SessionStart(source: clear)` from the same pid. Without the header (a Claude that
  does not export `CLAUDE_PID`) rules 1 and 4 apply, which alone already cover the reported case. The
  history with fallback on resume is defense in depth, and it is a per-session file so as not to require a
  migration. The other events started respecting the same owner because, live, the `SessionEnd`
  of a child `claude` left the tab `dead` with its process running.

- 1.3.0 — the shim becomes `shim.mjs` in node, on **all** platforms (F26). Textual bump:
  no message shape changes, and the two modes (response and decision) are identical. Uniformity
  instead of one shim per OS because the semantics of the non-negotiable principle — 2s cap, error swallowed,
  `exit 0` always — is what cannot diverge across platforms.
  **Measured cost** (macOS, median of 10): `bash`+`curl` <10ms → `node` 40ms. Node's boot is the
  price, paid on every event; the ceiling is still the C2 budget, and F26's acceptance requires
  measuring on Windows, where the estimate is 80–120ms.

- 1.2.0 — decision mode on `PreToolUse`, exclusive to F23's opt-in gate. Reason for opening what
  1.0.0 closed: the data already goes through the daemon, and "committed without running tests" is the mistake the
  operator pays for most — but only with explicit consent via env, and never at the expense of the
  session (dead daemon = commit goes through).

- 1.1.0 — response mode on `SessionStart` and `UserPromptSubmit` (`additionalContext`), for the
  mechanical fallback of risk no. 1. **Measured before writing**: with a work prompt that does not
  mention augdeck, the skill fired in 1/3 of interactive runs (2/3 after the skill
  family) — a coin toss is not a product. The injected reminder is ~1 line and **points** to the
  skill instead of repeating it, and stops being injected as soon as the session shows it knows (set a
  goal or rendered a panel), so it does not become a per-turn tax.

- 1.0.0 — initial.
